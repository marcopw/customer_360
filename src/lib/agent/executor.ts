/**
 * Validates a plan against the ontology, applies governance policies, and executes it over
 * golden profiles. Both engines (deterministic planner and Claude) go through this one door,
 * so neither can read a column, join or definition the ontology does not grant.
 */
import { CATEGORIES } from "../data/reference";
import { eur, num, pct } from "../money";
import type { Condition, ElementRef, OntProperty, Ontology, Role } from "../ontology/types";
import { PLANNED } from "../ontology/types";
import { baseSegments, relationPath } from "../ontology/utils";
import { type AgentAnswer, type AgentDb, type DataRow, groupKeys, KEY_SEP, type Plan, type TraceStep } from "./types";
import { describeWindow, monthsIn, previousPeriod } from "./calendar";
import { ONLINE } from "../profile/order-facts";
import { compileCustomerQuery, compileOrderQuery, type CustomerQuery, type CustomerScope } from "./sql";
import { compileDetect, compileMixRate, compileWindow } from "./strategy-sql";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import type { StrategyModel } from "../strategy/types";
import { computable } from "../strategy/tree";
import { toCamel } from "../warehouse/layers";
import { decideChart, describeChart, SUPPRESS_WORDS } from "./chart-spec";
import { baseWords, explainPlan, metricGrain, PLAN_CONTRACT, rankingWords, shareWords, type Slot, uncoveredSlots, validatePlan } from "./validate";

import { isMoney, isRows, rowsProblem, valueKey } from "../ontology/rows";

const fmtNumber = (v: number, unit?: string) => {
  if (unit === "eur") return eur(v, v % 1 ? 2 : 0);
  if (unit === "pct") return pct(v);
  if (unit === "score") return v.toFixed(2);
  if (unit === "number") return v.toFixed(2);
  return num(v);
};

export function maskValue(binding: string, v: unknown): string {
  if (v === null || v === undefined) return "—";
  const s = String(v);
  if (binding === "email") {
    const [local, domain] = s.split("@");
    return `${local[0]}${"•".repeat(Math.max(2, local.length - 1))}@${domain}`;
  }
  if (binding === "phone") return `+${s.slice(0, 2)} ••• •••${s.slice(-3)}`;
  if (binding === "name") {
    const [first, ...rest] = s.split(" ");
    return `${first[0]}. ${rest.map((r) => r[0] + "•••").join(" ")}`;
  }
  if (binding === "postcode") return `${s.split(" ")[0]} •••`;
  if (binding === "age") return "••";
  return "•••";
}

const displayValue = (prop: OntProperty, v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (prop.binding === "topCategory" || prop.rows?.column === "category") return CATEGORIES.find((c) => c.id === v)?.label ?? String(v);
  if (prop.binding === "categories") return (v as string[]).map((c) => CATEGORIES.find((x) => x.id === c)?.label ?? c).join(", ");
  if (typeof v === "number") return fmtNumber(v, prop.binding === "clv" || prop.binding === "revenue" || prop.binding === "aov" || isMoney(prop) ? "eur" : prop.binding === "churnRisk" ? "pct" : undefined);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
};

/** A group key or filter value as people read it: category labels instead of ids. */
const valueLabel = (prop: OntProperty, v: unknown): string => {
  if (prop.binding === "topCategory" || prop.binding === "categories" || prop.binding === "order.category" || prop.rows?.column === "category") return CATEGORIES.find((c) => c.id === v)?.label ?? String(v);
  return String(v);
};


export interface ExecuteContext {
  ontology: Ontology;
  /**
   * Customer rows for tests and tools only: they are loaded into an in-memory agent database
   * (the same role views as production) when no db is given. The ask route passes a db.
   */
  rows?: DataRow[];
  role: Role;
  engine: AgentAnswer["engine"];
  trace?: TraceStep[];
  citations?: ElementRef[];
  /** The role views in DuckDB. Every plan runs here as compiled SQL. */
  db?: AgentDb;
  /**
   * The strategy model the strategy operators run on. Left out, the shipped model. The ask route
   * passes a visitor's Studio-approved model after validating it (ADR 0029); CI evals and MCP never do.
   */
  strategy?: StrategyModel;
  /**
   * Whose options memo or test design this is: the role that may propose the levers. Data is
   * still read as `role`. Left out, `role`. MCP reads as an analyst and drafts for a named
   * proposer, since an analyst may propose no lever (ADR 0036).
   */
  proposer?: Role;
}

/** Columns each role's customer view masks (see MASKED_PROFILE_COLUMNS): shown masked, never computed on. */
const VIEW_MASKED: Record<Role, string[]> = { analyst: ["name", "email", "phone", "postcode", "age"], marketer: ["name", "email", "phone", "postcode", "age"], steward: [] };

const memoryDbs = new WeakMap<DataRow[], Promise<AgentDb>>();
/** The database a plan runs against: the given one, or an in-memory agent database built from test rows. */
export async function dbFor(ctx: Pick<ExecuteContext, "db" | "rows">): Promise<AgentDb> {
  if (ctx.db) return ctx.db;
  const rows = ctx.rows ?? [];
  let db = memoryDbs.get(rows);
  if (!db) {
    db = (async () => {
      const { openAgentDb } = await import("../warehouse/agent-layer");
      const { agentDbFor } = await import("../warehouse/agent-db");
      return agentDbFor((await openAgentDb(rows, [])).con);
    })();
    memoryDbs.set(rows, db);
  }
  return db;
}

const camelRow = (r: Record<string, unknown>): DataRow => Object.fromEntries(Object.entries(r).map(([k, v]) => [toCamel(k), v])) as DataRow;

/**
 * The only door to data. The whole plan is checked against the ontology contract first,
 * then run; afterwards every filled slot must have been applied, or the answer becomes a
 * refusal. No part of a plan is ever dropped silently.
 */
export async function execute(plan: Plan, ctx: ExecuteContext): Promise<AgentAnswer> {
  const o = ctx.ontology;
  const trace: TraceStep[] = [...(ctx.trace ?? [])];
  const problems = validatePlan(plan, o);
  const base = { policies: [] as string[], engine: ctx.engine, role: ctx.role, plan, citations: ctx.citations ?? [] };
  if (problems.length) {
    // one line per distinct problem: a plan with 30 bad filters is one mistake, not 30
    const messages = [...new Set(problems.map((p) => p.message))];
    const repeats = problems.length - messages.length;
    const summary = `${messages.slice(0, 4).join(" ")}${messages.length > 4 ? ` And ${messages.length - 4} more problems.` : ""}${repeats ? ` (${problems.length} problems in total, ${repeats} repeated.)` : ""}`;
    trace.push({ step: "Check plan", detail: summary });
    return {
      ...base,
      trace,
      status: "abstained",
      text: `I won't run this plan, because it doesn't hold together: ${summary}`,
      planProblems: messages,
      confidence: 0.2,
    };
  }
  trace.push({ step: "Check plan", detail: `Shape and types match the ${plan.intent} contract (${PLAN_CONTRACT[plan.intent].meaning}).` });
  const applied = new Set<Slot>();
  const personal = new Set<string>();
  const ran = await run(plan, { ...ctx, trace }, applied, personal);
  // every personal value the answer shows, so the language-model layer can keep them from the model
  const ans = personal.size ? { ...ran, personal: [...personal] } : ran;
  if (ans.status !== "answered") return ans;
  const missed = uncoveredSlots(plan, applied);
  if (missed.length) {
    const text = `I won't answer, because the result would leave out part of the question (${missed.join(", ")}). Answering a different question than the one asked is not allowed.`;
    ans.trace.push({ step: "Check coverage of plan", detail: text });
    return { ...ans, status: "refused", text, value: undefined, label: undefined, ids: undefined, groups: undefined, perGroup: undefined, table: undefined, planProblems: [text], confidence: 0.9 };
  }
  const executed = explainPlan(plan, o, applied);
  ans.trace.push({ step: "Check coverage of plan", detail: `Every part of the plan was applied: ${executed}.` });
  // the chart is chosen from what actually ran, after coverage, never by a language model
  const done: AgentAnswer = { ...ans, executed };
  const decision = decideChart(plan, done, o);
  done.trace.push({ step: "Chart", detail: decision.chart ? describeChart(decision.chart) : `None: ${SUPPRESS_WORDS[decision.reason]}.` });
  return decision.chart ? { ...done, chart: decision.chart } : done;
}

