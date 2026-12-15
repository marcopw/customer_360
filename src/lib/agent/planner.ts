/**
 * Deterministic, ontology-grounded semantic parser.
 *
 * It knows only a small grammar of question words ("how many", "top", "by", "which"...).
 * Every domain word must be linked to an ontology element (class, property, value, metric,
 * segment, ranking, relation). Anything it cannot link is reported and the agent abstains
 * instead of guessing, so the ontology directly controls what the agent understands.
 */
import type { ElementRef, Ontology, Role } from "../ontology/types";
import { execute } from "./executor";
import type { AgentAnswer, DataRow, Plan, TraceStep } from "./types";

type LinkRef =
  | { kind: "class" | "property" | "relation" | "metric" | "segment" | "ranking"; id: string; label: string }
  | { kind: "value"; property: string; value: string; label: string };

interface Link {
  start: number;
  end: number; // exclusive
  text: string;
  ref: LinkRef;
}

const PRIORITY: Record<LinkRef["kind"], number> = { metric: 0, segment: 1, ranking: 2, value: 3, property: 4, relation: 5, class: 6 };

/** Grammar words: question scaffolding that carries no domain meaning. */
const STRUCTURAL = new Set(
  (
    "how many much what whats which who whom whose is are was were be been being the a an of in on at to for from with by per each across our we us you " +
    "do does did have has had there their them they me my i show list give tell about all top best highest most lowest least largest biggest smallest " +
    "number count total average avg mean more than over above under below less fewer greater and or that this these those any some it its " +
    "live lives living based located can could please into build create make find get audience target send export activate " +
    "overall currently now today right sum leads lead largest compare breakdown split rank ranked"
  ).split(" "),
);

const RANK_WORDS = new Set(["top", "best", "highest", "most", "largest", "biggest", "lowest", "least", "smallest"]);
const ASC_WORDS = new Set(["lowest", "least", "smallest"]);
const ACTIVATION_WORDS = new Set(["audience", "target", "send", "export", "activate", "build"]);
const LIST_WORDS = new Set(["list", "show", "who", "give"]);
const GROUP_WORDS = new Set(["by", "per", "each", "across"]);
const COMPARATORS: [string[], ">" | ">=" | "<" | "<="][] = [
  [["more", "than"], ">"],
  [["greater", "than"], ">"],
  [["over"], ">"],
  [["above"], ">"],
  [["at", "least"], ">="],
  [["fewer", "than"], "<"],
  [["less", "than"], "<"],
  [["under"], "<"],
  [["below"], "<"],
];

export function tokenize(q: string): string[] {
  return q
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[€£]\s?/g, " € ")
    .replace(/(\d)\s?(euros?|eur)\b/g, "$1 €")
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/[?!.,;:()"]/g, " ")
    .replace(/'s\b/g, "")
    .replace(/'/g, "")
    .split(/\s+/)
    .filter(Boolean);
}

const stem = (t: string) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);
const keyOf = (tokens: string[]) => tokens.map(stem).join(" ");

export function buildLexicon(o: Ontology): Map<string, LinkRef[]> {
  const lex = new Map<string, LinkRef[]>();
  const add = (phrase: string, ref: LinkRef) => {
    const k = keyOf(tokenize(phrase));
    if (!k) return;
    const list = lex.get(k) ?? [];
    if (!list.some((r) => JSON.stringify(r) === JSON.stringify(ref))) list.push(ref);
    lex.set(k, list);
  };
  for (const c of o.classes) [c.label, ...c.synonyms].forEach((s) => add(s, { kind: "class", id: c.id, label: c.label }));
  for (const p of o.properties) {
    [p.label, ...p.synonyms].forEach((s) => add(s, { kind: "property", id: p.id, label: p.label }));
    for (const v of p.values ?? []) {
      add(v, { kind: "value", property: p.id, value: v, label: `${p.label} = ${v}` });
      for (const syn of p.valueSynonyms?.[v] ?? []) add(syn, { kind: "value", property: p.id, value: v, label: `${p.label} = ${v}` });
    }
  }
  for (const r of o.relations) [r.label, ...r.synonyms].forEach((s) => add(s, { kind: "relation", id: r.id, label: `${r.from} ${r.label} ${r.to}` }));
  for (const m of o.metrics) [m.label, ...m.synonyms].forEach((s) => add(s, { kind: "metric", id: m.id, label: m.label }));
  for (const s of o.segments) [s.label, ...s.synonyms].forEach((x) => add(x, { kind: "segment", id: s.id, label: s.label }));
  for (const r of o.rankings) [r.label, ...r.synonyms].forEach((x) => add(x, { kind: "ranking", id: r.id, label: r.label }));
  return lex;
}

export function linkTokens(tokens: string[], lex: Map<string, LinkRef[]>): { links: Link[]; covered: boolean[] } {
  const links: Link[] = [];
  const covered = tokens.map(() => false);
  let i = 0;
  while (i < tokens.length) {
    let matched = false;
    for (let len = Math.min(7, tokens.length - i); len >= 1; len--) {
      const refs = lex.get(keyOf(tokens.slice(i, i + len)));
      if (!refs) continue;
      // a single structural word is never linked on its own (e.g. "most", "top")
      if (len === 1 && STRUCTURAL.has(tokens[i]) && !refs.some((r) => r.kind === "value")) continue;
      const ref = [...refs].sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind])[0];
      links.push({ start: i, end: i + len, text: tokens.slice(i, i + len).join(" "), ref });
      for (let k = i; k < i + len; k++) covered[k] = true;
      i += len;
      matched = true;
      break;
    }
    if (!matched) i++;
  }
  return { links, covered };
}

