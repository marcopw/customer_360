/**
 * Validates a plan against the ontology, applies governance policies, and executes it over
 * golden profiles. Both engines (deterministic planner and Claude) go through this one door,
 * so neither can read a column, join or definition the ontology does not grant.
 */
import { CATEGORIES } from "../data/reference";
import { eur, num, pct } from "../money";
import type { Condition, ElementRef, OntProperty, Ontology, Role } from "../ontology/types";
import { PLANNED } from "../ontology/types";
import { relationPath } from "../ontology/utils";
import type { AgentAnswer, AgentDb, DataRow, Plan, TraceStep } from "./types";
import { describeWindow } from "./calendar";
import { ONLINE } from "../profile/order-facts";
import { compileOrderQuery } from "./sql";
import { decideChart, describeChart, SUPPRESS_WORDS } from "./chart-spec";
import { explainPlan, metricGrain, PLAN_CONTRACT, shareWords, type Slot, uncoveredSlots, validatePlan } from "./validate";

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
  if (prop.binding === "topCategory") return CATEGORIES.find((c) => c.id === v)?.label ?? String(v);
  if (prop.binding === "categories") return (v as string[]).map((c) => CATEGORIES.find((x) => x.id === c)?.label ?? c).join(", ");
  if (typeof v === "number") return fmtNumber(v, prop.binding === "clv" || prop.binding === "revenue" || prop.binding === "aov" ? "eur" : prop.binding === "churnRisk" ? "pct" : undefined);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
};

/** A group key or filter value as people read it: category labels instead of ids. */
const valueLabel = (prop: OntProperty, v: unknown): string => {
  if (prop.binding === "topCategory" || prop.binding === "categories" || prop.binding === "order.category") return CATEGORIES.find((c) => c.id === v)?.label ?? String(v);
  return String(v);
};

function test(row: DataRow, prop: OntProperty, c: Condition): boolean {
  const v = row[prop.binding];
  if (c.op === "contains") return Array.isArray(v) && v.includes(String(c.value));
  if (v === null || v === undefined) return false;
  switch (c.op) {
    case "=":
      return String(v).toLowerCase() === String(c.value).toLowerCase();
    case "!=":
      return String(v).toLowerCase() !== String(c.value).toLowerCase();
    case ">":
      return (v as number) > Number(c.value);
    case ">=":
      return (v as number) >= Number(c.value);
    case "<":
      return (v as number) < Number(c.value);
    case "<=":
      return (v as number) <= Number(c.value);
  }
}

