/**
 * Chart choice for Ask answers.
 *
 * The chart is derived from the validated, executed plan and its result, never chosen by a
 * language model and never inferred from whichever answer fields happen to be filled. Each
 * chart kind serves one kind of analysis and has a rule for when it adds something the
 * headline sentence and the table do not. No chart is the default; every "no" has a reason
 * that is written to the trace and asserted in tests.
 *
 * Rules run in order and the first that matches decides:
 *   1. not_answered      abstained, refused or with plan problems
 *   2. table_is_answer   list and lookup plans
 *   3. no_chart_kind     ranking plans (top N customers): Phase 2
 *   4. single_value      one number with no comparison
 *   5. too_few_points    fewer than 3 groups after the minimum group size policy
 *   6. no_variation      highest and lowest differ by less than 1% of the highest
 *   7. not_additive      a part-of-whole over an average or a ratio
 *   8. kind_rule_failed  the chart kind's own test (for example a share under 1%)
 *   9. two_groupings     a breakdown by two groupings (the table is the answer until a grouped chart exists)
 *  10. period_comparison a change between two periods (two numbers, not a series)
 */
import { eur, num, pct } from "../money";
import type { Ontology } from "../ontology/types";
import { ONLINE } from "../profile/order-facts";
import { type AgentAnswer, type ChartSpec, groupKeys, type Plan, type SuppressReason } from "./types";

export type ChartDecision = { chart: ChartSpec; reason?: undefined } | { chart: null; reason: SuppressReason };

export const SUPPRESS_WORDS: Record<SuppressReason, string> = {
  not_answered: "the question was not answered",
  table_is_answer: "the table is the answer",
  single_value: "a single number needs no chart",
  too_few_points: "fewer than three groups read better as a sentence",
  no_variation: "the groups differ by less than 1%, so a chart would suggest a difference that is not there",
  not_additive: "an average or a ratio has no parts that add up to a whole",
  kind_rule_failed: "the chart would add nothing here",
  no_chart_kind: "there is no chart kind for this analysis yet",
  two_groupings: "a breakdown by two groupings reads best as a table",
  period_comparison: "a change between two periods is two numbers, not a trend",
};

/** Above this many groups, bars show the top ones and say so. */
export const MAX_BARS = 20;
/** Above this many groups, a comparison shows the table only. */
export const MAX_DOTS = 40;
/** How many bars are shown once a chart is truncated. */
export const TRUNCATED_BARS = 15;

const UNKNOWN = "Unknown";

export function formatValue(v: number, unit?: string): string {
  if (unit === "eur") return eur(v, Math.abs(v) < 100 && v % 1 ? 2 : 0);
  if (unit === "pct") return pct(v);
  if (unit === "score" || unit === "number") return num(v, 2);
  return num(v);
}