export interface PlannerResult {
  plan: Plan | null;
  links: Link[];
  unknown: string[];
  trace: TraceStep[];
  reason?: string;
}

export function planQuestion(question: string, o: Ontology): PlannerResult {
  const tokens = tokenize(question);
  const lex = buildLexicon(o);
  const { links, covered } = linkTokens(tokens, lex);
  const trace: TraceStep[] = [];
  trace.push({
    step: "Link terms",
    detail: links.length ? links.map((l) => `"${l.text}" → ${l.ref.kind} ${l.ref.label}`).join("; ") : "No ontology terms recognised",
  });

  // numbers, ids and comparators
  const isNum = (t: string) => /^\d+(\.\d+)?k?$/.test(t);
  const num = (t: string) => (t.endsWith("k") ? Number(t.slice(0, -1)) * 1000 : Number(t));
  let entity: string | undefined;
  tokens.forEach((t, i) => {
    if (/^k-\d{5}$/.test(t)) {
      entity = t.toUpperCase();
      covered[i] = true;
    }
    if (isNum(t) || t === "€") covered[i] = true;
  });

  const unknown = tokens.filter((t, i) => !covered[i] && !STRUCTURAL.has(t));
  if (unknown.length) {
    const reason = `I can't ground ${unknown.map((u) => `"${u}"`).join(", ")} in the ontology, so I won't guess. Add ${unknown.length > 1 ? "these terms" : "this term"} as a synonym in the Ontology Studio if ${unknown.length > 1 ? "they mean" : "it means"} something we track.`;
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links, unknown, trace, reason };
  }
  trace.push({ step: "Check coverage", detail: "Every domain word is grounded in the ontology" });

  const has = (w: string) => tokens.includes(w);
  const linkAt = (i: number) => links.find((l) => l.start <= i && i < l.end);
  const plan: Plan = { intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis" };
  if (tokens.some((t) => ACTIVATION_WORDS.has(t))) plan.purpose = "activation";

  // comparators: "more than 5 orders", "lifetime value over €2000"
  const consumed = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    for (const [words, op] of COMPARATORS) {
      if (words.some((w, k) => tokens[i + k] !== w)) continue;
      let j = i + words.length;
      if (tokens[j] === "€") j++;
      if (!isNum(tokens[j] ?? "")) continue;
      const value = num(tokens[j]);
      const after = linkAt(j + 1);
      const before = linkAt(i - 1);
      const target = after?.ref.kind === "property" ? after : before?.ref.kind === "property" ? before : null;
      if (target && target.ref.kind === "property") {
        plan.filters.push({ property: target.ref.id, op, value });
        consumed.add(target.start);
      }
    }
  }

  // group by: "by region", "in each segment", "which city"
  let groupBy: string | undefined;
  for (const l of links) {
    const ref = l.ref;
    if (ref.kind !== "property") continue;
    const prev = tokens[l.start - 1];
    const prop = o.properties.find((p) => p.id === ref.id);
    if (!prop?.groupable) continue;
    if (prev && (GROUP_WORDS.has(prev) || (prev === "which" && l.start === 1))) {
      groupBy = prop.id;
      consumed.add(l.start);
    }
  }

  for (const l of links) {
    if (consumed.has(l.start)) continue;
    const r = l.ref;
    if (r.kind === "segment") {
      if (!plan.segments.includes(r.id)) plan.segments.push(r.id);
    }
    else if (r.kind === "metric") plan.metric = plan.metric ?? r.id;
    else if (r.kind === "value") {
      const prop = o.properties.find((p) => p.id === r.property)!;
      plan.filters.push({ property: r.property, op: prop.datatype === "list" ? "contains" : "=", value: r.value });
    } else if (r.kind === "ranking") {
      const rk = o.rankings.find((x) => x.id === r.id)!;
      plan.rank = { property: rk.property, order: rk.order, limit: rk.defaultLimit, ranking: rk.id };
    } else if (r.kind === "property") {
      const prop = o.properties.find((p) => p.id === r.id)!;
      // a property mentioned only as context for a value filter ("bought tents") is not a requested field
      const hasValueLink = links.some((x) => x.ref.kind === "value" && x.ref.property === prop.id);
      if (!hasValueLink && prop.id !== "customer_id") plan.fields.push(prop.id);
    }
  }

  const n = tokens.find((t, i) => isNum(t) && (RANK_WORDS.has(tokens[i - 1]) || tokens[i - 1] === "which"));
  const rankWord = tokens.find((t) => RANK_WORDS.has(t));
  if (plan.rank && n) plan.rank.limit = num(n);

  if (entity) {
    plan.intent = "lookup";
    plan.entity = entity;
    if (plan.metric) {
      // "lifetime value of K-00001" may have linked a metric synonym; use the matching property instead
      const m = o.metrics.find((x) => x.id === plan.metric)!;
      if (m.calc.kind === "sum" || m.calc.kind === "avg") plan.fields.push(m.calc.property);
      plan.metric = undefined;
    }
  } else if (groupBy) {
    plan.groupBy = groupBy;
    plan.intent = rankWord && tokens[0] === "which" ? "top_group" : "group";
  } else if (plan.rank || (rankWord && !has("how"))) {
    if (!plan.rank) {
      const numericField = plan.fields.map((f) => o.properties.find((p) => p.id === f)!).find((p) => p.datatype === "number");
      if (!numericField) {
        const reason = `"${rankWord}" needs a measure to rank by, and none is defined for this question in the ontology.`;
        trace.push({ step: "Plan", detail: reason });
        return { plan: null, links, unknown: [rankWord!], trace, reason };
      }
      plan.fields = plan.fields.filter((f) => f !== numericField.id);
      plan.rank = { property: numericField.id, order: ASC_WORDS.has(rankWord!) ? "asc" : "desc", limit: n ? num(n) : 10 };
    }
    plan.intent = "rank";
  } else if (plan.fields.some((f) => o.properties.find((p) => p.id === f)?.pii !== "none") || (tokens.some((t) => LIST_WORDS.has(t)) && !has("how"))) {
    plan.intent = "list";
  } else {
    plan.intent = "aggregate";
    // numeric property asked about in aggregate ("what is the churn risk") becomes its average if no metric
    plan.fields = [];
  }

  trace.push({ step: "Plan", detail: describePlan(plan, o) });
  return { plan, links, unknown: [], trace };
}

