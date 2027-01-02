/**
 * Whole-plan validation: the contract between a question plan and the ontology.
 *
 * Checking that every id exists is not enough. A plan can name only real concepts and
 * still ask for something the executor would not do (rank customers *and* group them,
 * group by a list, compare a text with ">"). Every engine's plan therefore passes three
 * checks before any data is read:
 *
 * 1. Shape: each intent has required and allowed slots. A filled slot the intent does not
 *    use is an error, never silently ignored.
 * 2. Types: each slot only accepts ontology elements of the right kind (a metric id in
 *    `metric`, a groupable single-valued property in `groupBy`, a numeric property in
 *    `rank`, a value from the property's allowed values in a filter).
 * 3. Coverage after execution: the executor reports which slots it applied, and any filled
 *    slot it did not apply turns the answer into a refusal (see `uncoveredSlots`).
 */
import type { OntMetric, OntProperty, Ontology } from "../ontology/types";
import { bindingGrain, PLANNED } from "../ontology/types";
import { describeWindow, periodByLabel, previousPeriod } from "./calendar";

/** The window a period change compares with, in words. */
export const previousPeriodLabel = (p: { from: string; to: string; label: string }) => {
  const prev = previousPeriod(p);
  return `${describeWindow(prev)}`;
};
import { disjoint } from "../ontology/utils";
import { groupKeys, type Plan } from "./types";

export type Slot = "metric" | "segments" | "filters" | "share" | "groupBy" | "only" | "rank" | "compare" | "pareto" | "period" | "entity" | "fields" | "base" | "node" | "country" | "decomposeBy" | "cause" | "benchmarkCountry" | "lever" | "size" | "lowest";

/** The grain a property is read on: one row per customer, or one row per order. */
export const propertyGrain = (p: OntProperty): "customer" | "order" => (p.binding === PLANNED ? "customer" : bindingGrain(p.binding));

/** The grain a metric is computed on. */
export function metricGrain(m: OntMetric, o: Ontology): "customer" | "order" {
  if (m.calc.kind === "count") return m.calc.grain ?? "customer";
  const id = m.calc.kind === "ratio" ? m.calc.numerator : m.calc.property;
  const p = o.properties.find((x) => x.id === id);
  return p ? propertyGrain(p) : "customer";
}

/** Intents an order-grain metric can be used with. */
export const ORDER_INTENTS: Plan["intent"][] = ["aggregate", "group", "top_group"];
export type Intent = Plan["intent"];

/** Which slots each intent needs and which it may use. Anything else must be empty. */
export const PLAN_CONTRACT: Record<Intent, { required: Slot[]; optional: Slot[]; meaning: string }> = {
  aggregate: { required: ["metric"], optional: ["segments", "filters", "share", "compare", "base", "period"], meaning: "one number: a metric over the matching customers (or orders, for an order metric)" },
  group: { required: ["metric", "groupBy"], optional: ["only", "segments", "filters", "share", "compare", "period"], meaning: "a metric for each value of one groupable property, or for each pair of values of two (or only for the named values, to compare them)" },
  top_group: { required: ["metric", "groupBy"], optional: ["segments", "filters", "share", "period", "lowest"], meaning: "the group with the highest metric, or with lowest the group with the lowest (one grouping)" },
  rank: { required: ["rank"], optional: ["segments", "filters", "fields"], meaning: "the top N customers by a numeric property" },
  top_per_group: { required: ["rank", "groupBy"], optional: ["segments", "filters", "fields"], meaning: "the top N customers by a numeric property within each group" },
  pareto: { required: ["pareto"], optional: ["segments", "filters"], meaning: "the fewest customers whose combined measure reaches a percent of the total (how many customers make up 80% of revenue)" },
  list: { required: [], optional: ["segments", "filters", "share", "fields"], meaning: "the customers that match the filters" },
  lookup: { required: ["entity"], optional: ["fields"], meaning: "attributes of one customer" },
  detect: { required: ["node", "period"], optional: ["country"], meaning: "a strategy node against its trailing normal range" },
  decompose: { required: ["node", "period", "decomposeBy"], optional: ["country"], meaning: "a change in a strategy node split into children, or into mix versus rate" },
  diagnose: { required: ["node", "period"], optional: ["country"], meaning: "why a strategy node moved, with an evidence grade" },
  refute: { required: ["node", "period", "cause"], optional: ["country"], meaning: "placebo, comparison-segment and data-quality checks for one calendar cause" },
  headroom: { required: ["country", "period"], optional: ["benchmarkCountry", "node"], meaning: "the revenue a country could gain on each rate driver if it reached a benchmark, other drivers fixed" },
  test_design: { required: ["lever", "country"], optional: [], meaning: "a randomised test of a lever in a country: metric, holdout share, customers per arm, duration and review date" },
  measure: { required: ["cause"], optional: [], meaning: "a campaign read against its random holdout: uplift with its interval, margin, cost and return on margin" },
  goal: { required: [], optional: [], meaning: "the goal of the strategy model: its target, its dates, and whether the forecast reaches it" },
  options: { required: ["country"], optional: [], meaning: "an options memo: every lever the role may propose in a country, sized over the next three months, each with a verdict (roll out, test first, don't do it)" },
  simulate: { required: ["lever", "size", "country", "period"], optional: [], meaning: "a range for what a lever of a given size would have done to revenue in a country, with its side effects and limits" },
};