async function run(plan: Plan, ctx: ExecuteContext, applied: Set<Slot>, personal: Set<string>): Promise<AgentAnswer> {
  const model = ctx.strategy ?? DEFAULT_STRATEGY;
  const o = ctx.ontology;
  /** Records a shown value of a personal (pii or sensitive) property and returns it. */
  const pv = (s: string) => {
    if (s && s !== "—") personal.add(s);
    return s;
  };
  const trace: TraceStep[] = [...(ctx.trace ?? [])];
  const cites = new Map<string, ElementRef>();
  for (const c of ctx.citations ?? []) cites.set(`${c.kind}:${c.id}`, c);
  const cite = (kind: ElementRef["kind"], id: string, label: string) => cites.set(`${kind}:${id}`, { kind, id, label });
  const policies: string[] = [];
  const base = { policies, trace, engine: ctx.engine, role: ctx.role, plan } as const;
  const abstain = (text: string, confidence = 0.2): AgentAnswer => {
    trace.push({ step: "Abstain", detail: text });
    return { ...base, status: "abstained", text, citations: [...cites.values()], confidence };
  };

  if (plan.intent === "diagnose" || plan.intent === "refute") {
    const node = model.nodes.find((n) => n.id === plan.node);
    if (!node || !plan.period) return abstain("That strategy node or period is not defined.");
    if (!computable(node, model)) return abstain(`${node.label} is planned in this strategy model: it has no data yet.`);
    const db = await dbFor(ctx);
    applied.add("node");
    applied.add("period");
    if (plan.country) applied.add("country");
    if (plan.cause) applied.add("cause");
    const { runDiagnose, runRefute } = await import("./diagnose");
    const result = plan.intent === "diagnose" ? await runDiagnose(db, ctx.role, plan, trace, model) : await runRefute(db, ctx.role, plan, trace, model);
    return { ...base, ...result, citations: [...cites.values()], confidence: result.status === "answered" ? 0.8 : 0.2 };
  }

  if (plan.intent === "simulate") {
    if (!plan.lever || plan.size === undefined || !plan.country || !plan.period) return abstain("Simulate needs a lever, a size, a country and a period.");
    const db = await dbFor(ctx);
    for (const s of ["lever", "size", "country", "period"] as const) applied.add(s);
    const { runSimulate } = await import("./simulate");
    const result = await runSimulate(db, ctx.role, plan, trace, model);
    // A lever beyond its limits or outside the role's rights is a governance refusal, like a masking policy.
    if (result.status === "refused") policies.push("lever-scope");
    return { ...base, ...result, citations: [...cites.values()], confidence: result.status === "answered" ? 0.6 : 0.2 };
  }

  if (plan.intent === "test_design") {
    if (!plan.lever || !plan.country) return abstain("A test design needs a lever and a country.");
    const db = await dbFor(ctx);
    applied.add("lever");
    applied.add("country");
    const { runTestDesign } = await import("./test-design");
    const result = await runTestDesign(db, ctx.role, plan, trace, model, ctx.proposer ?? ctx.role);
    if (result.status === "refused") policies.push("lever-scope");
    return criticGate({ ...base, ...result, citations: [...cites.values()], confidence: result.status === "answered" ? 0.6 : 0.2 }, ctx.proposer ?? ctx.role, plan, trace, model);
  }

  if (plan.intent === "measure") {
    if (!plan.cause) return abstain("A measure needs a campaign on the event calendar.");
    const db = await dbFor(ctx);
    applied.add("cause");
    const { runMeasure } = await import("./measure");
    const result = await runMeasure(db, ctx.role, plan, trace, model);
    return { ...base, ...result, citations: [...cites.values()], confidence: result.status === "answered" ? 0.7 : 0.2 };
  }

  if (plan.intent === "goal") {
    const db = await dbFor(ctx);
    const { runGoal } = await import("./goal");
    const result = await runGoal(db, ctx.role, trace, model);
    return { ...base, ...result, citations: [...cites.values()], confidence: result.status === "answered" ? 0.7 : 0.2 };
  }

  if (plan.intent === "options") {
    if (!plan.country) return abstain("An options memo needs a country.");
    const db = await dbFor(ctx);
    applied.add("country");
    const { runOptions } = await import("./options");
    const result = await runOptions(db, ctx.role, plan, trace, model, ctx.proposer ?? ctx.role);
    return criticGate({ ...base, ...result, citations: [...cites.values()], confidence: result.status === "answered" ? 0.6 : 0.2 }, ctx.proposer ?? ctx.role, plan, trace, model);
  }

  if (plan.intent === "headroom") {
    if (!plan.country || !plan.period) return abstain("Headroom needs a country and a period.");
    const db = await dbFor(ctx);
    applied.add("country");
    applied.add("period");
    if (plan.benchmarkCountry) applied.add("benchmarkCountry");
    if (plan.node) applied.add("node");
    const { runHeadroom } = await import("./headroom");
    const result = await runHeadroom(db, ctx.role, plan, trace, model);
    return { ...base, ...result, citations: [...cites.values()], confidence: 0.7 };
  }

  if (plan.intent === "detect" || plan.intent === "decompose") {
    const node = model.nodes.find((n) => n.id === plan.node);
    if (!node || !plan.period) return abstain("That strategy node or period is not defined.");
    if (!computable(node, model)) return abstain(`${node.label} is planned in this strategy model: it has no data yet.`);
    const db = await dbFor(ctx);
    applied.add("node");
    applied.add("period");
    if (plan.country) applied.add("country");
    const weeks = (from: string, to: string) => {
      const out: string[] = [];
      for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
        const d = new Date(t);
        if (d.getUTCDay() === 1) out.push(d.toISOString().slice(0, 10));
      }
      return out;
    };
    const inWindow = weeks(plan.period.from, plan.period.to);
    if (!inWindow.length) return abstain("That period contains no Monday-start week.");
    if (plan.intent === "detect") {
      const week = inWindow.at(-1)!;
      const trailFrom = new Date(Date.parse(`${week}T00:00:00Z`) - 56 * 86_400_000).toISOString().slice(0, 10);
      const q = compileDetect(ctx.role, node.id, week, trailFrom, plan.country, model);
      trace.push({ step: "SQL", detail: q.sql.replace(/\n/g, " ") });
      const row = (await db.query(q.sql, q.params, ctx.role))[0] ?? {};
      const value = Number(row.value ?? 0);
      const mean = Number(row.mean ?? 0);
      const sd = Number(row.sd ?? 0);
      const n = Number(row.n ?? 0);
      const low = mean - 2 * sd;
      const high = mean + 2 * sd;
      const outside = n >= 4 && (value < low || value > high);
      const label = outside ? "outside" : "inside";
      return {
        ...base,
        status: "answered",
        text: `${node.label} in the week of ${week}${plan.country ? ` in ${plan.country}` : ""} is ${value.toFixed(2)}, ${label} its normal range ${low.toFixed(2)} to ${high.toFixed(2)} from the prior ${n} weeks.`,
        value,
        label,
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    applied.add("decomposeBy");
    const prev = previousPeriod(plan.period);
    const windowValue = async (id: string, from: string, to: string) => {
      const q = compileWindow(ctx.role, id, from, to, plan.country, model);
      trace.push({ step: "SQL", detail: q.sql.replace(/\n/g, " ") });
      return Number((await db.query(q.sql, q.params, ctx.role))[0]?.value ?? 0);
    };
    const now = await windowValue(node.id, plan.period.from, plan.period.to);
    const was = await windowValue(node.id, prev.from, prev.to);
    const change = now - was;
    if (plan.decomposeBy === "segment") {
      const q = compileMixRate(ctx.role, plan.period.from, plan.period.to, prev.from, prev.to, plan.country, model);
      trace.push({ step: "SQL", detail: q.sql.replace(/\n/g, " ") });
      const row = (await db.query(q.sql, q.params, ctx.role))[0] ?? {};
      const mix = Number(row.mix ?? 0);
      const rate = Number(row.rate ?? 0);
      return {
        ...base,
        status: "answered",
        text: `${node.label} changed by ${change.toFixed(2)} from ${prev.label} to ${plan.period.label}: mix ${mix.toFixed(2)}, rate ${rate.toFixed(2)}.`,
        value: change,
        groups: [
          { key: "mix", value: mix },
          { key: "rate", value: rate },
        ],
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    const kids = node.formula?.children ?? [];
    const parts: { key: string; value: number; label: string }[] = [];
    if (node.formula && kids.length === 2) {
      const [a, b] = kids;
      const a1 = await windowValue(a, plan.period.from, plan.period.to);
      const b1 = await windowValue(b, plan.period.from, plan.period.to);
      const a0 = await windowValue(a, prev.from, prev.to);
      const b0 = await windowValue(b, prev.from, prev.to);
      const contrib =
        node.formula.op === "product"
          ? [
              { key: a, value: (a1 - a0) * b0 },
              { key: b, value: a1 * (b1 - b0) },
            ]
          : [
              { key: a, value: b1 ? (a1 - a0) / b0 : 0 },
              { key: b, value: b0 && b1 ? a1 * (1 / b1 - 1 / b0) : 0 },
            ];
      for (const part of contrib) parts.push({ ...part, label: model.nodes.find((n) => n.id === part.key)?.label ?? part.key });
    }
    return {
      ...base,
      status: "answered",
      text: `${node.label} changed by ${change.toFixed(2)} from ${prev.label} to ${plan.period.label}. ${parts.map((p) => `${p.label} explains ${p.value.toFixed(2)}`).join("; ")}.`,
      value: change,
      groups: parts.map((p) => ({ key: p.label, value: p.value })),
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }

  // ---------- 1. validate every reference against the ontology ----------
  const prop = (id: string): OntProperty | null => o.properties.find((p) => p.id === id) ?? null;
  const reach = (p: OntProperty): string | null => {
    if (p.classId === "customer") return null;
    const path = relationPath(o, "customer", p.classId);
    if (!path) return `The ontology has no relationship connecting Customer to ${o.classes.find((c) => c.id === p.classId)?.label ?? p.classId}, so "${p.label}" cannot be reached.`;
    for (const rid of path) {
      const r = o.relations.find((x) => x.id === rid)!;
      cite("relation", r.id, `${r.from} ${r.label} ${r.to}`);
    }
    return null;
  };
  const referenceProp = (id: string): OntProperty | string => {
    const p = prop(id);
    if (!p) return `"${id}" is not a property in this ontology version.`;
    if (p.binding === PLANNED) {
      cite("property", p.id, p.label);
      return `"${p.label}" is defined in the business glossary, but no data source delivers it yet (status: planned). I won't guess a value.`;
    }
    const err = reach(p) ?? (isRows(p) && rowsProblem(p) ? `${rowsProblem(p)}.` : null);
    if (err) return err;
    cite("property", p.id, p.label);
    return p;
  };

  type Resolved = { p: OntProperty; c: Condition };
  /** Segments and filters as conditions with their properties, or the reason one can't be used. */
  const resolve = (segments: string[], filters: Condition[]): Resolved[] | string => {
    const out: Resolved[] = [];
    for (const sid of segments) {
      const s = o.segments.find((x) => x.id === sid);
      if (!s) return `Segment "${sid}" is not defined in this ontology version.`;
      cite("segment", s.id, s.label);
      for (const b of baseSegments(s, o)) cite("segment", b.id, b.label);
      for (const c of s.conditions) {
        const p = referenceProp(c.property);
        if (typeof p === "string") return p;
        out.push({ p, c });
      }
    }
    for (const c of filters) {
      const p = referenceProp(c.property);
      if (typeof p === "string") return p;
      if (!p.filterable) return `"${p.label}" cannot be used as a filter.`;
      out.push({ p, c });
    }
    return out;
  };
  const selected = resolve(plan.segments, plan.filters);
  if (typeof selected === "string") return abstain(selected);
  // the group a percentage is of: the selection lies inside it, and it is the total compared with (ADR 0041)
  const inBase = resolve(plan.base?.segments ?? [], plan.base?.filters ?? []);
  if (typeof inBase === "string") return abstain(inBase);
  const baseConditions: Resolved[] = inBase;
  const conditions: Resolved[] = [...selected, ...baseConditions];
  const baseName = plan.base ? baseWords(plan.base, o) : undefined;
  // no default metric: the plan must name the one it means (checked by validatePlan)
  const metric = plan.metric ? o.metrics.find((m) => m.id === plan.metric) : undefined;
  if (plan.metric && !metric) return abstain(`Metric "${plan.metric}" is not defined in this ontology version.`);
  const metricProps: OntProperty[] = [];
  if (metric) {
    cite("metric", metric.id, metric.label);
    const refs = metric.calc.kind === "count" ? [] : metric.calc.kind === "ratio" ? [metric.calc.numerator, metric.calc.denominator] : [metric.calc.property];
    for (const r of refs) {
      const p = referenceProp(r);
      if (typeof p === "string") return abstain(`Metric "${metric.label}" cannot be computed: ${p}`);
      metricProps.push(p);
    }
  }
  const groupProps: OntProperty[] = [];
  for (const g of groupKeys(plan)) {
    const p = referenceProp(g);
    if (typeof p === "string") return abstain(p);
    if (!p.groupable) return abstain(`"${p.label}" cannot be used to group results.`);
    groupProps.push(p);
  }
  const groupProp: OntProperty | null = groupProps[0] ?? null;
  /** A group row from SQL (g0, g1 ...) as an answer group: one key, or both keys of a pair joined by KEY_SEP. */
  const toGroup = (r: Record<string, unknown>) => {
    const keys = groupProps.map((_, i) => String(r[`g${i}`]));
    return { key: keys.join(KEY_SEP), value: Math.round(Number(r.value ?? 0) * 10000) / 10000, n: Number(r.n), ...(keys.length > 1 ? { keys } : {}) };
  };
  /** A group key as people read it: category labels, both keys of a pair. */
  const groupLabel = (key: string) => key.split(KEY_SEP).map((k, i) => (groupProps[i] ? valueLabel(groupProps[i], k) : k)).join(KEY_SEP);
  const groupWords = groupProps.map((p) => p.label.toLowerCase()).join(" and ");
  /** Named comparison: keep the named groups, in the order named, and report any that have no customers. */
  const keepOnly = <G extends { key: string }>(out: G[]): { kept: G[]; missing: string[] } => {
    if (!plan.only?.length) return { kept: out, missing: [] };
    const kept: G[] = [];
    const missing: string[] = [];
    for (const v of plan.only) {
      const g = out.find((x) => x.key.toLowerCase() === v.toLowerCase());
      if (g) kept.push(g);
      else missing.push(v);
    }
    applied.add("only");
    trace.push({ step: "Named groups", detail: `Kept ${plan.only.join(" and ")} of ${groupProp!.label}${missing.length ? `; no customers in ${missing.join(", ")}` : ""}` });
    return { kept, missing };
  };
  let rankProp: OntProperty | null = null;
  if (plan.rank) {
    const p = referenceProp(plan.rank.property);
    if (typeof p === "string") return abstain(p);
    rankProp = p;
  }
  // a ranking from the ontology brings its own group: "least valuable" only ranks customers who have ordered
  const ranking = o.rankings.find((x) => x.id === (plan.rank?.ranking ?? plan.share?.ranking));
  if (ranking) {
    cite("ranking", ranking.id, ranking.label);
    const who = resolve([], ranking.conditions ?? []);
    if (typeof who === "string") return abstain(`The ranking "${ranking.label}" cannot be used: ${who}`);
    conditions.push(...who);
    trace.push({ step: "Ranking", detail: `"${ranking.label}" from the ontology: ${rankingWords(ranking, o)}` });
  }
  const rankingText = ranking ? ` Ranking used: “${ranking.label}” (${rankingWords(ranking, o)}).` : "";
  const fieldProps: OntProperty[] = [];
  for (const f of plan.fields) {
    const p = referenceProp(f);
    if (typeof p === "string") return abstain(p);
    fieldProps.push(p);
  }
  trace.push({ step: "Validate plan", detail: `All ${cites.size} referenced concepts exist and are reachable from Customer.` });

  // ---------- 2. policies ----------
  const policy = (kind: string) => o.policies.find((x) => x.kind === kind && x.roles.includes(ctx.role));
  const piiFields = fieldProps.filter((p) => p.pii !== "none");
  const mask = policy("mask_pii");
  if (piiFields.length && mask) {
    policies.push(mask.id);
    cite("policy", mask.id, mask.label);
    const names = piiFields.map((p) => p.label.toLowerCase()).join(" and ");
    trace.push({ step: "Apply policy", detail: `${mask.label}: ${names} hidden for the ${ctx.role} role.` });
    if (plan.intent === "list" || plan.intent === "lookup") {
      return {
        ...base,
        status: "refused",
        text: `I can't share ${names}: it is personal data, and the "${mask.label}" policy hides it for the ${ctx.role} role. A data steward can see it, or I can give you counts and segments instead.`,
        citations: [...cites.values()],
        confidence: 0.95,
      };
    }
  }
  const consent = plan.purpose === "activation" ? policy("consent_for_activation") : undefined;
  if (consent) {
    const cp = prop("email_consent");
    if (cp) {
      policies.push(consent.id);
      cite("policy", consent.id, consent.label);
      cite("property", cp.id, cp.label);
      conditions.push({ p: cp, c: { property: cp.id, op: "=", value: true } });
      trace.push({ step: "Apply policy", detail: `${consent.label}: only customers with provable email consent are included.` });
    }
  }

  // ---------- order grain: compiled SQL over the role's order facts ----------
  if (metric && metricGrain(metric, o) === "order") return runOrderPlan();

  // ---------- 3. scope: conditions, the top-share operator, the columns the role's view masks ----------
  const db = await dbFor(ctx);
  // the role's view masks some columns (names, contact details, age); they can be shown masked, never computed on
  const hidden = VIEW_MASKED[ctx.role];
  const computedOn = [...conditions.map(({ p }) => p), ...metricProps, ...groupProps, ...(rankProp ? [rankProp] : [])];
  for (const id of [plan.share?.property, plan.pareto?.property]) if (id && prop(id)) computedOn.push(prop(id)!);
  const maskedUse = computedOn.find((p) => hidden.includes(p.binding));
  if (maskedUse) return abstain(`"${maskedUse.label}" is masked in the ${ctx.role} view, so I can't filter, group, rank or compute on it for this role.`, 0.6);

  const seen = new Set<string>();
  const unique = conditions.filter(({ c }) => {
    const k = `${c.property}|${c.op}|${c.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const scope: CustomerScope = { conditions: unique };
  if (plan.share) {
    const sp = referenceProp(plan.share.property);
    if (typeof sp === "string") return abstain(sp);
    let gp: OntProperty | undefined;
    if (plan.share.perGroup) {
      const g = referenceProp(groupKeys(plan)[0]);
      if (typeof g === "string") return abstain(g);
      gp = g;
    }
    scope.share = { p: sp, order: plan.share.order, percent: plan.share.percent, count: plan.share.count, group: gp };
    trace.push({ step: "Apply operator", detail: `${shareWords(plan.share)} by ${sp.label}${gp ? ` within each ${gp.label.toLowerCase()}` : ""}, ties broken by customer id` });
  }
  trace.push({ step: "Filter", detail: unique.length ? unique.map(({ p, c }) => `${p.label} ${c.op} ${c.value}`).join(" AND ") : "No filters" });
  const query = async (q: CustomerQuery, s: CustomerScope = scope) => {
    const c = compileCustomerQuery(plan, o, ctx.role, s, q);
    trace.push({ step: "SQL", detail: `${c.sql}${Object.keys(c.params).length ? `  -- params ${JSON.stringify(c.params)}` : ""}` });
    return (await db.query(c.sql, c.params, ctx.role)).map(camelRow);
  };
  if (plan.entity) applied.add("entity");
  if (plan.segments.length) applied.add("segments");
  if (plan.filters.length) applied.add("filters");
  if (plan.share) applied.add("share");

  const unit = metric?.unit;
  const scopeText = () => {
    const parts = [
      ...(plan.share ? [`${shareWords(plan.share)} by ${prop(plan.share.property)!.label.toLowerCase()}${plan.share.perGroup ? " per group" : ""}`] : []),
      ...plan.segments.map((s) => o.segments.find((x) => x.id === s)!.label.toLowerCase()), ...plan.filters.map((f) => `${prop(f.property)!.label.toLowerCase()} ${f.op === "=" || f.op === "contains" ? "" : f.op + " "}${f.value}`)];
    return parts.length ? ` (${parts.join(", ")}${consent ? ", consented" : ""})` : consent ? " (consented)" : "";
  };
  const round = (v: number) => Math.round(v * 10000) / 10000;
  const maskNames = !!policy("mask_pii");
  /** A personal value as this role may see it: masked by the view, else by the policy. */
  const shown = (p: OntProperty, v: unknown): string => {
    if (p.pii === "none") return displayValue(p, v);
    if (hidden.includes(p.binding)) return pv(v === null || v === undefined ? "—" : String(v));
    return pv(maskNames ? maskValue(p.binding, v) : displayValue(p, v));
  };
  const markMasked = () => {
    const m = policy("mask_pii");
    if (m && !policies.includes(m.id)) {
      policies.push(m.id);
      cite("policy", m.id, m.label);
    }
  };

  // ---------- 4. compute ----------
  if (plan.intent === "lookup") {
    const [r] = await query({ kind: "lookup", id: plan.entity! });
    if (!r) return abstain(`There is no customer with id ${plan.entity}.`, 0.6);
    const shownProps = fieldProps.length ? fieldProps : (["lifecycle_segment", "order_count", "lifetime_value", "churn_risk", "city"].map(prop).filter(Boolean) as OntProperty[]);
    const nameProp = prop("full_name");
    const who = nameProp ? shown(nameProp, r[valueKey(nameProp)]) : String(r.id);
    const facts = shownProps.map((p) => `${p.label}: ${shown(p, r[valueKey(p)])}`);
    if (fieldProps.length) applied.add("fields");
    trace.push({ step: "Lookup", detail: `Read ${shownProps.length} attributes of ${r.id}` });
    const single = shownProps.length === 1 ? shownProps[0] : null;
    return {
      ...base,
      status: "answered",
      text: single ? `${single.label} of ${r.id} (${who}) is ${shown(single, r[valueKey(single)])}.` : `${r.id} (${who}): ${facts.join("; ")}.`,
      value: single && typeof r[valueKey(single)] === "number" ? (r[valueKey(single)] as number) : undefined,
      label: single && typeof r[valueKey(single)] === "string" ? (r[valueKey(single)] as string) : undefined,
      ids: [String(r.id)],
      table: { columns: ["Attribute", "Value"], rows: shownProps.map((p) => [p.label, shown(p, r[valueKey(p)])]) },
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }

  if (plan.intent === "group" || plan.intent === "top_group") {
    applied.add("groupBy");
    applied.add("metric");
    const named = keepOnly((await query({ kind: "group", by: groupProps })).map(toGroup));
    let out = named.kept;
    const k = policy("min_group_size");
    let hiddenGroups = 0;
    if (k) {
      const min = Number(k.params?.k ?? 5);
      hiddenGroups = out.filter((g) => g.n < min).length;
      if (hiddenGroups) {
        policies.push(k.id);
        cite("policy", k.id, k.label);
        trace.push({ step: "Apply policy", detail: `${k.label}: ${hiddenGroups} group(s) under ${min} customers hidden.` });
      }
      out = out.filter((g) => g.n >= min);
    }
    if (!plan.only?.length) out.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
    // operator: compare groups with the overall value and with each other
    let comparison: AgentAnswer["comparison"];
    if (plan.compare === "spread" && out.length >= 2) {
      const [all] = await query({ kind: "aggregate" });
      const overall = round(Number(all?.value ?? 0));
      // customers without a value for the grouping are listed, but not ranked as highest or lowest
      const known = out.filter((g) => g.key !== "Unknown");
      const ranked = known.length >= 2 ? known : out;
      // months are listed by date, so the ends of the list are not the extremes
      const hi = winner(ranked)!;
      const lo = winner(ranked, true)!;
      comparison = { overall, highest: hi.key, lowest: lo.key, gap: round(hi.value - lo.value) };
      applied.add("compare");
      trace.push({ step: "Compare groups", detail: `Overall ${fmtNumber(overall, unit)}; gap between highest and lowest ${fmtNumber(comparison.gap, unit)}` });
    }
    const label = groupLabel;
    // group size and display label travel with each group, for charts and tooltips
    const withN = (g: { key: string; value: number; n: number; keys?: string[] }) => ({ key: g.key, value: g.value, n: g.n, ...(label(g.key) !== g.key ? { label: label(g.key) } : {}), ...(g.keys ? { keys: g.keys } : {}) });
    const hiddenField = hiddenGroups ? { hiddenGroups } : {};
    const minK = Number(k?.params?.k ?? 5);
    const hiddenText = hiddenGroups ? ` ${hiddenGroups} ${groupProps.length > 1 ? "pair(s)" : "group(s)"} with fewer than ${minK} customers ${hiddenGroups === 1 ? "is" : "are"} hidden.` : "";
    trace.push({ step: "Aggregate", detail: `${metric!.label} by ${groupWords}: ${out.length} groups` });
    if (plan.only?.length) {
      const missingText = named.missing.length ? ` No customers are in ${named.missing.join(" or ")}.` : "";
      if (!out.length) return abstain(`None of the named groups (${plan.only.join(", ")}) can be shown.${missingText}${hiddenText}`, 0.6);
      const pair =
        out.length === 2 && plan.only.length === 2
          ? { first: out[0].key, second: out[1].key, firstValue: out[0].value, secondValue: out[1].value, difference: round(out[0].value - out[1].value) }
          : undefined;
      const values = out.map((g) => `${label(g.key)} ${fmtNumber(g.value, unit)}`).join(", ");
      const diffText = pair ? `; ${label(pair.first)} is ${fmtNumber(Math.abs(pair.difference), unit)} ${pair.difference >= 0 ? "higher" : "lower"} than ${label(pair.second)}` : "";
      return {
        ...base,
        status: "answered",
        text: `${metric!.label}${scopeText()}: ${values}${diffText}.${missingText}${hiddenText}`,
        unit,
        groups: out.map(withN),
        ...(pair ? { pair } : {}),
        ...hiddenField,
        table: { columns: [groupProp!.label, metric!.label, "Customers"], rows: out.map((g) => [label(g.key), fmtNumber(g.value, unit), num(g.n)]) },
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    if (groupProps.length > 1) {
      return {
        ...base,
        status: "answered",
        text: `${metric!.label} by ${groupWords}${scopeText()}: ${out.length} pairs. Highest: ${out
          .slice(0, 3)
          .map((g) => `${label(g.key)} ${fmtNumber(g.value, unit)}`)
          .join(", ")}${out.length > 3 ? ` and ${out.length - 3} more` : ""}.${hiddenText}`,
        unit,
        groups: out.map(withN),
        ...hiddenField,
        table: { columns: [...groupProps.map((p) => p.label), metric!.label, "Customers"], rows: out.map((g) => [...g.key.split(KEY_SEP).map((x, i) => valueLabel(groupProps[i], x)), fmtNumber(g.value, unit), num(g.n)]) },
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    if (plan.intent === "top_group") {
      if (plan.lowest) applied.add("lowest");
      const top = winner(out.filter((g) => g.key !== "Unknown"), plan.lowest);
      return {
        ...base,
        status: top ? "answered" : "abstained",
        text: top ? `${label(top.key)} ${plan.lowest ? "is lowest" : "leads"} on ${metric!.label.toLowerCase()} with ${fmtNumber(top.value, unit)}${scopeText()}.${hiddenText}` : "No groups to compare.",
        label: top?.key,
        value: top?.value,
        unit,
        groups: out.map(withN),
        ...hiddenField,
        table: { columns: [groupProp!.label, metric!.label], rows: out.map((g) => [label(g.key), fmtNumber(g.value, unit)]) },
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    if (comparison) {
      const c = comparison;
      return {
        ...base,
        status: "answered",
        text: `${metric!.label} by ${groupProp!.label.toLowerCase()}${scopeText()}: highest ${label(c.highest)} ${fmtNumber(out.find((g) => g.key === c.highest)!.value, unit)}, lowest ${label(c.lowest)} ${fmtNumber(out.find((g) => g.key === c.lowest)!.value, unit)}, a gap of ${fmtNumber(c.gap, unit)}. Overall: ${fmtNumber(c.overall, unit)}.`,
        unit,
        comparison: c,
        groups: out.map((g) => ({ ...withN(g), diff: round(g.value - c.overall) })),
        ...hiddenField,
        table: {
          columns: [groupProp!.label, metric!.label, "Difference from overall"],
          rows: out.map((g) => [label(g.key), fmtNumber(g.value, unit), `${g.value >= c.overall ? "+" : "−"}${fmtNumber(Math.abs(g.value - c.overall), unit)}`]),
        },
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    return {
      ...base,
      status: "answered",
      text: `${metric!.label} by ${groupProp!.label.toLowerCase()}${scopeText()}: ${out
        .slice(0, 4)
        .map((g) => `${label(g.key)} ${fmtNumber(g.value, unit)}`)
        .join(", ")}${out.length > 4 ? ` and ${out.length - 4} more` : ""}.`,
      unit,
      groups: out.map(withN),
      ...hiddenField,
      table: { columns: [groupProp!.label, metric!.label], rows: out.map((g) => [label(g.key), fmtNumber(g.value, unit)]) },
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }

  if (plan.intent === "top_per_group") {
    applied.add("groupBy");
    applied.add("rank");
    if (fieldProps.length) applied.add("fields");
    const b = valueKey(rankProp!);
    const rowsOut = await query({ kind: "top_per_group", by: rankProp!, order: plan.rank!.order, limit: plan.rank!.limit, group: groupProp! });
    const groups = new Map<string, { size: number; rows: DataRow[] }>();
    for (const r of rowsOut) {
      const key = String(r.groupKey);
      const g = groups.get(key) ?? { size: Number(r.groupSize), rows: [] };
      g.rows.push(r);
      groups.set(key, g);
    }
    let entries = [...groups.entries()];
    const k = policy("min_group_size");
    if (k) {
      const min = Number(k.params?.k ?? 5);
      const hiddenN = entries.filter(([, g]) => g.size < min).length;
      if (hiddenN) {
        policies.push(k.id);
        cite("policy", k.id, k.label);
        trace.push({ step: "Apply policy", detail: `${k.label}: ${hiddenN} group(s) under ${min} customers hidden.` });
      }
      entries = entries.filter(([, g]) => g.size >= min);
    }
    entries.sort((a, z) => a[0].localeCompare(z[0]));
    const perGroup = entries.map(([key, g]) => ({ key, rows: g.rows }));
    trace.push({ step: "Rank within groups", detail: `Top ${plan.rank!.limit} by ${rankProp!.label} (${plan.rank!.order}) in each of ${perGroup.length} ${groupProp!.label.toLowerCase()} groups` });
    const nameProp = prop("full_name");
    if (nameProp && maskNames) markMasked();
    const glabel = (key: string) => valueLabel(groupProp!, key);
    const table = {
      columns: [groupProp!.label, "Customer", ...(nameProp ? ["Name"] : []), rankProp!.label, ...fieldProps.map((p) => p.label)],
      rows: perGroup.flatMap((g) => g.rows.map((r) => [glabel(g.key), String(r.id), ...(nameProp ? [shown(nameProp, r.name)] : []), displayValue(rankProp!, r[b]), ...fieldProps.map((p) => shown(p, r[valueKey(p)]))])),
    };
    return {
      ...base,
      status: "answered",
      text: `${plan.rank!.order === "asc" ? "Lowest" : "Top"} ${plan.rank!.limit} customers by ${rankProp!.label.toLowerCase()} in each ${groupProp!.label.toLowerCase()}${scopeText()}: ${perGroup
        .slice(0, 3)
        .map((g) => `${glabel(g.key)} ${g.rows.map((r) => r.id).join(", ")}`)
        .join("; ")}${perGroup.length > 3 ? ` and ${perGroup.length - 3} more` : ""}.${rankingText}`,
      ids: perGroup.flatMap((g) => g.rows.map((r) => String(r.id))),
      perGroup: perGroup.map((g) => ({ key: g.key, ids: g.rows.map((r) => String(r.id)) })),
      table,
      citations: [...cites.values()],
      confidence: 0.85,
    };
  }

  if (plan.intent === "rank" || plan.intent === "list") {
    if (plan.intent === "rank") applied.add("rank");
    if (fieldProps.length) applied.add("fields");
    const rs = plan.intent === "rank" ? await query({ kind: "rank", by: rankProp!, order: plan.rank!.order, limit: plan.rank!.limit }) : await query({ kind: "list", limit: 50 });
    if (plan.intent === "rank") trace.push({ step: "Rank", detail: `Top ${plan.rank!.limit} by ${rankProp!.label} (${plan.rank!.order})` });
    const total = plan.intent === "list" ? Number(rs[0]?.matchTotal ?? 0) : rs.length;
    const nameProp = prop("full_name");
    if (nameProp && maskNames) markMasked();
    const cols = ["Customer", ...(nameProp ? ["Name"] : []), ...(rankProp ? [rankProp.label] : []), ...fieldProps.map((p) => p.label)];
    const table = {
      columns: cols,
      rows: rs.map((r) => [String(r.id), ...(nameProp ? [shown(nameProp, r.name)] : []), ...(rankProp ? [displayValue(rankProp, r[valueKey(rankProp)])] : []), ...fieldProps.map((p) => shown(p, r[valueKey(p)]))]),
    };
    const ids = rs.map((r) => String(r.id));
    return {
      ...base,
      status: "answered",
      text:
        plan.intent === "rank"
          ? `${plan.rank!.order === "asc" ? (ids.length === 1 ? `Customer with the lowest ${rankProp!.label.toLowerCase()}` : `${ids.length} customers with the lowest ${rankProp!.label.toLowerCase()}`) : `${ids.length === 1 ? "Top customer" : `Top ${ids.length} customers`} by ${rankProp!.label.toLowerCase()}`}${scopeText()}: ${ids.slice(0, 5).join(", ")}${ids.length > 5 ? "…" : ""}.${rankingText}`
          : `${num(total)} customers match${scopeText()}${plan.purpose === "activation" ? ", ready to export as an audience" : ""}. Showing ${ids.length}.`,
      value: plan.intent === "list" ? total : undefined,
      ids,
      table,
      citations: [...cites.values()],
      confidence: 0.85,
    };
  }

  if (plan.intent === "pareto") {
    const pp = referenceProp(plan.pareto!.property);
    if (typeof pp === "string") return abstain(pp);
    const pts = await query({ kind: "pareto", by: pp, percent: plan.pareto!.percent });
    const head = pts[0];
    const total = Number(head?.total ?? 0);
    if (total <= 0) return abstain(`No customer in this selection has a positive ${pp.label.toLowerCase()}, so there is no total to divide.`, 0.6);
    const customers = Number(head.customers);
    const n = Number(head.n);
    const acc = Number(head.acc);
    applied.add("pareto");
    const money = pp.binding === "clv" || pp.binding === "revenue";
    const f = (v: number) => (money ? eur(v, 0) : num(v));
    const customerShare = n / customers;
    // concentration curve at every whole percent of customers, ranked high to low; customers
    // without a positive value add nothing, so the curve flattens once they are reached
    const curve = pts.map((r) => ({ x: Number(r.pct) / 100, y: round(Number(r.cumAt) / total) }));
    trace.push({ step: "Pareto", detail: `Sorted ${num(Number(head.positive))} customers with a positive ${pp.label} from high to low and added them up until ${plan.pareto!.percent}% of ${f(total)} was reached: ${num(n)} customers` });
    return {
      ...base,
      status: "answered",
      text: `${num(n)} customers (${pct(customerShare)} of ${num(customers)}${scopeText()}) make up ${plan.pareto!.percent}% of ${pp.label.toLowerCase()}: ${f(acc)} of ${f(total)}.`,
      value: n,
      unit: "count",
      pareto: { customers: n, ofCustomers: customers, customerShare: round(customerShare), value: round(acc), total: round(total), percent: plan.pareto!.percent, curve },
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }

  // aggregate
  applied.add("metric");
  const [agg] = await query({ kind: "aggregate" });
  if (metric?.calc.kind === "ratio" && !Number(agg?.den ?? 0))
    // a ratio over nothing is undefined, not 0 (a return rate with no orders)
    return abstain(`${metric.label} is undefined here: there is no ${metricProps[1].label.toLowerCase()} to divide by${scopeText()}.`, 0.6);
  const value = round(Number(agg?.value ?? 0));
  trace.push({ step: "Aggregate", detail: `${metric!.label} = ${fmtNumber(value, unit)} over ${num(Number(agg?.n ?? 0))} customers` });
  const audience = plan.purpose === "activation" ? " This audience is ready to export." : "";
  if (plan.compare === "share_of_total") {
    // the same metric over the base group, or over every customer with no filters, segments or operators
    const [all] = plan.base ? await query({ kind: "aggregate" }, { conditions: baseConditions }) : await query({ kind: "total" });
    if (plan.base) applied.add("base");
    const total = round(Number(all?.value ?? 0));
    const share = total ? round(value / total) : 0;
    applied.add("compare");
    trace.push({ step: "Compare with total", detail: `${fmtNumber(value, unit)} of ${fmtNumber(total, unit)} for ${baseName ?? "all customers"} = ${pct(share)}` });
    if (baseName && !total) return abstain(`There is nobody in ${baseName}, so there is no percentage of it.`, 0.6);
    return {
      ...base,
      status: "answered",
      text: `${baseName ? `${pct(share)} of ${baseName}: ${fmtNumber(value, unit)} of ${fmtNumber(total, unit)}` : `${metric!.label}`}${baseName ? `${scopeText()} (${metric!.label.toLowerCase()})` : `${scopeText()}: ${fmtNumber(value, unit)}, which is ${pct(share)} of ${fmtNumber(total, unit)} for all customers`}.`,
      // a percentage of a named group is the answer itself; both counts stay in shareOfTotal
      value: baseName ? share : value,
      unit: baseName ? "pct" : unit,
      shareOfTotal: { value, total, share, ...(baseName ? { of: baseName } : {}) },
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }
  return {
    ...base,
    status: "answered",
    text: `${metric!.label}${scopeText()}: ${fmtNumber(value, unit)}.${audience}${rankingText}`,
    value,
    unit,
    citations: [...cites.values()],
    confidence: 0.9,
  };

  /** Order-grain plans: aggregate, group or top group over the role's order facts, as compiled SQL. */
  async function runOrderPlan(): Promise<AgentAnswer> {
    const r4 = (v: number) => Math.round(v * 10000) / 10000;
    const db = await dbFor(ctx);
    const seenKeys = new Set<string>();
    const conds = conditions.filter(({ c }) => {
      const k = `${c.property}|${c.op}|${c.value}`;
      if (seenKeys.has(k)) return false;
      seenKeys.add(k);
      return true;
    });
    const groupBy = groupProps;
    const unitO = metric!.unit;
    const run1 = async (opts: Parameters<typeof compileOrderQuery>[3]) => {
      const q = compileOrderQuery(plan, o, ctx.role, opts);
      trace.push({ step: "SQL", detail: `${q.sql.replace(/\n/g, " ")}${Object.keys(q.params).length ? `  -- params ${JSON.stringify(q.params)}` : ""}` });
      return db.query(q.sql, q.params, ctx.role);
    };
    const res = await run1({ conditions: conds, groupBy, period: true });
    if (plan.segments.length) applied.add("segments");
    if (plan.filters.length) applied.add("filters");
    if (plan.period) applied.add("period");
    applied.add("metric");
    const windowText = plan.period ? ` ${plan.period.label} (${describeWindow(plan.period)})` : "";
    const cancelled = metric!.calc.kind === "count" && !conds.some(({ p }) => p.id === "order_status") ? ", excluding cancelled orders" : "";
    const scope = conds.length ? ` (${conds.map(({ p, c }) => `${p.label.toLowerCase()} ${c.op === "=" || c.op === "contains" ? "" : c.op + " "}${valueLabel(p, c.value)}`).join(", ")}${consent ? ", consented" : ""})` : "";
    trace.push({ step: "Filter", detail: `${[...(plan.period ? [`order date ${plan.period.from} to ${plan.period.to}`] : []), ...conds.map(({ p, c }) => `${p.label} ${c.op} ${c.value}`)].join(" AND ") || "No filters"}${cancelled ? "; cancelled orders left out" : ""}` });

    if (plan.intent === "aggregate") {
      const row = res[0] ?? { value: 0, n: 0, orders: 0 };
      if (row.value === null || row.value === undefined) return abstain(`${metric!.label} is undefined${windowText}${scope}: there is nothing to divide by.`, 0.6);
      const value = r4(Number(row.value));
      trace.push({ step: "Aggregate", detail: `${metric!.label} = ${fmtNumber(value, unitO)} over ${num(Number(row.orders))} orders from ${num(Number(row.n))} customers` });
      if (plan.compare === "share_of_total") {
        // orders of the base group in the same period, or all orders
        const all = await run1({ conditions: baseConditions, groupBy: [], period: !!plan.base });
        if (plan.base) applied.add("base");
        const total = r4(Number(all[0]?.value ?? 0));
        const share = total ? r4(value / total) : 0;
        applied.add("compare");
        return {
          ...base,
          status: "answered",
          text: `${metric!.label}${windowText}${scope}: ${fmtNumber(value, unitO)}, which is ${pct(share)} of ${fmtNumber(total, unitO)} for ${baseName ? `orders of ${baseName}` : "all orders"}${cancelled}.`,
          value: baseName ? share : value,
          unit: baseName ? "pct" : unitO,
          shareOfTotal: { value, total, share, ...(baseName ? { of: baseName } : {}) },
          citations: [...cites.values()],
          confidence: 0.9,
        };
      }
      if (plan.compare === "period_change" && plan.period) {
        // the same metric in the window just before: the previous calendar month for a whole month, else the same number of days
        const prev = previousPeriod(plan.period);
        const before = await run1({ conditions: conds, groupBy: [], period: false, window: prev });
        const prevRaw = before[0]?.value;
        if (prevRaw === null || prevRaw === undefined) return abstain(`${metric!.label} is undefined for ${describeWindow(prev)}${scope}: there is nothing to divide by, so there is no baseline.`, 0.6);
        const previous = r4(Number(prevRaw));
        const change = r4(value - previous);
        const percent = previous ? r4(change / previous) : null;
        applied.add("compare");
        const sign = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
        const changeText = `${sign(change)}${fmtNumber(Math.abs(change), unitO)}`;
        const pctText = percent === null ? "the percent change is undefined because the baseline is 0" : `${sign(percent)}${pct(Math.abs(percent))}`;
        trace.push({ step: "Compare periods", detail: `${plan.period.from} to ${plan.period.to}: ${fmtNumber(value, unitO)}; ${prev.from} to ${prev.to}: ${fmtNumber(previous, unitO)}; change ${changeText} (${pctText})` });
        return {
          ...base,
          status: "answered",
          text: `${metric!.label}${windowText}${scope}: ${fmtNumber(value, unitO)}, against ${fmtNumber(previous, unitO)} in ${describeWindow(prev)}. A change of ${changeText} (${pctText})${cancelled}.`,
          value,
          unit: unitO,
          periodChange: { current: value, previous, change, percent, window: { ...plan.period }, previousWindow: { from: prev.from, to: prev.to, label: prev.label } },
          table: { columns: ["Period", "Window", metric!.label], rows: [[plan.period.label, describeWindow(plan.period), fmtNumber(value, unitO)], [prev.label, describeWindow(prev), fmtNumber(previous, unitO)], ["Change", percent === null ? "percent undefined (baseline 0)" : `${sign(percent)}${pct(Math.abs(percent))}`, changeText]] },
          citations: [...cites.values()],
          confidence: 0.9,
        };
      }
      return { ...base, status: "answered", text: `${metric!.label}${windowText}${scope}: ${fmtNumber(value, unitO)}${cancelled}.`, value, unit: unitO, citations: [...cites.values()], confidence: 0.9 };
    }

    // group and top group: one row per value of the grouping, with the customers behind it
    applied.add("groupBy");
    const namedO = keepOnly(res.map(toGroup));
    let out: { key: string; value: number; n: number; keys?: string[] }[] = namedO.kept;
    // a monthly series shows every month in the window, including months without orders (0 for a total)
    const monthly = groupProps.length === 1 && groupProps[0].binding === "order.orderMonth";
    const additiveO = metric!.calc.kind === "sum" || metric!.calc.kind === "count";
    let gapMonths = 0;
    if (monthly) {
      const have = new Set(out.map((g) => g.key));
      const keys = [...have].filter((x) => /^\d{4}-\d{2}$/.test(x)).sort();
      const span = plan.period ? monthsIn(plan.period) : keys.length ? monthsIn({ from: `${keys[0]}-01`, to: `${keys[keys.length - 1]}-28`, label: "" }) : [];
      const missingMonths = span.filter((m) => !have.has(m));
      if (additiveO) out = out.concat(missingMonths.map((m) => ({ key: m, value: 0, n: 0 })));
      else gapMonths = missingMonths.length;
      if (missingMonths.length) trace.push({ step: "Monthly series", detail: additiveO ? `${missingMonths.length} month(s) without orders shown as 0` : `${missingMonths.length} month(s) without orders have no ${metric!.label.toLowerCase()} and are left out` });
    }
    const k = policy("min_group_size");
    let hiddenGroups = 0;
    if (k) {
      const min = Number(k.params?.k ?? 5);
      // an empty month (no orders, no customers) identifies nobody, so it stays as 0
      hiddenGroups = out.filter((g) => g.n > 0 && g.n < min).length;
      if (hiddenGroups) {
        policies.push(k.id);
        cite("policy", k.id, k.label);
        trace.push({ step: "Apply policy", detail: `${k.label}: ${hiddenGroups} group(s) with fewer than ${min} customers hidden.` });
      }
      out = out.filter((g) => g.n === 0 || g.n >= min);
    }
    if (monthly) out.sort((a, b) => a.key.localeCompare(b.key));
    else if (!plan.only?.length) out.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
    const gp = groupProp!;
    const label = groupLabel;
    const withN = (g: { key: string; value: number; n: number; keys?: string[] }) => ({ key: g.key, value: g.value, n: g.n, ...(label(g.key) !== g.key ? { label: label(g.key) } : {}), ...(g.keys ? { keys: g.keys } : {}) });
    const hiddenField = hiddenGroups ? { hiddenGroups } : {};
    const hiddenText = hiddenGroups ? ` ${hiddenGroups} ${groupProps.length > 1 ? "pair(s)" : "group(s)"} with fewer than ${Number(k?.params?.k ?? 5)} customers ${hiddenGroups === 1 ? "is" : "are"} hidden.` : "";
    const gapText = gapMonths ? ` ${gapMonths} month(s) without orders have no ${metric!.label.toLowerCase()} and are left out.` : "";
    const table = { columns: [...groupProps.map((p) => p.label), metric!.label, "Customers"], rows: out.map((g) => [...g.key.split(KEY_SEP).map((x, i) => valueLabel(groupProps[i], x)), fmtNumber(g.value, unitO), num(g.n)] as (string | number)[]) };
    trace.push({ step: "Aggregate", detail: `${metric!.label} by ${groupWords}: ${out.length} groups` });
    // "Online" groups web and app orders: it is not a store, so it never wins a store ranking
    const online = gp.binding === "order.storeName" && out.some((g) => g.key === ONLINE) ? ` Web and app orders have no store and are shown as "${ONLINE}".` : "";
    if (plan.intent === "top_group") {
      const contenders = out.filter((g) => !(gp.binding === "order.storeName" && g.key === ONLINE) && g.key !== "Unknown");
      if (plan.lowest) applied.add("lowest");
      const top = winner(contenders, plan.lowest);
      if (!top) return abstain("No groups to compare.", 0.5);
      return {
        ...base,
        status: "answered",
        text: `${label(top.key)} ${plan.lowest ? "is lowest" : "leads"} on ${metric!.label.toLowerCase()}${windowText} with ${fmtNumber(top.value, unitO)}${scope}${cancelled}.${online}${hiddenText}`,
        label: top.key,
        value: top.value,
        unit: unitO,
        groups: out.map(withN),
        ...hiddenField,
        table,
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    if (plan.compare === "spread" && out.length >= 2) {
      const all = await run1({ conditions: conds, groupBy: [], period: true });
      const overall = r4(Number(all[0]?.value ?? 0));
      const ranked = out.filter((g) => g.key !== "Unknown" && g.key !== ONLINE).length >= 2 ? out.filter((g) => g.key !== "Unknown" && g.key !== ONLINE) : out;
      // months are listed by date, so the ends of the list are not the extremes
      const hi = winner(ranked)!;
      const lo = winner(ranked, true)!;
      const c = { overall, highest: hi.key, lowest: lo.key, gap: r4(hi.value - lo.value) };
      applied.add("compare");
      return {
        ...base,
        status: "answered",
        text: `${metric!.label}${windowText} by ${gp.label.toLowerCase()}${scope}: highest ${label(c.highest)} ${fmtNumber(hi.value, unitO)}, lowest ${label(c.lowest)} ${fmtNumber(lo.value, unitO)}, a gap of ${fmtNumber(c.gap, unitO)}. Overall: ${fmtNumber(overall, unitO)}${cancelled}.${online}${hiddenText}`,
        unit: unitO,
        comparison: c,
        groups: out.map((g) => ({ ...withN(g), diff: r4(g.value - overall) })),
        ...hiddenField,
        table: { columns: [gp.label, metric!.label, "Difference from overall", "Customers"], rows: out.map((g) => [label(g.key), fmtNumber(g.value, unitO), `${g.value >= overall ? "+" : "−"}${fmtNumber(Math.abs(g.value - overall), unitO)}`, num(g.n)]) },
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    if (plan.only?.length) {
      const missingText = namedO.missing.length ? ` No orders are in ${namedO.missing.join(" or ")}.` : "";
      if (!out.length) return abstain(`None of the named groups (${plan.only.join(", ")}) can be shown.${missingText}${hiddenText}`, 0.6);
      const pair = out.length === 2 && plan.only.length === 2 ? { first: out[0].key, second: out[1].key, firstValue: out[0].value, secondValue: out[1].value, difference: r4(out[0].value - out[1].value) } : undefined;
      const diffText = pair ? `; ${label(pair.first)} is ${fmtNumber(Math.abs(pair.difference), unitO)} ${pair.difference >= 0 ? "higher" : "lower"} than ${label(pair.second)}` : "";
      return {
        ...base,
        status: "answered",
        text: `${metric!.label}${windowText}${scope}: ${out.map((g) => `${label(g.key)} ${fmtNumber(g.value, unitO)}`).join(", ")}${diffText}${cancelled}.${missingText}${hiddenText}`,
        unit: unitO,
        groups: out.map(withN),
        ...(pair ? { pair } : {}),
        ...hiddenField,
        table,
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    if (monthly) {
      const total = r4(out.reduce((s, g) => s + g.value, 0));
      const top = [...out].sort((a, b) => b.value - a.value || a.key.localeCompare(b.key))[0];
      return {
        ...base,
        status: "answered",
        text: `${metric!.label}${windowText} by month${scope}: ${out.length} months${additiveO ? `, ${fmtNumber(total, unitO)} in total` : ""}${top ? `; highest ${top.key} with ${fmtNumber(top.value, unitO)}` : ""}${cancelled}.${gapText}${hiddenText}`,
        unit: unitO,
        groups: out.map(withN),
        ...hiddenField,
        table,
        citations: [...cites.values()],
        confidence: 0.9,
      };
    }
    return {
      ...base,
      status: "answered",
      text: `${metric!.label}${windowText} by ${groupWords}${scope}: ${out
        .slice(0, 4)
        .map((g) => `${label(g.key)} ${fmtNumber(g.value, unitO)}`)
        .join(", ")}${out.length > 4 ? ` and ${out.length - 4} more` : ""}${cancelled}.${online}${hiddenText}`,
      unit: unitO,
      groups: out.map(withN),
      ...hiddenField,
      table,
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }
}

/** The group with the highest (or lowest) value, whatever order the groups are listed in. */
const winner = <T extends { key: string; value: number }>(groups: T[], lowest = false): T | undefined =>
  [...groups].sort((a, b) => (lowest ? a.value - b.value : b.value - a.value) || a.key.localeCompare(b.key))[0];

/** The what-next critic (slice 3.4, ADR 0034): an answer that breaks a rule is not shown. */
async function criticGate(a: AgentAnswer, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel): Promise<AgentAnswer> {
  if (a.status !== "answered") return a;
  const { critique, CRITIC_RULES } = await import("./critic");
  const findings = critique(a, "", role, plan.country, model);
  trace.push({ step: "Critic", detail: findings.length ? findings.join(" ") : `Passed: ${CRITIC_RULES.join("; ")}` });
  const critic = { rules: [...CRITIC_RULES], findings };
  if (!findings.length) return { ...a, critic };
  return { ...a, status: "abstained", text: `The what-next check stopped this answer, so it is not shown. ${findings.join(" ")}`, critic, options: undefined, testPlan: undefined, value: undefined, confidence: 0.1 };
}