export function describePlan(p: Plan, o: Ontology): string {
  const name = (kind: "metric" | "segment" | "property", id?: string) =>
    !id ? "" : kind === "metric" ? (o.metrics.find((m) => m.id === id)?.label ?? id) : kind === "segment" ? (o.segments.find((s) => s.id === id)?.label ?? id) : (o.properties.find((x) => x.id === id)?.label ?? id);
  const parts = [`intent=${p.intent}`];
  if (p.metric) parts.push(`metric=${name("metric", p.metric)}`);
  if (p.segments.length) parts.push(`segments=${p.segments.map((s) => name("segment", s)).join("+")}`);
  if (p.filters.length) parts.push(`filters=${p.filters.map((f) => `${name("property", f.property)} ${f.op} ${f.value}`).join(", ")}`);
  if (p.groupBy) parts.push(`groupBy=${name("property", p.groupBy)}`);
  if (p.rank) parts.push(`rank=${name("property", p.rank.property)} ${p.rank.order} limit ${p.rank.limit}`);
  if (p.entity) parts.push(`entity=${p.entity}`);
  if (p.fields.length) parts.push(`fields=${p.fields.map((f) => name("property", f)).join(", ")}`);
  if (p.purpose === "activation") parts.push("purpose=activation");
  return parts.join(" · ");
}

export function answerDeterministic(question: string, o: Ontology, rows: DataRow[], role: Role): AgentAnswer {
  const t0 = Date.now();
  const res = planQuestion(question, o);
  const citations: ElementRef[] = res.links
    .filter((l) => l.ref.kind !== "value")
    .map((l) => ({ kind: l.ref.kind as ElementRef["kind"], id: (l.ref as { id: string }).id, label: l.ref.label }));
  if (!res.plan) {
    return {
      status: "abstained",
      text: res.reason ?? "I couldn't understand that question.",
      policies: [],
      citations,
      trace: res.trace,
      unknownTerms: res.unknown,
      confidence: 0.1,
      engine: "deterministic",
      role,
      latencyMs: Date.now() - t0,
    };
  }
  const ans = execute(res.plan, { ontology: o, rows, role, engine: "deterministic", trace: res.trace, citations });
  return { ...ans, latencyMs: Date.now() - t0 };
}