/** "top 10%" or "top 10" in words. */
export const shareWords = (s: NonNullable<Plan["share"]>) => `${s.order === "desc" ? "top" : "bottom"} ${s.count !== undefined ? s.count : `${s.percent}%`}`;

export interface PlanProblem {
  slot: Slot | "intent";
  message: string;
}

export function filledSlots(p: Plan): Slot[] {
  const out: Slot[] = [];
  if (p.metric) out.push("metric");
  if (p.segments?.length) out.push("segments");
  if (p.filters?.length) out.push("filters");
  if (p.share) out.push("share");
  if (p.compare) out.push("compare");
  if (p.base) out.push("base");
  if (p.pareto) out.push("pareto");
  if (p.period) out.push("period");
  if (p.groupBy !== undefined && groupKeys(p).length) out.push("groupBy");
  if (p.only?.length) out.push("only");
  if (p.rank) out.push("rank");
  if (p.entity) out.push("entity");
  if (p.fields?.length) out.push("fields");
  if (p.node) out.push("node");
  if (p.country) out.push("country");
  if (p.decomposeBy) out.push("decomposeBy");
  if (p.cause) out.push("cause");
  if (p.benchmarkCountry) out.push("benchmarkCountry");
  if (p.lever) out.push("lever");
  if (p.size !== undefined) out.push("size");
  if (p.lowest) out.push("lowest");
  return out;
}

const SLOT_WORDS: Record<Slot, string> = {
  metric: "a metric",
  segments: "segments",
  filters: "filters",
  share: "a top-percentage operator",
  compare: "a comparison",
  base: "a base group for a percentage",
  pareto: "a Pareto operator",
  period: "a period",
  groupBy: "a grouping",
  only: "a list of named groups",
  rank: "a ranking",
  entity: "a single customer",
  fields: "extra fields",
  node: "a strategy node",
  country: "a country",
  decomposeBy: "a decomposition",
  cause: "a calendar cause",
  benchmarkCountry: "a second country to compare with",
  lever: "a lever from the strategy model",
  size: "a lever size",
  lowest: "the lowest instead of the highest group",
};

/**
 * Conditions no customer or order can meet at once: two values of a property that holds one, or two
 * segments that exclude each other. "Amsterdam or Rotterdam" planned this way counted 0 (ADR 0047).
 */
export function impossibleTogether(plan: Plan, o: Ontology): { slot: Slot; terms: string[]; message: string } | null {
  const base = plan.base ?? { segments: [], filters: [] };
  const fixed = [...(plan.filters ?? []), ...base.filters].filter((f) => f.op === "=" && o.properties.find((p) => p.id === f.property)?.datatype !== "list");
  for (const [i, a] of fixed.entries()) {
    const b = fixed.slice(i + 1).find((x) => x.property === a.property && String(x.value).toLowerCase() !== String(a.value).toLowerCase());
    if (b) return { slot: "filters", terms: [String(a.value), String(b.value)], message: `"${a.value}" and "${b.value}" are two values of "${o.properties.find((p) => p.id === a.property)?.label ?? a.property}", which holds one, so nothing can match both. A plan has no "or".` };
  }
  const segments = o.segments.filter((s) => [...(plan.segments ?? []), ...base.segments].includes(s.id));
  for (const [i, a] of segments.entries()) {
    const b = segments.slice(i + 1).find((x) => disjoint(a, x));
    if (b) return { slot: "segments", terms: [a.label, b.label], message: `No customer is in both "${a.label}" and "${b.label}", so nothing can match both. A plan has no "or".` };
  }
  return null;
}