const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function decideChart(plan: Plan, a: AgentAnswer, o: Ontology): ChartDecision {
  const none = (reason: SuppressReason): ChartDecision => ({ chart: null, reason });
  if (a.status !== "answered" || a.planProblems?.length) return none("not_answered");
  if (plan.intent === "list" || plan.intent === "lookup") return none("table_is_answer");
  if (plan.intent === "rank" || plan.intent === "top_per_group" || plan.intent === "detect" || plan.intent === "decompose" || plan.intent === "diagnose" || plan.intent === "refute" || plan.intent === "headroom" || plan.intent === "simulate" || plan.intent === "options" || plan.intent === "test_design" || plan.intent === "measure" || plan.intent === "goal") return none("no_chart_kind");

  const metric = plan.metric ? o.metrics.find((m) => m.id === plan.metric) : undefined;
  const additive = !metric || metric.calc.kind === "sum" || metric.calc.kind === "count";
  const title = sentence(a.executed ?? "");
  const measure = metric?.label ?? "Value";

  if (plan.intent === "pareto") {
    const p = a.pareto;
    if (!p?.curve?.length) return none("kind_rule_failed");
    const prop = o.properties.find((x) => x.id === plan.pareto!.property);
    const what = prop?.label.toLowerCase() ?? "the measure";
    return {
      chart: {
        specVersion: 1,
        kind: "concentration_curve",
        title,
        unit: "pct",
        measure: prop?.label ?? "Value",
        rows: [],
        points: p.curve,
        marker: { x: p.customerShare, y: p.total ? p.value / p.total : 0 },
        notes: [`The diagonal is what an equal spread would look like. ${num(p.ofCustomers)} customers in the selection.`],
        summary: `Concentration curve: ${pct(p.customerShare)} of customers (${num(p.customers)} of ${num(p.ofCustomers)}), ranked from highest to lowest, make up ${p.percent}% of ${what}.`,
      },
    };
  }

  if (plan.intent === "aggregate") {
    if (a.periodChange) return none("period_comparison");
    const s = a.shareOfTotal;
    if (!s) return none("single_value");
    if (!additive) return none("not_additive");
    if (!(s.share >= 0.01 && s.share <= 0.99)) return none("kind_rule_failed");
    return {
      chart: {
        specVersion: 1,
        kind: "part_of_whole",
        title,
        unit: metric?.unit,
        measure,
        rows: [
          { key: "selection", label: "This selection", value: s.value },
          { key: "rest", label: s.of ? `Other ${s.of}` : "All other customers", value: Math.round((s.total - s.value) * 10000) / 10000, muted: true },
        ],
        highlight: ["selection"],
        notes: [],
        summary: `Part-of-whole bar: this selection has ${pct(s.share)} of ${measure.toLowerCase()} (${formatValue(s.value, metric?.unit)} of ${formatValue(s.total, metric?.unit)}).`,
      },
    };
  }

  // group, top_group, and group with the spread comparison
  if (groupKeys(plan).length > 1) return none("two_groupings");
  const all = a.groups ?? [];
  // customers without a value for the grouping that add nothing (often prospects with no orders)
  // would only stretch the axis; they stay in the table and the chart says so
  const emptyUnknown = all.find((g) => g.key === UNKNOWN && g.value === 0);
  const groups = emptyUnknown ? all.filter((g) => g !== emptyUnknown) : all;
  if (groups.length < 3) return none("too_few_points");
  const groupProp = o.properties.find((p) => p.id === groupKeys(plan)[0]);
  // groups outside the comparison: no value for the grouping, or web and app orders in a store breakdown
  const outside = (k: string) => k === UNKNOWN || (groupProp?.binding === "order.storeName" && k === ONLINE);
  const known = groups.filter((g) => !outside(g.key));
  const ranked = known.length ? known : groups;
  const hi = Math.max(...ranked.map((g) => g.value));
  const lo = Math.min(...ranked.map((g) => g.value));
  if (hi - lo < 0.01 * Math.max(Math.abs(hi), Math.abs(lo))) return none("no_variation");

  const groupWord = (groupProp?.label ?? "group").toLowerCase();
  const plural = groupWord.endsWith("y") ? `${groupWord.slice(0, -1)}ies` : `${groupWord}s`;
  const notes: string[] = [];
  if (emptyUnknown) notes.push(`Customers without a ${groupWord}${emptyUnknown.n !== undefined ? ` (${num(emptyUnknown.n)})` : ""} have ${formatValue(0, a.unit)} and are left out of the chart; they are in the table.`);
  if (a.hiddenGroups) notes.push(`${a.hiddenGroups} ${a.hiddenGroups === 1 ? groupWord : plural} with fewer customers than the minimum group size ${a.hiddenGroups === 1 ? "is" : "are"} hidden.`);
  const row = (g: (typeof groups)[number]) => ({ key: g.key, label: g.label ?? g.key, value: g.value, ...(g.n !== undefined ? { n: g.n } : {}), ...(outside(g.key) ? { muted: true } : {}) });
  // "Unknown" (no value for the grouping) and "Online" in a store breakdown go last and are never highlighted
  const unknownLast = [...known, ...groups.filter((g) => outside(g.key))];
  if (groups.some((g) => g.key === ONLINE && outside(g.key))) notes.push(`"${ONLINE}" is web and app orders, which have no store; it is shown last and not ranked.`);

  if (plan.compare === "spread" && a.comparison) {
    const c = a.comparison;
    const rows = unknownLast.map(row);
    // a dot per group stops being readable at a glance beyond about 40 rows; the table stays
    if (rows.length > MAX_DOTS) return none("kind_rule_failed");
    return {
      chart: {
        specVersion: 1,
        kind: "deviation_dots",
        title,
        unit: a.unit,
        measure,
        rows,
        reference: { label: "Overall", value: c.overall },
        highlight: [c.highest, c.lowest],
        order: "value_desc",
        notes,
        summary: `Dot chart of ${measure.toLowerCase()} for ${rows.length} ${plural} around the overall value of ${formatValue(c.overall, a.unit)}: highest ${c.highest} ${formatValue(hi, a.unit)}, lowest ${c.lowest} ${formatValue(lo, a.unit)}.`,
      },
    };
  }

  // an ordered property keeps its listed order; one without listed values (months, YYYY-MM) sorts by key
  const ordered = !!groupProp?.ordered;
  let list = unknownLast;
  if (ordered) {
    const values = groupProp!.values ?? [];
    const pos = (k: string) => {
      const i = values.findIndex((v) => v.toLowerCase() === k.toLowerCase());
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    list = [...known].sort((x, y) => (values.length ? pos(x.key) - pos(y.key) : x.key.localeCompare(y.key))).concat(groups.filter((g) => outside(g.key)));
  }
  let rows = list.map(row);
  if (!ordered && rows.length > MAX_BARS) {
    const shown = rows.slice(0, TRUNCATED_BARS);
    const rest = rows.slice(TRUNCATED_BARS);
    notes.unshift(`Showing the top ${TRUNCATED_BARS} of ${rows.length} ${plural}; all of them are in the table.`);
    if (additive) {
      const sum = rest.reduce((s, r) => s + r.value, 0);
      shown.push({ key: "__rest", label: `All other ${plural}`, value: Math.round(sum * 10000) / 10000, muted: true });
    }
    rows = shown;
  }
  const top = ranked.reduce((b, g) => (g.value > b.value ? g : b), ranked[0]);
  const bottom = ranked.reduce((b, g) => (g.value < b.value ? g : b), ranked[0]);
  const highlight = plan.intent === "top_group" ? [a.label ?? top.key] : undefined;
  const kind = ordered ? "ordered_bars" : "ranked_bars";
  return {
    chart: {
      specVersion: 1,
      kind,
      title,
      unit: a.unit,
      measure,
      rows,
      highlight,
      order: ordered ? "ontology" : "value_desc",
      notes,
      summary: `Bar chart of ${measure.toLowerCase()} by ${groupWord}, ${list.length} ${plural}${ordered ? ` in ${groupWord} order` : ""}: highest ${top.label ?? top.key} ${formatValue(top.value, a.unit)}, lowest ${bottom.label ?? bottom.key} ${formatValue(bottom.value, a.unit)}.`,
    },
  };
}

/** One line for the trace. */
export function describeChart(c: ChartSpec): string {
  const what: Record<ChartSpec["kind"], string> = {
    ranked_bars: "bars sorted from high to low",
    ordered_bars: "bars in the property's natural order",
    deviation_dots: "dots around the overall value",
    concentration_curve: "concentration curve",
    part_of_whole: "part-of-whole bar",
  };
  return `${what[c.kind]}${c.highlight?.length && c.kind === "ranked_bars" ? ", the answer highlighted" : ""}${c.notes.length ? ` (${c.notes.join(" ")})` : ""}`;
}