export interface ExecuteContext {
  ontology: Ontology;
  rows: DataRow[];
  role: Role;
  engine: AgentAnswer["engine"];
  trace?: TraceStep[];
  citations?: ElementRef[];
  /** The role views in DuckDB. Order-grain plans run here as compiled SQL. */
  db?: AgentDb;
}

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
    const err = reach(p);
    if (err) return err;
    cite("property", p.id, p.label);
    return p;
  };

  const conditions: { p: OntProperty; c: Condition }[] = [];
  for (const sid of plan.segments) {
    const s = o.segments.find((x) => x.id === sid);
    if (!s) return abstain(`Segment "${sid}" is not defined in this ontology version.`);
    cite("segment", s.id, s.label);
    for (const c of s.conditions) {
      const p = referenceProp(c.property);
      if (typeof p === "string") return abstain(p);
      conditions.push({ p, c });
    }
  }
  for (const c of plan.filters) {
    const p = referenceProp(c.property);
    if (typeof p === "string") return abstain(p);
    if (!p.filterable) return abstain(`"${p.label}" cannot be used as a filter.`);
    conditions.push({ p, c });
  }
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
  let groupProp: OntProperty | null = null;
  if (plan.groupBy) {
    const p = referenceProp(plan.groupBy);
    if (typeof p === "string") return abstain(p);
    if (!p.groupable) return abstain(`"${p.label}" cannot be used to group results.`);
    groupProp = p;
  }
  let rankProp: OntProperty | null = null;
  if (plan.rank) {
    const p = referenceProp(plan.rank.property);
    if (typeof p === "string") return abstain(p);
    rankProp = p;
    if (plan.rank.ranking) {
      const r = o.rankings.find((x) => x.id === plan.rank!.ranking);
      if (r) cite("ranking", r.id, r.label);
    }
  }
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

  // ---------- 3. filter ----------
  let rows = ctx.rows;
  if (plan.entity) {
    rows = rows.filter((r) => r.id === plan.entity);
    if (!rows.length) return abstain(`There is no customer with id ${plan.entity}.`, 0.6);
    applied.add("entity");
  }
  const seen = new Set<string>();
  const unique = conditions.filter(({ c }) => {
    const k = `${c.property}|${c.op}|${c.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  conditions.length = 0;
  conditions.push(...unique);
  for (const { p, c } of conditions) rows = rows.filter((r) => test(r, p, c));
  if (plan.segments.length) applied.add("segments");
  if (plan.filters.length) applied.add("filters");

  // operator: top or bottom X% by a numeric property, overall or within each group
  if (plan.share) {
    const sp = referenceProp(plan.share.property);
    if (typeof sp === "string") return abstain(sp);
    let gp: OntProperty | null = null;
    if (plan.share.perGroup) {
      const g = referenceProp(plan.groupBy!);
      if (typeof g === "string") return abstain(g);
      gp = g;
    }
    const { percent, count, order } = plan.share;
    const dir = order === "asc" ? 1 : -1;
    const buckets = new Map<string, DataRow[]>();
    for (const r of rows) {
      if (typeof r[sp.binding] !== "number") continue;
      const key = gp ? String(r[gp.binding] ?? "Unknown") : "all";
      buckets.set(key, [...(buckets.get(key) ?? []), r]);
    }
    const before = rows.length;
    rows = [...buckets.values()].flatMap((rs) => {
      // like PERCENT_RANK: keep the first ceil(n × p%) customers, ties broken by id
      const keep = count !== undefined ? Math.min(count, rs.length) : Math.ceil((rs.length * percent!) / 100);
      return [...rs].sort((x, y) => dir * ((x[sp.binding] as number) - (y[sp.binding] as number)) || String(x.id).localeCompare(String(y.id))).slice(0, keep);
    });
    applied.add("share");
    trace.push({
      step: "Apply operator",
      detail: `${shareWords(plan.share)} by ${sp.label}${gp ? ` within each ${gp.label.toLowerCase()}` : ""}: ${num(before)} → ${num(rows.length)} customers`,
    });
  }
  trace.push({
    step: "Filter",
    detail: conditions.length ? `${conditions.map(({ p, c }) => `${p.label} ${c.op} ${c.value}`).join(" AND ")} → ${num(rows.length)} customers` : `No filters → ${num(rows.length)} customers`,
  });

  const computeMetric = (rs: DataRow[]): number => {
    applied.add("metric");
    if (!metric || metric.calc.kind === "count") return rs.length;
    const num = (p: OntProperty, r: DataRow) => (typeof r[p.binding] === "number" ? (r[p.binding] as number) : null);
    if (metric.calc.kind === "sum") return rs.reduce((s, r) => s + (num(metricProps[0], r) ?? 0), 0);
    if (metric.calc.kind === "avg") {
      const vals = rs.map((r) => num(metricProps[0], r)).filter((x): x is number => x !== null);
      return vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : 0;
    }
    const n = rs.reduce((s, r) => s + (num(metricProps[0], r) ?? 0), 0);
    const d = rs.reduce((s, r) => s + (num(metricProps[1], r) ?? 0), 0);
    return d ? n / d : 0;
  };
  const unit = metric?.unit;
  const scopeText = () => {
    const parts = [
      ...(plan.share ? [`${shareWords(plan.share)} by ${prop(plan.share.property)!.label.toLowerCase()}${plan.share.perGroup ? " per group" : ""}`] : []),
      ...plan.segments.map((s) => o.segments.find((x) => x.id === s)!.label.toLowerCase()), ...plan.filters.map((f) => `${prop(f.property)!.label.toLowerCase()} ${f.op === "=" || f.op === "contains" ? "" : f.op + " "}${f.value}`)];
    return parts.length ? ` (${parts.join(", ")}${consent ? ", consented" : ""})` : consent ? " (consented)" : "";
  };
  const round = (v: number) => Math.round(v * 10000) / 10000;

  // ---------- 4. compute ----------
  if (plan.intent === "lookup") {
    const r = rows[0];
    const shown = fieldProps.length ? fieldProps : (["lifecycle_segment", "order_count", "lifetime_value", "churn_risk", "city"].map(prop).filter(Boolean) as OntProperty[]);
    const masked = (p: OntProperty) => (p.pii === "none" ? displayValue(p, r[p.binding]) : pv(policy("mask_pii") ? maskValue(p.binding, r[p.binding]) : displayValue(p, r[p.binding])));
    const nameProp = prop("full_name");
    const who = nameProp ? masked(nameProp) : String(r.id);
    const facts = shown.map((p) => `${p.label}: ${masked(p)}`);
    if (fieldProps.length) applied.add("fields");
    trace.push({ step: "Lookup", detail: `Read ${shown.length} attributes of ${r.id}` });
    const single = shown.length === 1 ? shown[0] : null;
    return {
      ...base,
      status: "answered",
      text: single ? `${single.label} of ${r.id} (${who}) is ${masked(single)}.` : `${r.id} (${who}): ${facts.join("; ")}.`,
      value: single && typeof r[single.binding] === "number" ? (r[single.binding] as number) : undefined,
      label: single && typeof r[single.binding] === "string" ? (r[single.binding] as string) : undefined,
      ids: [String(r.id)],
      table: { columns: ["Attribute", "Value"], rows: shown.map((p) => [p.label, masked(p)]) },
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }

  if (plan.intent === "group" || plan.intent === "top_group") {
    applied.add("groupBy");
    const groups = new Map<string, DataRow[]>();
    for (const r of rows) {
      const k = r[groupProp!.binding];
      const key = k === null || k === undefined ? "Unknown" : String(k);
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    let out = [...groups.entries()].map(([key, rs]) => ({ key, value: round(computeMetric(rs)), n: rs.length }));
    const k = policy("min_group_size");
    let hiddenGroups = 0;
    if (k) {
      const min = Number(k.params?.k ?? 5);
      const hidden = out.filter((g) => g.n < min).length;
      hiddenGroups = hidden;
      if (hidden) {
        policies.push(k.id);
        cite("policy", k.id, k.label);
        trace.push({ step: "Apply policy", detail: `${k.label}: ${hidden} group(s) under ${min} customers hidden.` });
      }
      out = out.filter((g) => g.n >= min);
    }
    out.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
    // operator: compare groups with the overall value and with each other
    let comparison: AgentAnswer["comparison"];
    if (plan.compare === "spread" && out.length >= 2) {
      const overall = round(computeMetric(rows));
      // customers without a value for the grouping are listed, but not ranked as highest or lowest
      const known = out.filter((g) => g.key !== "Unknown");
      const ranked = known.length >= 2 ? known : out;
      const hi = ranked[0];
      const lo = ranked[ranked.length - 1];
      comparison = { overall, highest: hi.key, lowest: lo.key, gap: round(hi.value - lo.value) };
      applied.add("compare");
      trace.push({ step: "Compare groups", detail: `Overall ${fmtNumber(overall, unit)}; gap between highest and lowest ${fmtNumber(comparison.gap, unit)}` });
    }
    const label = (key: string) => (groupProp!.binding === "topCategory" ? (CATEGORIES.find((c) => c.id === key)?.label ?? key) : key);
    // group size and display label travel with each group, for charts and tooltips
    const withN = (g: { key: string; value: number; n: number }) => ({ key: g.key, value: g.value, n: g.n, ...(label(g.key) !== g.key ? { label: label(g.key) } : {}) });
    const hiddenField = hiddenGroups ? { hiddenGroups } : {};
    trace.push({ step: "Aggregate", detail: `${metric!.label} by ${groupProp!.label}: ${out.length} groups` });
    if (plan.intent === "top_group") {
      const top = out[0];
      return {
        ...base,
        status: top ? "answered" : "abstained",
        text: top ? `${label(top.key)} leads on ${metric!.label.toLowerCase()} with ${fmtNumber(top.value, unit)}${scopeText()}.` : "No groups to compare.",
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
    const b = rankProp!.binding;
    const dir = plan.rank!.order === "asc" ? 1 : -1;
    const groups = new Map<string, DataRow[]>();
    for (const r of rows) {
      if (r[b] === null || r[b] === undefined) continue;
      const k = r[groupProp!.binding];
      const key = k === null || k === undefined ? "Unknown" : String(k);
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    let entries = [...groups.entries()];
    const k = policy("min_group_size");
    if (k) {
      const min = Number(k.params?.k ?? 5);
      const hidden = entries.filter(([, rs]) => rs.length < min).length;
      if (hidden) {
        policies.push(k.id);
        cite("policy", k.id, k.label);
        trace.push({ step: "Apply policy", detail: `${k.label}: ${hidden} group(s) under ${min} customers hidden.` });
      }
      entries = entries.filter(([, rs]) => rs.length >= min);
    }
    entries.sort((a, z) => a[0].localeCompare(z[0]));
    const perGroup = entries.map(([key, rs]) => ({
      key,
      rows: [...rs].sort((x, y) => dir * ((x[b] as number) - (y[b] as number)) || String(x.id).localeCompare(String(y.id))).slice(0, plan.rank!.limit),
    }));
    trace.push({ step: "Rank within groups", detail: `Top ${plan.rank!.limit} by ${rankProp!.label} (${plan.rank!.order}) in each of ${perGroup.length} ${groupProp!.label.toLowerCase()} groups` });
    const maskNames = !!policy("mask_pii");
    const nameProp = prop("full_name");
    if (nameProp && maskNames && !policies.includes("mask_pii")) {
      const m = policy("mask_pii")!;
      policies.push(m.id);
      cite("policy", m.id, m.label);
    }
    const glabel = (key: string) => (groupProp!.binding === "topCategory" ? (CATEGORIES.find((c) => c.id === key)?.label ?? key) : key);
    const table = {
      columns: [groupProp!.label, "Customer", ...(nameProp ? ["Name"] : []), rankProp!.label, ...fieldProps.map((p) => p.label)],
      rows: perGroup.flatMap((g) =>
        g.rows.map((r) => [
          glabel(g.key),
          String(r.id),
          ...(nameProp ? [pv(maskNames ? maskValue("name", r.name) : String(r.name))] : []),
          displayValue(rankProp!, r[b]),
          ...fieldProps.map((p) => (p.pii === "none" ? displayValue(p, r[p.binding]) : pv(maskNames ? maskValue(p.binding, r[p.binding]) : displayValue(p, r[p.binding])))),
        ]),
      ),
    };
    return {
      ...base,
      status: "answered",
      text: `Top ${plan.rank!.limit} customers by ${rankProp!.label.toLowerCase()} in each ${groupProp!.label.toLowerCase()}${scopeText()}: ${perGroup
        .slice(0, 3)
        .map((g) => `${glabel(g.key)} ${g.rows.map((r) => r.id).join(", ")}`)
        .join("; ")}${perGroup.length > 3 ? ` and ${perGroup.length - 3} more` : ""}.`,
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
    let rs = rows;
    if (plan.intent === "rank") {
      const b = rankProp!.binding;
      const dir = plan.rank!.order === "asc" ? 1 : -1;
      rs = [...rows].filter((r) => r[b] !== null).sort((x, y) => dir * ((x[b] as number) - (y[b] as number)) || String(x.id).localeCompare(String(y.id)));
      rs = rs.slice(0, plan.rank!.limit);
      trace.push({ step: "Rank", detail: `Top ${plan.rank!.limit} by ${rankProp!.label} (${plan.rank!.order})` });
    } else rs = rs.slice(0, 50);
    const nameProp = prop("full_name");
    const maskNames = !!policy("mask_pii");
    if (nameProp && maskNames && !policies.includes("mask_pii")) {
      const m = policy("mask_pii")!;
      policies.push(m.id);
      cite("policy", m.id, m.label);
    }
    const cols = ["Customer", ...(nameProp ? ["Name"] : []), ...(rankProp ? [rankProp.label] : []), ...fieldProps.map((p) => p.label)];
    const table = {
      columns: cols,
      rows: rs.map((r) => [
        String(r.id),
        ...(nameProp ? [pv(maskNames ? maskValue("name", r.name) : String(r.name))] : []),
        ...(rankProp ? [displayValue(rankProp, r[rankProp.binding])] : []),
        ...fieldProps.map((p) => (p.pii === "none" ? displayValue(p, r[p.binding]) : pv(maskNames ? maskValue(p.binding, r[p.binding]) : displayValue(p, r[p.binding])))),
      ]),
    };
    const ids = rs.map((r) => String(r.id));
    return {
      ...base,
      status: "answered",
      text:
        plan.intent === "rank"
          ? `${ids.length === 1 ? "Top customer" : `Top ${ids.length} customers`} by ${rankProp!.label.toLowerCase()}${scopeText()}: ${ids.slice(0, 5).join(", ")}${ids.length > 5 ? "…" : ""}.`
          : `${num(rows.length)} customers match${scopeText()}${plan.purpose === "activation" ? ", ready to export as an audience" : ""}. Showing ${ids.length}.`,
      value: plan.intent === "list" ? rows.length : undefined,
      ids,
      table,
      citations: [...cites.values()],
      confidence: 0.85,
    };
  }

  if (plan.intent === "pareto") {
    const pp = referenceProp(plan.pareto!.property);
    if (typeof pp === "string") return abstain(pp);
    const vals = rows.map((r) => r[pp.binding]).filter((v): v is number => typeof v === "number" && v > 0).sort((a, b) => b - a);
    const total = vals.reduce((s, v) => s + v, 0);
    if (total <= 0) return abstain(`No customer in this selection has a positive ${pp.label.toLowerCase()}, so there is no total to divide.`, 0.6);
    const target = (total * plan.pareto!.percent) / 100;
    let acc = 0;
    let n = 0;
    while (n < vals.length && acc < target - 1e-9) acc += vals[n++];
    applied.add("pareto");
    const money = pp.binding === "clv" || pp.binding === "revenue";
    const f = (v: number) => (money ? eur(v, 0) : num(v));
    const customerShare = n / rows.length;
    // concentration curve at every whole percent of customers, ranked high to low; customers
    // without a positive value add nothing, so the curve flattens once they are reached
    const cum = [0];
    for (const v of vals) cum.push(cum[cum.length - 1] + v);
    const curve = Array.from({ length: 101 }, (_, p) => {
      const k = Math.min(vals.length, Math.round((p / 100) * rows.length));
      return { x: p / 100, y: round(cum[k] / total) };
    });
    trace.push({ step: "Pareto", detail: `Sorted ${num(vals.length)} customers with a positive ${pp.label} from high to low and added them up until ${plan.pareto!.percent}% of ${f(total)} was reached: ${num(n)} customers` });
    return {
      ...base,
      status: "answered",
      text: `${num(n)} customers (${pct(customerShare)} of ${num(rows.length)}${scopeText()}) make up ${plan.pareto!.percent}% of ${pp.label.toLowerCase()}: ${f(acc)} of ${f(total)}.`,
      value: n,
      unit: "count",
      pareto: { customers: n, ofCustomers: rows.length, customerShare: round(customerShare), value: round(acc), total: round(total), percent: plan.pareto!.percent, curve },
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }

  // aggregate
  if (metric?.calc.kind === "ratio") {
    // a ratio over nothing is undefined, not 0 (a return rate with no orders)
    const d = rows.reduce((s, r) => s + (typeof r[metricProps[1].binding] === "number" ? (r[metricProps[1].binding] as number) : 0), 0);
    if (!d) return abstain(`${metric.label} is undefined here: there is no ${metricProps[1].label.toLowerCase()} to divide by${scopeText()}.`, 0.6);
  }
  const value = round(computeMetric(rows));
  trace.push({ step: "Aggregate", detail: `${metric!.label} = ${fmtNumber(value, unit)}` });
  const audience = plan.purpose === "activation" ? " This audience is ready to export." : "";
  if (plan.compare === "share_of_total") {
    // the same metric over every customer, with no filters, segments or operators
    const total = round(computeMetric(ctx.rows));
    const share = total ? round(value / total) : 0;
    applied.add("compare");
    trace.push({ step: "Compare with total", detail: `${fmtNumber(value, unit)} of ${fmtNumber(total, unit)} for all customers = ${pct(share)}` });
    return {
      ...base,
      status: "answered",
      text: `${metric!.label}${scopeText()}: ${fmtNumber(value, unit)}, which is ${pct(share)} of ${fmtNumber(total, unit)} for all customers.`,
      value,
      unit,
      shareOfTotal: { value, total, share },
      citations: [...cites.values()],
      confidence: 0.9,
    };
  }
  return {
    ...base,
    status: "answered",
    text: `${metric!.label}${scopeText()}: ${fmtNumber(value, unit)}.${audience}`,
    value,
    unit,
    citations: [...cites.values()],
    confidence: 0.9,
  };

  /** Order-grain plans: aggregate, group or top group over the role's order facts, as compiled SQL. */
  async function runOrderPlan(): Promise<AgentAnswer> {
    const r4 = (v: number) => Math.round(v * 10000) / 10000;
    const db = ctx.db;
    if (!db) return abstain(`"${metric!.label}" is computed over orders, and the order data is not connected here.`, 0.3);
    const seenKeys = new Set<string>();
    const conds = conditions.filter(({ c }) => {
      const k = `${c.property}|${c.op}|${c.value}`;
      if (seenKeys.has(k)) return false;
      seenKeys.add(k);
      return true;
    });
    const groupBy = groupProp ? [groupProp] : [];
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
        const all = await run1({ conditions: [], groupBy: [], period: false });
        const total = r4(Number(all[0]?.value ?? 0));
        const share = total ? r4(value / total) : 0;
        applied.add("compare");
        return {
          ...base,
          status: "answered",
          text: `${metric!.label}${windowText}${scope}: ${fmtNumber(value, unitO)}, which is ${pct(share)} of ${fmtNumber(total, unitO)} for all orders${cancelled}.`,
          value,
          unit: unitO,
          shareOfTotal: { value, total, share },
          citations: [...cites.values()],
          confidence: 0.9,
        };
      }
      return { ...base, status: "answered", text: `${metric!.label}${windowText}${scope}: ${fmtNumber(value, unitO)}${cancelled}.`, value, unit: unitO, citations: [...cites.values()], confidence: 0.9 };
    }

    // group and top group: one row per value of the grouping, with the customers behind it
    applied.add("groupBy");
    let out = res.map((r) => ({ key: String(r.g0), value: r4(Number(r.value ?? 0)), n: Number(r.n) }));
    const k = policy("min_group_size");
    let hiddenGroups = 0;
    if (k) {
      const min = Number(k.params?.k ?? 5);
      hiddenGroups = out.filter((g) => g.n < min).length;
      if (hiddenGroups) {
        policies.push(k.id);
        cite("policy", k.id, k.label);
        trace.push({ step: "Apply policy", detail: `${k.label}: ${hiddenGroups} group(s) with fewer than ${min} customers hidden.` });
      }
      out = out.filter((g) => g.n >= min);
    }
    out.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
    const gp = groupProp!;
    const label = (key: string) => valueLabel(gp, key);
    const withN = (g: { key: string; value: number; n: number }) => ({ key: g.key, value: g.value, n: g.n, ...(label(g.key) !== g.key ? { label: label(g.key) } : {}) });
    const hiddenField = hiddenGroups ? { hiddenGroups } : {};
    const hiddenText = hiddenGroups ? ` ${hiddenGroups} group(s) with fewer than ${Number(k?.params?.k ?? 5)} customers are hidden.` : "";
    const table = { columns: [gp.label, metric!.label, "Customers"], rows: out.map((g) => [label(g.key), fmtNumber(g.value, unitO), num(g.n)] as (string | number)[]) };
    trace.push({ step: "Aggregate", detail: `${metric!.label} by ${gp.label}: ${out.length} groups` });
    // "Online" groups web and app orders: it is not a store, so it never wins a store ranking
    const online = gp.binding === "order.storeName" && out.some((g) => g.key === ONLINE) ? ` Web and app orders have no store and are shown as "${ONLINE}".` : "";
    if (plan.intent === "top_group") {
      const contenders = out.filter((g) => !(gp.binding === "order.storeName" && g.key === ONLINE) && g.key !== "Unknown");
      const top = contenders[0];
      if (!top) return abstain("No groups to compare.", 0.5);
      return {
        ...base,
        status: "answered",
        text: `${label(top.key)} leads on ${metric!.label.toLowerCase()}${windowText} with ${fmtNumber(top.value, unitO)}${scope}${cancelled}.${online}${hiddenText}`,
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
      const hi = ranked[0];
      const lo = ranked[ranked.length - 1];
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
    return {
      ...base,
      status: "answered",
      text: `${metric!.label}${windowText} by ${gp.label.toLowerCase()}${scope}: ${out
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