const NUMERIC_OPS = new Set([">", ">=", "<", "<="]);

export function validatePlan(plan: Plan, o: Ontology): PlanProblem[] {
  const problems: PlanProblem[] = [];
  const contract = PLAN_CONTRACT[plan.intent];
  if (!contract) return [{ slot: "intent", message: `"${plan.intent}" is not a known intent.` }];
  if (plan.intent === "detect" || plan.intent === "decompose" || plan.intent === "diagnose" || plan.intent === "refute" || plan.intent === "headroom" || plan.intent === "simulate" || plan.intent === "options" || plan.intent === "test_design" || plan.intent === "measure" || plan.intent === "goal") {
    const filled = filledSlots(plan);
    for (const s of contract.required) if (!filled.includes(s)) problems.push({ slot: s, message: `A ${plan.intent} plan needs ${SLOT_WORDS[s]}.` });
    for (const s of filled) if (!contract.required.includes(s) && !contract.optional.includes(s)) problems.push({ slot: s, message: `A ${plan.intent} plan cannot use ${SLOT_WORDS[s]}.` });
    return problems;
  }

  // 1. shape
  const filled = filledSlots(plan);
  for (const s of contract.required)
    if (!filled.includes(s)) problems.push({ slot: s, message: `A ${plan.intent} plan (${contract.meaning}) needs ${SLOT_WORDS[s]}, and none was given.` });
  for (const s of filled)
    if (!contract.required.includes(s) && !contract.optional.includes(s))
      problems.push({ slot: s, message: `A ${plan.intent} plan (${contract.meaning}) cannot use ${SLOT_WORDS[s]}, so it would be ignored. Use a different intent or drop it.` });

  // 2. types: every slot only takes ontology elements of the right kind
  const prop = (id: string) => o.properties.find((p) => p.id === id);
  const label = (p: OntProperty) => `"${p.label}"`;
  if (plan.metric && !o.metrics.some((m) => m.id === plan.metric))
    problems.push({ slot: "metric", message: `"${plan.metric}" is not a metric in this ontology version.` });
  for (const s of [...(plan.segments ?? []), ...(plan.base?.segments ?? [])])
    if (!o.segments.some((x) => x.id === s)) problems.push({ slot: "segments", message: `"${s}" is not a segment in this ontology version.` });
  if (plan.base) {
    if (plan.compare !== "share_of_total") problems.push({ slot: "base", message: "A base group is what a percentage is of, so it needs the comparison share_of_total." });
    if (!plan.base.segments.length && !plan.base.filters.length) problems.push({ slot: "base", message: "The base group is empty. Leave it out for a percentage of all customers." });
    if (!(plan.segments ?? []).length && !(plan.filters ?? []).length) problems.push({ slot: "base", message: "A percentage of a group needs a condition besides the group itself, or it is always 100%." });
    if (plan.share) problems.push({ slot: "base", message: "A percentage of a group can't be combined with a top-share operator." });
  }
  for (const f of [...(plan.filters ?? []), ...(plan.base?.filters ?? [])]) {
    const p = prop(f.property);
    if (!p) {
      problems.push({ slot: "filters", message: `"${f.property}" is not a property in this ontology version.` });
      continue;
    }
    if (!p.filterable) problems.push({ slot: "filters", message: `${label(p)} cannot be used as a filter.` });
    if (p.datatype === "list" && f.op !== "contains") problems.push({ slot: "filters", message: `${label(p)} holds several values, so it can only be filtered with "contains".` });
    if (p.datatype !== "list" && f.op === "contains") problems.push({ slot: "filters", message: `${label(p)} holds one value, so "contains" does not apply.` });
    if (NUMERIC_OPS.has(f.op) && (p.datatype !== "number" || typeof f.value !== "number" || Number.isNaN(f.value)))
      problems.push({ slot: "filters", message: `"${f.op}" needs a numeric property and a number; ${label(p)} ${f.op} ${f.value} is not that.` });
    if (p.values && (p.datatype === "enum" || p.datatype === "list") && !p.values.some((v) => v.toLowerCase() === String(f.value).toLowerCase()))
      problems.push({ slot: "filters", message: `"${f.value}" is not an allowed value of ${label(p)}.` });
  }
  const clash = impossibleTogether(plan, o);
  // a filter that is refused anyway needs no second complaint
  if (clash && !problems.some((p) => p.slot === clash.slot)) problems.push({ slot: clash.slot, message: clash.message });
  const keys = groupKeys(plan);
  if (Array.isArray(plan.groupBy) && (keys.length < 1 || keys.length > 2)) problems.push({ slot: "groupBy", message: "A grouping is one property or a pair of two; a third grouping is not supported." });
  if (keys.length === 2 && keys[0] === keys[1]) problems.push({ slot: "groupBy", message: "The two groupings must be different properties." });
  if (keys.length > 1 && plan.intent !== "group") problems.push({ slot: "groupBy", message: `A ${plan.intent} plan takes one grouping; two groupings are only for a breakdown (group). "Which region and country" picks a winner over pairs, which is not supported.` });
  if (keys.length > 1 && plan.compare) problems.push({ slot: "compare", message: "A comparison works on one grouping, not on a two-way breakdown." });
  if (keys.length > 1 && plan.only?.length) problems.push({ slot: "only", message: "Named groups work on one grouping, not on a two-way breakdown." });
  for (const g of keys) {
    const p = prop(g);
    if (!p) problems.push({ slot: "groupBy", message: `"${g}" is not a property in this ontology version.` });
    else if (!p.groupable) problems.push({ slot: "groupBy", message: `${label(p)} is not marked as groupable in the ontology.` });
    else if (p.datatype === "list" || p.datatype === "number") problems.push({ slot: "groupBy", message: `${label(p)} is a ${p.datatype}, so it cannot be used to group customers.` });
  }
  if (plan.only?.length) {
    const p = keys.length === 1 ? prop(keys[0]) : undefined;
    const distinct = new Set(plan.only.map((v) => String(v).toLowerCase()));
    if (distinct.size < 2 || distinct.size !== plan.only.length) problems.push({ slot: "only", message: "A comparison of named groups needs at least two different values." });
    if (p?.values) for (const v of plan.only) if (!p.values.some((x) => x.toLowerCase() === String(v).toLowerCase())) problems.push({ slot: "only", message: `"${v}" is not an allowed value of ${label(p)}.` });
  }
  if (plan.rank) {
    const p = prop(plan.rank.property);
    if (!p) problems.push({ slot: "rank", message: `"${plan.rank.property}" is not a property in this ontology version.` });
    else if (p.datatype !== "number") problems.push({ slot: "rank", message: `${label(p)} is not numeric, so customers cannot be ranked by it.` });
    if (plan.rank.ranking) {
      const r = o.rankings.find((x) => x.id === plan.rank!.ranking);
      if (!r) problems.push({ slot: "rank", message: `"${plan.rank.ranking}" is not a ranking in this ontology version.` });
      else if (r.property !== plan.rank.property || r.order !== plan.rank.order)
        problems.push({ slot: "rank", message: `The ranking "${r.label}" is defined as ${r.property} ${r.order}, not ${plan.rank.property} ${plan.rank.order}.` });
    }
    if (!Number.isInteger(plan.rank.limit) || plan.rank.limit < 1) problems.push({ slot: "rank", message: "A ranking needs a whole-number limit of at least 1." });
  }
  if (plan.share?.ranking) {
    const r = o.rankings.find((x) => x.id === plan.share!.ranking);
    if (!r) problems.push({ slot: "share", message: `"${plan.share.ranking}" is not a ranking in this ontology version.` });
    else if (r.property !== plan.share.property) problems.push({ slot: "share", message: `The ranking "${r.label}" is by ${r.property}, not ${plan.share.property}.` });
  }
  if (plan.share) {
    const p = prop(plan.share.property);
    if (!p) problems.push({ slot: "share", message: `"${plan.share.property}" is not a property in this ontology version.` });
    else if (p.datatype !== "number") problems.push({ slot: "share", message: `${label(p)} is not numeric, so there is no top percentage of it.` });
    const { percent, count } = plan.share;
    if ((percent === undefined) === (count === undefined)) problems.push({ slot: "share", message: "A top-share operator needs either a percentage or a number of customers, not both." });
    if (percent !== undefined && !(percent > 0 && percent < 100)) problems.push({ slot: "share", message: "A top percentage must be between 0 and 100." });
    if (count !== undefined && !(Number.isInteger(count) && count >= 1 && count <= 1000)) problems.push({ slot: "share", message: "A top number of customers must be a whole number from 1 to 1000." });
    if (plan.share.perGroup && !plan.groupBy) problems.push({ slot: "share", message: "A top percentage within each group needs a grouping." });
  }
  if (plan.compare === "spread" && plan.intent !== "group") problems.push({ slot: "compare", message: "Comparing groups (spread) needs a group plan." });
  if (plan.compare === "share_of_total") {
    const m = o.metrics.find((x) => x.id === plan.metric);
    if (plan.intent !== "aggregate") problems.push({ slot: "compare", message: "A share of the total needs an aggregate plan." });
    else if (m && m.calc.kind !== "sum" && m.calc.kind !== "count") problems.push({ slot: "compare", message: `"${m.label}" is an average or a ratio, so a share of its total has no meaning.` });
  }
  if (plan.compare === "period_change") {
    const pm = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
    if (pm && metricGrain(pm, o) !== "order") problems.push({ slot: "compare", message: `A change between periods needs a metric computed over orders; "${pm.label}" is not one.` });
    if (plan.intent !== "aggregate") problems.push({ slot: "compare", message: "A change between periods needs an aggregate plan (one number per period)." });
    if (!plan.period) problems.push({ slot: "compare", message: "A change between periods needs a period to compare with the one before it." });
  }
  if (plan.compare && plan.compare !== "spread" && plan.compare !== "share_of_total" && plan.compare !== "period_change") problems.push({ slot: "compare", message: `"${plan.compare}" is not a known comparison.` });
  if (plan.pareto) {
    const p = prop(plan.pareto.property);
    if (!p) problems.push({ slot: "pareto", message: `"${plan.pareto.property}" is not a property in this ontology version.` });
    else if (p.datatype !== "number") problems.push({ slot: "pareto", message: `${label(p)} is not numeric, so it cannot add up to a share of a total.` });
    if (!(plan.pareto.percent > 0 && plan.pareto.percent <= 100)) problems.push({ slot: "pareto", message: "A Pareto share must be above 0 and at most 100 percent." });
  }
  for (const f of plan.fields ?? []) if (!prop(f)) problems.push({ slot: "fields", message: `"${f}" is not a property in this ontology version.` });

  // grain: order properties and periods need an order metric; order metrics only aggregate, group and pick a top group
  const metric = plan.metric ? o.metrics.find((m) => m.id === plan.metric) : undefined;
  const orderGrain = !!metric && metricGrain(metric, o) === "order";
  const orderProps = [...(plan.filters ?? []).map((f) => f.property), ...(plan.base?.filters ?? []).map((f) => f.property), ...keys, ...(plan.fields ?? []), ...(plan.rank ? [plan.rank.property] : []), ...(plan.share ? [plan.share.property] : []), ...(plan.pareto ? [plan.pareto.property] : [])]
    .map(prop)
    .filter((p): p is OntProperty => !!p && propertyGrain(p) === "order");
  if (orderProps.length && !orderGrain) {
    const hint = metric?.orderGrain ? ` Use ${metric.orderGrain.metric} instead of ${metric.id}.` : "";
    problems.push({ slot: orderProps.some((p) => keys.includes(p.id)) ? "groupBy" : "filters", message: `${orderProps.map(label).join(", ")} ${orderProps.length > 1 ? "are" : "is"} on the order grain, so only an order metric can use ${orderProps.length > 1 ? "them" : "it"}.${hint}` });
  }
  if (orderGrain) {
    if (!ORDER_INTENTS.includes(plan.intent)) problems.push({ slot: "intent", message: `"${metric!.label}" is computed over orders, which supports ${ORDER_INTENTS.join(", ")} plans, not ${plan.intent}.` });
    if (plan.share) problems.push({ slot: "share", message: `A top share of customers can't be combined with "${metric!.label}", which is computed over orders.` });
    if (plan.purpose === "activation") problems.push({ slot: "metric", message: "Activation builds an audience of customers, so it can't use an order metric." });
  }
  if (plan.period) {
    const { from, to, label: periodLabel } = plan.period;
    const agreed = periodByLabel(String(periodLabel ?? ""));
    if (!metric || !orderGrain) problems.push({ slot: "period", message: `A period only applies to a metric computed over orders (with an order date)${metric ? `; "${metric.label}" is not one${metric.orderGrain ? `, use ${metric.orderGrain.metric}` : ""}` : ""}.` });
    if (!agreed) problems.push({ slot: "period", message: `"${periodLabel}" is not an agreed period. Use one of: last month, this month, last quarter, this quarter, last year, this year, year to date, last 30 days, last 90 days, last 365 days, a month such as march, or two months such as march to may.` });
    else if (agreed.from !== from || agreed.to !== to) problems.push({ slot: "period", message: `"${agreed.label}" is ${describeWindow(agreed)} (${agreed.from} to ${agreed.to}), not ${from} to ${to}.` });
  }
  if (plan.entity && !/^K-\d{5}$/.test(plan.entity)) problems.push({ slot: "entity", message: `"${plan.entity}" is not a customer id (K- followed by five digits).` });
  return problems;
}

