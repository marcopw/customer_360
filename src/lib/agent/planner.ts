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
import { type Link, type LinkRef, unrepresentedLinks } from "./coverage";

const PRIORITY: Record<LinkRef["kind"], number> = { metric: 0, segment: 1, ranking: 2, value: 3, property: 4, relation: 5, class: 6 };

/** Grammar words: question scaffolding that carries no domain meaning. */
const STRUCTURAL = new Set(
  (
    "how many much what whats which who whom whose is are was were be been being the a an of in on at to for from with by per each across our we us you " +
    "do does did have has had there their them they me my i show list give tell about all top best highest most lowest least largest biggest smallest " +
    "number count total average avg mean more than over above under below less fewer greater and or that this these those any some it its " +
    "live lives living based located can could please into build create make find get audience target send export activate " +
    "overall currently now today right sum leads lead largest compare breakdown split rank ranked one ones between bottom determine determines account accounts drive drives represent represents generate generates contribute contributes responsible up share hold holds proportion percentage compared"
  ).split(" "),
);

const RANK_WORDS = new Set(["top", "best", "highest", "most", "largest", "biggest", "lowest", "least", "smallest", "bottom"]);
const ASC_WORDS = new Set(["lowest", "least", "smallest", "bottom"]);
const ACTIVATION_WORDS = new Set(["audience", "target", "send", "export", "activate", "build"]);
const LIST_WORDS = new Set(["list", "show", "who", "give"]);
const GROUP_WORDS = new Set(["by", "per", "each", "across", "between"]);
const QUESTION_GROUP_WORDS = new Set(["which", "what"]);
const COMPARE_WORDS = new Set(["difference", "differences", "differ", "gap", "spread", "versus", "vs"]);
const PERCENT_RE = /^(\d+(?:\.\d+)?)%$/;
const QUALITY_WORDS = new Set(["best", "top"]);
const AVG_WORDS = new Set(["average", "avg", "mean"]);
const TOTAL_WORDS = new Set(["total", "sum"]);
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
    if (PERCENT_RE.test(t) || ((t === "percent" || t === "pct") && isNum(tokens[i - 1] ?? ""))) covered[i] = true;
    if (COMPARE_WORDS.has(t)) covered[i] = true;
  });
  // operator phrases: "top 10%", "bottom 5 percent"
  let sharePhrase: { percent: number; order: "asc" | "desc"; at: number } | undefined;
  tokens.forEach((t, i) => {
    const pm = t.match(PERCENT_RE);
    const percent = pm ? Number(pm[1]) : (tokens[i + 1] === "percent" || tokens[i + 1] === "pct") && isNum(t) ? num(t) : null;
    if (percent === null || sharePhrase) return;
    const before = tokens[i - 1];
    if (before && RANK_WORDS.has(before)) sharePhrase = { percent, order: ASC_WORDS.has(before) ? "asc" : "desc", at: i };
  });
  let consumedPareto: number | undefined;
  // "average lifetime value of the top 10 customers": a count of customers, when the question aggregates them
  let countPhrase: { count: number; order: "asc" | "desc"; at: number } | undefined;
  const aggregating = tokens.some((t) => AVG_WORDS.has(t) || TOTAL_WORDS.has(t)) || links.some((l) => l.ref.kind === "metric") || (tokens.includes("how") && tokens.includes("many"));
  if (!sharePhrase && aggregating)
    tokens.forEach((t, i) => {
      if (countPhrase || !/^\d+$/.test(t) || !RANK_WORDS.has(tokens[i - 1] ?? "")) return;
      const next = links.find((l) => l.start === i + 1);
      if (next?.ref.kind === "class" && next.ref.id === "customer") countPhrase = { count: Number(t), order: ASC_WORDS.has(tokens[i - 1]) ? "asc" : "desc", at: i };
    });
  // Pareto: "how many customers make up 80% of revenue" (a percent of a measure, not of customers)
  let paretoPhrase: { percent: number; property: string; at: number } | undefined;
  if (!sharePhrase)
    tokens.forEach((t, i) => {
      if (paretoPhrase) return;
      const pm = t.match(PERCENT_RE);
      const percent = pm ? Number(pm[1]) : (tokens[i + 1] === "percent" || tokens[i + 1] === "pct") && isNum(t) ? num(t) : null;
      if (percent === null) return;
      let j = i + (pm ? 1 : 2);
      if (tokens[j] !== "of") return;
      j++;
      if (tokens[j] === "the" || tokens[j] === "our" || tokens[j] === "all") j++;
      const l = links.find((x) => x.start === j);
      if (!l) return;
      let property: string | undefined;
      if (l.ref.kind === "property" && o.properties.find((p) => p.id === (l.ref as { id: string }).id)?.datatype === "number") property = l.ref.id;
      if (l.ref.kind === "metric") {
        const m = o.metrics.find((x) => x.id === (l.ref as { id: string }).id);
        if (m?.calc.kind === "sum") property = m.calc.property;
      }
      if (property) {
        paretoPhrase = { percent, property, at: i };
        consumedPareto = l.start;
      }
    });
  const wantsShareOfTotal =
    tokens.includes("proportion") || tokens.includes("percentage") || (tokens.includes("share") && tokens.includes("total")) || ((tokens.includes("vs") || tokens.includes("versus") || tokens.includes("compared")) && tokens.includes("total"));
  const wantsCompare = tokens.some((t) => COMPARE_WORDS.has(t)) || tokens.includes("compare");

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
      // the measure compared: a numeric property, or the property a total metric sums ("more than 5 orders")
      const measureOf = (l: Link | undefined): string | undefined => {
        if (l?.ref.kind === "property") return l.ref.id;
        if (l?.ref.kind === "metric") {
          const m = o.metrics.find((x) => x.id === (l.ref as { id: string }).id);
          return m?.calc.kind === "sum" ? m.calc.property : undefined;
        }
        return undefined;
      };
      const after = linkAt(j + 1);
      const before = linkAt(i - 1);
      const target = measureOf(after) ? after : measureOf(before) ? before : undefined;
      if (target) {
        plan.filters.push({ property: measureOf(target)!, op, value });
        consumed.add(target.start);
      }
    }
  }

  // group by: "by region", "in each segment", "which city"
  let groupBy: string | undefined;
  for (const l of entity ? [] : links) {
    const ref = l.ref;
    if (ref.kind !== "property") continue;
    const prev = tokens[l.start - 1];
    const prop = o.properties.find((p) => p.id === ref.id);
    if (!prop?.groupable) continue;
    if (prev && (GROUP_WORDS.has(prev) || QUESTION_GROUP_WORDS.has(prev))) {
      groupBy = prop.id;
      consumed.add(l.start);
    }
  }

  // "top 10% ... by lifetime value": the property after "by" is the operator's measure
  let shareMeasure: string | undefined;
  if (sharePhrase || countPhrase) {
    const at = (sharePhrase ?? countPhrase)!.at;
    const byLink = links.find((l) => l.start > at && tokens[l.start - 1] === "by" && l.ref.kind === "property" && o.properties.find((p) => p.id === (l.ref as { id: string }).id)?.datatype === "number");
    if (byLink) {
      shareMeasure = (byLink.ref as { id: string }).id;
      consumed.add(byLink.start);
    }
  }

  if (consumedPareto !== undefined) consumed.add(consumedPareto);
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

  const n = countPhrase ? undefined : tokens.find((t, i) => isNum(t) && (RANK_WORDS.has(tokens[i - 1]) || tokens[i - 1] === "which"));
  // a rank word that opens a percentage ("top 10%") belongs to that operator
  const opAt = sharePhrase?.at ?? countPhrase?.at;
  const rankWord = tokens.find((t, i) => RANK_WORDS.has(t) && !(opAt !== undefined && i === opAt - 1));
  if (plan.rank && n) plan.rank.limit = num(n);
  const propOf = (id: string) => o.properties.find((p) => p.id === id)!;
  const wantsAvg = tokens.some((t) => AVG_WORDS.has(t));
  const wantsTotal = tokens.some((t) => TOTAL_WORDS.has(t));
  const abstainWith = (reason: string, terms: string[] = []): PlannerResult => {
    trace.push({ step: "Plan", detail: reason });
    return { plan: null, links, unknown: terms, trace, reason };
  };

  /**
   * Aggregations always name their metric. A numeric property asked about ("which country
   * spends the most", "average churn risk") becomes the ontology metric that sums or
   * averages it; if the ontology defines no such metric, the agent abstains.
   */
  const resolveMetric = (): string | { reason: string; terms?: string[] } => {
    if (plan.metric) return plan.metric;
    // "how many orders" names a measure: it is the total of that measure, never a customer count.
    // ("how many customers ... by lifetime value" does not get here: the operator consumed the property.)
    const countQuestion = has("how") && has("many");
    const numeric = plan.fields.map(propOf).find((p) => p.datatype === "number");
    if (numeric) {
      const kind = wantsAvg ? "avg" : "sum";
      const m = o.metrics.find((x) => x.calc.kind === kind && x.calc.property === numeric.id);
      if (!m)
        return {
          reason: `The ontology has no metric for the ${kind === "avg" ? "average" : "total"} of "${numeric.label}", so I won't compute one${countQuestion ? " or count customers instead" : ""}. Define it as a metric in the Ontology Studio if the business agrees on it.`,
          terms: [numeric.label.toLowerCase()],
        };
      plan.fields = plan.fields.filter((f) => f !== numeric.id);
      return m.id;
    }
    const count = o.metrics.find((x) => x.calc.kind === "count");
    return count ? count.id : { reason: "No metric is defined for counting customers in this ontology version." };
  };
  const setMetric = (): PlannerResult | null => {
    const m = resolveMetric();
    if (typeof m !== "string") return abstainWith(m.reason, m.terms);
    plan.metric = m;
    // properties mentioned only as context ("customers by city") are not extra output
    plan.fields = [];
    return null;
  };

  if (paretoPhrase && !entity) {
    plan.intent = "pareto";
    plan.pareto = { property: paretoPhrase.property, percent: paretoPhrase.percent };
    plan.fields = [];
    plan.metric = undefined;
    return finish();
  }
  if (entity) {
    plan.intent = "lookup";
    plan.entity = entity;
    if (plan.metric) {
      // "lifetime value of K-00001" may have linked a metric synonym; use the matching property instead
      const m = o.metrics.find((x) => x.id === plan.metric)!;
      if (m.calc.kind === "sum" || m.calc.kind === "avg") plan.fields.push(m.calc.property);
      plan.metric = undefined;
    }
  } else if (groupBy && plan.rank) {
    // "best customers in each region": rank within every group
    plan.groupBy = groupBy;
    plan.intent = "top_per_group";
    if (!n) plan.rank.limit = 3;
    if (plan.metric) return abstainWith(`"${o.metrics.find((x) => x.id === plan.metric)?.label}" is a metric, but this question ranks individual customers within groups. Ask for one or the other.`);
  } else if (groupBy) {
    plan.groupBy = groupBy;
    plan.intent = rankWord && QUESTION_GROUP_WORDS.has(tokens[0]) ? "top_group" : "group";
    const measured = !!plan.metric || plan.fields.some((f) => propOf(f).datatype === "number");
    // "most customers" is a count, but "best" is a judgement: it needs a measure the ontology defines
    if (!measured && rankWord && QUALITY_WORDS.has(rankWord))
      return abstainWith(`"${rankWord}" needs a measure, and this question names none. The ontology defines "best customers" as highest lifetime value: try "best customers in each ${o.properties.find((p) => p.id === groupBy)!.label.toLowerCase()}".`, [rankWord]);
    const stop = setMetric();
    if (stop) return stop;
  } else if (plan.rank || (rankWord && !has("how") && !wantsAvg && !wantsTotal)) {
    if (!plan.rank) {
      const numericField = plan.fields.map(propOf).find((p) => p.datatype === "number");
      if (!numericField) return abstainWith(`"${rankWord}" needs a measure to rank by, and none is defined for this question in the ontology.`, [rankWord!]);
      plan.fields = plan.fields.filter((f) => f !== numericField.id);
      plan.rank = { property: numericField.id, order: ASC_WORDS.has(rankWord!) ? "asc" : "desc", limit: n ? num(n) : 10 };
    }
    plan.intent = "rank";
  } else if (!plan.metric && (wantsAvg || wantsTotal) && plan.fields.some((f) => propOf(f).datatype === "number")) {
    plan.intent = "aggregate";
    const stop = setMetric();
    if (stop) return stop;
  } else if (!plan.metric && (plan.fields.some((f) => propOf(f).pii !== "none") || (tokens.some((t) => LIST_WORDS.has(t)) && !has("how")))) {
    plan.intent = "list";
  } else {
    plan.intent = "aggregate";
    const stop = setMetric();
    if (stop) return stop;
  }

  // operators: they only attach to an intent whose contract allows them (checked again by the executor)
  const op = sharePhrase ?? countPhrase;
  if (op) {
    const opWord = sharePhrase ? `${sharePhrase.percent}%` : `${countPhrase!.count}`;
    if (!["aggregate", "group", "top_group", "list"].includes(plan.intent))
      return abstainWith(`A top share of customers can't be combined with this kind of question (${plan.intent}).`, [opWord]);
    // the measure: a named ranking, else the property the metric is computed from
    const rankingLink = links.find((l) => l.ref.kind === "ranking");
    const m = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
    const measure = shareMeasure ?? (rankingLink ? o.rankings.find((r) => r.id === (rankingLink.ref as { id: string }).id)!.property : m && (m.calc.kind === "avg" || m.calc.kind === "sum") ? m.calc.property : plan.fields.find((f) => propOf(f).datatype === "number"));
    if (!measure) return abstainWith(`"${tokens[op.at - 1] ?? "top"} ${opWord}" needs a measure to rank customers by, and this question names none.`, [opWord]);
    plan.share = sharePhrase
      ? { property: measure, order: sharePhrase.order, percent: sharePhrase.percent, perGroup: !!plan.groupBy }
      : { property: measure, order: countPhrase!.order, count: countPhrase!.count, perGroup: !!plan.groupBy };
    if (plan.rank && plan.intent !== "top_per_group") plan.rank = undefined;
  }
  if (wantsShareOfTotal && plan.intent === "aggregate") {
    const m = o.metrics.find((x) => x.id === plan.metric);
    if (m && m.calc.kind !== "sum" && m.calc.kind !== "count") return abstainWith(`"${m.label}" is an average or a ratio, so a share of its total has no meaning.`, ["share"]);
    plan.compare = "share_of_total";
  } else if (wantsCompare) {
    if (plan.intent !== "group" && plan.intent !== "top_group") return abstainWith("A comparison needs groups to compare, such as \"in each region\".", ["difference"]);
    plan.intent = "group";
    plan.compare = "spread";
  }

  return finish();

  /** Final checks shared by every plan: a singular question ranks one customer, and every grounded term is used. */
  function finish(): PlannerResult {
    // "who is our most valuable customer": a singular head and no number means one row
    const heads = links.filter((l) => (l.ref.kind === "class" && l.ref.id === "customer") || l.ref.kind === "ranking");
    const singular = heads.length > 0 && heads.every((l) => isSingular(tokens[l.end - 1]));
    if (plan.rank && !n && singular) plan.rank.limit = 1;
    const missing = unrepresentedLinks(links, plan, o);
    if (missing.length) {
      const terms = [...new Set(missing.map((l) => l.text))];
      const list = terms.map((t) => `"${t}"`).join(", ");
      const reason = `The question asks for ${list}, but the plan I can build (${explainPlanShort(plan, o)}) has no place for ${terms.length > 1 ? "them" : "it"}. The question asks for more than this plan can hold, so I won't answer a smaller question.`;
      trace.push({ step: "Check question coverage", detail: `Not represented in the plan: ${terms.join(", ")}` });
      return abstainWith(reason, terms);
    }
    trace.push({ step: "Check question coverage", detail: "Every grounded term is represented in the plan" });
    trace.push({ step: "Plan", detail: describePlan(plan, o) });
    return { plan, links, unknown: [], trace };
  }
}

/** Plural forms of the customer head words that do not end in "s". */
const IRREGULAR_PLURALS = new Set(["people"]);
const isSingular = (t: string | undefined) => !!t && !IRREGULAR_PLURALS.has(t) && stem(t) === t;
const explainPlanShort = (p: Plan, o: Ontology) => describePlan(p, o).replace(/ · /g, ", ");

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
  const { personal: _personal, ...ans } = execute(res.plan, { ontology: o, rows, role, engine: "deterministic", trace: res.trace, citations });
  void _personal;
  return { ...ans, latencyMs: Date.now() - t0 };
}