/** The base group of a percentage in words: "Champions", "customers where Country = Germany". */
export function baseWords(base: NonNullable<Plan["base"]>, o: Ontology): string {
  const segs = base.segments.map((id) => o.segments.find((s) => s.id === id)?.label ?? id);
  const filters = base.filters.map((f) => `${o.properties.find((p) => p.id === f.property)?.label ?? f.property} ${f.op} ${f.value}`);
  return [segs.join(" and ") || "customers", ...(filters.length ? [`where ${filters.join(" and ")}`] : [])].join(" ");
}

/** What a ranking does, in words, for the answer and the catalogue. */
export function rankingWords(r: Ontology["rankings"][number], o: Ontology): string {
  const label = (id: string) => o.properties.find((p) => p.id === id)?.label ?? id;
  return `${label(r.property).toLowerCase()}, ${r.order === "desc" ? "highest" : "lowest"} first${r.conditions?.length ? `, only customers where ${r.conditions.map((c) => `${label(c.property).toLowerCase()} ${c.op} ${c.value}`).join(" and ")}` : ""}`;
}

/** Filled slots of the plan that the executor did not apply. Non-empty means refuse. */
export function uncoveredSlots(plan: Plan, applied: Set<Slot>): Slot[] {
  return filledSlots(plan).filter((s) => !applied.has(s));
}

/** The plan in plain words, built only from the slots that were actually applied. */
export function explainPlan(plan: Plan, o: Ontology, applied?: Set<Slot>): string {
  const used = (s: Slot) => !applied || applied.has(s);
  const prop = (id: string) => o.properties.find((p) => p.id === id)?.label ?? id;
  const metric = plan.metric && used("metric") ? (o.metrics.find((m) => m.id === plan.metric)?.label ?? plan.metric) : null;
  const parts: string[] = [];
  const scope: string[] = [];
  if (used("segments")) for (const id of plan.segments ?? []) {
    const s = o.segments.find((x) => x.id === id);
    // a campaign says who it is for, so the reader sees the segment behind it
    scope.push(s?.campaign ? `${s.label} (${s.definition.replace(/\.$/, "").toLowerCase()})` : (s?.label ?? id));
  }
  if (used("filters")) for (const f of plan.filters ?? []) scope.push(`${prop(f.property)} ${f.op} ${f.value}`);
  const share = plan.share && used("share") ? `the ${shareWords(plan.share)}${plan.share.count !== undefined ? " customers" : ""} by ${prop(plan.share.property)}${plan.share.perGroup ? " within each group" : ""}${plan.share.ranking ? `, as the ranking "${o.rankings.find((r) => r.id === plan.share!.ranking)?.label ?? plan.share.ranking}" defines` : ""}` : null;
  const group = used("groupBy") && groupKeys(plan).length ? groupKeys(plan).map(prop).join(" and ") : null;
  const ranking = plan.rank?.ranking ? o.rankings.find((r) => r.id === plan.rank!.ranking) : undefined;
  const rank = plan.rank && used("rank") ? `${plan.rank.limit === 1 ? "the top one" : `${plan.rank.order === "desc" ? "top" : "the first"} ${plan.rank.limit}`} by ${prop(plan.rank.property)} (${plan.rank.order === "desc" ? "highest first" : "lowest first"})${ranking ? `, as the ranking "${ranking.label}" defines` : ""}` : null;
  const base = plan.base && used("base") ? baseWords(plan.base, o) : null;
  switch (plan.intent) {
    case "aggregate":
      parts.push(`${metric}${plan.compare === "share_of_total" && used("compare") ? `, as a share of ${base ? `the same metric for ${base}` : "the same metric for all customers"}` : plan.compare === "period_change" && used("compare") && plan.period ? ` ${plan.period.label} (${describeWindow(plan.period)}), compared with ${previousPeriodLabel(plan.period)}` : ""}`);
      break;
    case "group":
      parts.push(
        plan.only?.length && used("only")
          ? `${metric} for ${plan.only.join(" and ")} (${group}), side by side${plan.only.length === 2 ? " with the difference" : ""}`
          : `${metric} for each ${group}${groupKeys(plan).length > 1 ? " pair" : ""}${plan.compare && used("compare") ? ", compared with the overall value and the gap between highest and lowest" : ""}`,
      );
      break;
    case "top_group":
      parts.push(`the ${group} with the ${plan.lowest && used("lowest") ? "lowest" : "highest"} ${metric}`);
      break;
    case "rank":
      parts.push(`customers, ${rank}`);
      break;
    case "top_per_group":
      parts.push(`customers in each ${group}, ${rank}`);
      break;
    case "pareto":
      parts.push(`the fewest customers whose ${prop(plan.pareto!.property)} adds up to ${plan.pareto!.percent}% of the total`);
      break;
    case "list":
      parts.push("customers that match");
      break;
    case "lookup":
      parts.push(`customer ${plan.entity}`);
      break;
    case "detect":
      parts.push(`detect ${plan.node}${plan.country ? ` in ${plan.country}` : ""}${plan.period ? ` ${plan.period.label}` : ""}`);
      break;
    case "decompose":
      parts.push(`decompose ${plan.node} by ${plan.decomposeBy}${plan.country ? ` in ${plan.country}` : ""}${plan.period ? ` ${plan.period.label}` : ""}`);
      break;
    case "diagnose":
      parts.push(`why ${plan.node} moved${plan.country ? ` in ${plan.country}` : ""}${plan.period ? ` ${plan.period.label}` : ""}`);
      break;
    case "test_design":
      parts.push(`test design for ${plan.lever} in ${plan.country}`);
      break;
    case "measure":
      parts.push(`measure ${plan.cause} against its holdout`);
      break;
    case "goal":
      parts.push("the goal of the strategy model against its forecast");
      break;
    case "options":
      parts.push(`options to grow the goal in ${plan.country}`);
      break;
    case "simulate":
      parts.push(`simulate ${plan.lever} at ${plan.size} in ${plan.country}${plan.period ? ` over ${plan.period.label}` : ""}`);
      break;
    case "headroom":
      parts.push(`headroom for ${plan.country}${plan.benchmarkCountry ? ` and ${plan.benchmarkCountry}` : ""}${plan.node ? ` on ${plan.node}` : ""}${plan.period ? ` ${plan.period.label}` : ""}`);
      break;
    case "refute":
      parts.push(`refute ${plan.cause} for ${plan.node}${plan.country ? ` in ${plan.country}` : ""}${plan.period ? ` ${plan.period.label}` : ""}`);
      break;
  }
  if (share) parts.push(`over ${share}`);
  if (scope.length) parts.push(`where ${scope.join(" and ")}`);
  if (plan.period && used("period") && !(plan.compare === "period_change" && used("compare") && plan.intent === "aggregate")) parts.push(`${plan.period.label} (${describeWindow(plan.period)})`);
  const m = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
  if (m?.calc.kind === "count" && m.calc.grain === "order" && !(plan.filters ?? []).some((f) => f.property === "order_status")) parts.push("excluding cancelled orders");
  if (used("fields") && plan.fields?.length) parts.push(`showing ${plan.fields.map(prop).join(", ")}`);
  if (plan.purpose === "activation") parts.push("for activation");
  return parts.join(", ");
}
