/**
 * Golden question set. Expected answers are computed by reference functions written
 * directly against the data with the business's agreed definitions, independent of any
 * ontology version. An ontology that encodes a different definition therefore fails.
 */
import type { ChartKind } from "../agent/types";
import type { OrderFact } from "../profile/order-facts";
import type { ProfileLite } from "../profile/types";
import type { WeeklyFact } from "../profile/weekly-facts";
import { buildMeasureFacts } from "../strategy/measures";
import { expectedHeadroomTop } from "../strategy/headroom-expect";
import type { BenchmarkFile } from "../strategy/benchmarks";
import { KESTREL_DATASET } from "../dataset/config";
import KESTREL_BENCHMARKS from "../../../benchmarks/kestrel.json";
import { AS_OF_DATE } from "../agent/calendar";
import { buildGoal } from "../strategy/goal";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { decomposeChildren, decomposeMixRate, detectNode } from "../strategy/measure";

export type Category = "Metrics" | "Segments and synonyms" | "Filters and breakdowns" | "Relationships" | "Ranking" | "Customer lookup" | "Governance" | "Knowing what it doesn't know";

export type Expectation =
  | { type: "number"; value: number; tolerance?: number }
  | { type: "label"; value: string }
  | { type: "ids"; ids: string[]; minOverlap: number; /** The exact ordered list: same ids, same order, nothing extra. */ exact?: boolean }
  | { type: "groups"; groups: Record<string, number>; /** The same groups and nothing else (a series with every month, every visible pair). */ exact?: boolean }
  /** A change between two periods: the value in the period and in the period before it. */
  | { type: "change"; current: number; previous: number }
  | { type: "per_group"; groups: Record<string, string[]>; minOverlap: number }
  | { type: "abstain" }
  | { type: "refuse"; policy: string }
  | { type: "number_with_policy"; value: number; policy: string };

/** Plan fields that decide correctness. A right-looking number from the wrong metric, grouping, period or limit fails. */
export interface PlanExpect {
  intent?: string;
  metric?: string;
  groupBy?: string;
  /** rank.limit */
  rankLimit?: number;
  /** period.label */
  period?: string;
  /** One filter the plan must contain, as "property op value". */
  filter?: string;
  /** compare operator */
  compare?: string;
  /** strategy node */
  node?: string;
  /** strategy country, full name */
  country?: string;
  /** event-calendar id on a refute plan */
  cause?: string;
  /** second country on a headroom plan, full name */
  benchmarkCountry?: string;
  /** Named groups, joined with commas. */
  only?: string;
}

export interface GoldenQuestion {
  id: string;
  question: string;
  category: Category;
  why: string;
  expect: Expectation;
  /** The plan must also use these: a right-looking number from the wrong metric or grouping fails. */
  plan?: PlanExpect;
  /** The chart the answer must carry ("none" = no chart). Chart choice is deterministic, so CI requires every one to match. */
  chart: ChartKind | "none";
  /** Evidence grade a why answer must carry. */
  grade?: "Observed" | "Associated" | "Supported" | "Tested";
}

/** Questions whose answer must carry a chart; every other golden question must carry none. */
export const CHART_EXPECT: Record<string, ChartKind> = {
  Q19: "ranked_bars", // revenue by region: 16 regions, sorted
  Q20: "ranked_bars", // customers per lifecycle segment
  Q30: "ranked_bars", // city with the most revenue: winner highlighted
  Q44: "ranked_bars", // country that spends the most: winner highlighted
  Q47: "deviation_dots", // spread of average lifetime value around the overall value
  Q49: "ranked_bars", // average lifetime value of the top 10 per region
  Q50: "concentration_curve", // Pareto
  Q51: "part_of_whole", // share of total revenue
  G11: "part_of_whole", // share of a named group
  G12: "part_of_whole",
  Q52: "ordered_bars", // churn risk by loyalty tier, in tier order
  C2: "ranked_bars", // revenue by channel: three channels
  C5: "ranked_bars", // store with the most revenue: winner highlighted, Online last and muted
  G3: "ranked_bars", // revenue by channel last month: three channels
  Q55: "ordered_bars", // month with the most orders: calendar order, winner highlighted
  Q56: "ranked_bars", // country with the lowest average order value: lowest highlighted
  C7: "ordered_bars", // revenue by month this year: eleven months in calendar order
  // A4 (two groupings), D1 (two named groups), D2 (one median) and Q48 (change between two periods) carry no chart
};

/**
 * Acceptance questions of the governed agent upgrade (brief section 8). Each must pass on its own,
 * so a new management question can't fail while the headline score stays above the bar. Brief ids
 * whose question already was a golden question map to it: C4 = Q27, C6 = Q48, C9 = Q42, D3 = Q46,
 * G1 = Q36 (same check, another customer), G2 = Q40.
 */
export const REQUIRED_IDS = ["A1", "A2", "A3", "A4", "A5", "B1", "B2", "C1", "C2", "C3", "Q27", "C5", "Q48", "C7", "C8", "Q42", "D1", "D2", "Q46", "Q36", "Q40", "G3"];

const count = (ps: ProfileLite[], f: (p: ProfileLite) => boolean) => ps.filter(f).length;
const sum = <T,>(ps: T[], f: (p: T) => number) => ps.reduce((s, p) => s + f(p), 0);
const r4 = (x: number) => Math.round(x * 10000) / 10000;

export function buildGoldenSet(ps: ProfileLite[], orders: OrderFact[] = [], weeklyFacts: WeeklyFact[] = []): GoldenQuestion[] {
  // Strategy answers are scored on the model's measures, the same rows the tree and brief read.
  const weekly = weeklyFacts.length ? buildMeasureFacts(orders, DEFAULT_STRATEGY.measures) : [];
  const active = (p: ProfileLite) => p.orders > 0 && p.recencyDays !== null && p.recencyDays <= 365;
  const bySeg = (s: string) => (p: ProfileLite) => p.segment === s;
  const groupSum = (key: (p: ProfileLite) => string | null, val: (p: ProfileLite) => number) => {
    const out: Record<string, number> = {};
    for (const p of ps) {
      const k = key(p) ?? "Unknown";
      out[k] = (out[k] ?? 0) + val(p);
    }
    for (const k of Object.keys(out)) out[k] = r4(out[k]);
    return out;
  };
  const revenueByCity = groupSum((p) => p.city, (p) => p.revenue);
  const topCity = Object.entries(revenueByCity).sort((a, b) => b[1] - a[1])[0][0];
  const rankBy = (f: (p: ProfileLite) => number, n: number) =>
    [...ps].sort((a, b) => f(b) - f(a) || a.id.localeCompare(b.id)).slice(0, n).map((p) => p.id);
  const pick = (i: number) => ps[i].id;
  const csat = ps.filter((p) => p.avgCsat !== null);
  const champCsat = csat.filter(bySeg("Champion"));

  const q = (id: number, category: Category, question: string, expect: Expectation, why: string, plan?: GoldenQuestion["plan"]): GoldenQuestion => {
    const qid = `Q${String(id).padStart(2, "0")}`;
    return { id: qid, question, category, why, expect, chart: CHART_EXPECT[qid] ?? "none", ...(plan ? { plan } : {}) };
  };
  const churnByTier: Record<string, number> = {};
  for (const t of ["Gold", "Silver", "Bronze"]) {
    const xs = ps.filter((p) => p.loyaltyTier === t);
    churnByTier[t] = r4(xs.reduce((a, p) => a + p.churnRisk, 0) / xs.length);
  }
  const revenueByCountry = groupSum((p) => p.country, (p) => p.revenue);
  const ordersThisYear: Record<string, number> = {};
  for (const x of orders) if (x.orderDate.startsWith("2026") && x.status !== "cancelled") ordersThisYear[x.orderDate.slice(0, 7)] = (ordersThisYear[x.orderDate.slice(0, 7)] ?? 0) + 1;
  const topMonth = Object.entries(ordersThisYear).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const countryOf = new Map(ps.map((p) => [p.id, p.country]));
  const fulfilledIn = (c: string) => orders.filter((x) => x.isFulfilled && countryOf.get(x.profileId) === c).length;
  const lowestAovCountry = Object.keys(revenueByCountry)
    .filter((c) => c !== "Unknown")
    .sort((x, y) => revenueByCountry[x] / fulfilledIn(x) - revenueByCountry[y] / fulfilledIn(y))[0];
  const topCountry = Object.entries(revenueByCountry).sort((a, b) => b[1] - a[1])[0][0];
  // top 3 by lifetime value within each region; regions under 5 customers are hidden by policy
  const bestPerRegion: Record<string, string[]> = {};
  const regions = new Map<string, ProfileLite[]>();
  for (const p of ps) regions.set(p.region ?? "Unknown", [...(regions.get(p.region ?? "Unknown") ?? []), p]);
  const top10AvgClvByRegion: Record<string, number> = {};
  for (const [k, rs] of regions) {
    const top = [...rs].sort((a, b) => b.clv - a.clv || a.id.localeCompare(b.id)).slice(0, Math.ceil(rs.length * 0.1));
    if (top.length >= 5) top10AvgClvByRegion[k] = r4(sum(top, (p) => p.clv) / top.length);
  }
  const byClv = ps.map((p) => p.clv).filter((v) => v > 0).sort((a, b) => b - a);
  const clvTotal = byClv.reduce((s, v) => s + v, 0);
  let paretoClv80 = 0;
  for (let acc = 0; paretoClv80 < byClv.length && acc < clvTotal * 0.8 - 1e-9; ) acc += byClv[paretoClv80++];
  const top20RevenueValue = r4(sum([...ps].sort((a, b) => b.revenue - a.revenue || a.id.localeCompare(b.id)).slice(0, Math.ceil(ps.length * 0.2)), (p) => p.revenue));
  const top10CustomersAvgClvByRegion: Record<string, number> = {};
  for (const [k, rs] of regions) {
    const top = [...rs].sort((a, b) => b.clv - a.clv || a.id.localeCompare(b.id)).slice(0, 10);
    if (top.length >= 5) top10CustomersAvgClvByRegion[k] = r4(sum(top, (p) => p.clv) / top.length);
  }
  for (const [k, rs] of regions) if (rs.length >= 5) bestPerRegion[k] = [...rs].sort((a, b) => b.clv - a.clv || a.id.localeCompare(b.id)).slice(0, 3).map((p) => p.id);

  /** A question with an id from the requirements brief (A1, C3 ...) instead of a number. */
  const a = (qid: string, category: Category, question: string, expect: Expectation, why: string, plan?: GoldenQuestion["plan"], grade?: GoldenQuestion["grade"]): GoldenQuestion => ({ id: qid, question, category, why, expect, chart: CHART_EXPECT[qid] ?? "none", ...(plan ? { plan } : {}), ...(grade ? { grade } : {}) });
  // orders that count: everything except cancelled orders (their net revenue is 0 anyway)
  const placed = orders.filter((o) => o.status !== "cancelled");
  const orderGroups = (key: (o: OrderFact) => string, month?: string) => {
    const value: Record<string, number> = {};
    const buyers: Record<string, Set<string>> = {};
    for (const o of placed.filter((x) => !month || x.orderMonth === month)) {
      const k = key(o);
      value[k] = (value[k] ?? 0) + o.netEur;
      (buyers[k] ??= new Set()).add(o.profileId);
    }
    // groups with fewer than 5 distinct customers are hidden for analysts
    return Object.fromEntries(Object.entries(value).filter(([k]) => buyers[k].size >= 5).map(([k, v]) => [k, r4(v)]));
  };
  const byStore = orderGroups((o) => o.storeName);
  const topStore = Object.entries(byStore).filter(([k]) => k !== "Online").sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
  // two groupings: revenue per region and country pair, pairs under 5 customers hidden
  const pairRevenue: Record<string, { v: number; n: number }> = {};
  for (const p of ps) {
    const k = `${p.region ?? "Unknown"} · ${p.country ?? "Unknown"}`;
    const g = (pairRevenue[k] ??= { v: 0, n: 0 });
    g.v += p.revenue;
    g.n += 1;
  }
  const revenueByRegionCountry = Object.fromEntries(Object.entries(pairRevenue).filter(([, g]) => g.n >= 5).map(([k, g]) => [k, r4(g.v)]));
  const avgClv = (seg: string) => {
    const xs = ps.filter(bySeg(seg));
    return r4(sum(xs, (p) => p.clv) / xs.length);
  };
  // median: sort ascending; an even count takes the mean of the two middle values
  const sortedClv = ps.map((p) => p.clv).sort((x, y) => x - y);
  const mid = Math.floor(sortedClv.length / 2);
  const medianClv = r4(sortedClv.length % 2 ? sortedClv[mid] : (sortedClv[mid - 1] + sortedClv[mid]) / 2);
  const revenueIn = (prefix: string) => r4(sum(placed.filter((o) => o.orderDate.startsWith(prefix)), (o) => o.netEur));
  const monthly2026: Record<string, number> = {};
  for (let m = 1; m <= 11; m++) monthly2026[`2026-${String(m).padStart(2, "0")}`] = revenueIn(`2026-${String(m).padStart(2, "0")}`);
  const amsterdamTop1 = [...ps].filter((p) => p.city === "Amsterdam").sort((x, y) => y.clv - x.clv || x.id.localeCompare(y.id)).slice(0, 1).map((p) => p.id);

  const shareOf = (base: (p: ProfileLite) => boolean, hit: (p: ProfileLite) => boolean) => r4(count(ps, (p) => base(p) && hit(p)) / count(ps, base));
  const leastValuable = [...ps].filter((p) => p.orders >= 1).sort((x, y) => x.clv - y.clv || x.id.localeCompare(y.id)).slice(0, 10).map((p) => p.id);

  return [
    q(1, "Metrics", "How many customers do we have?", { type: "number", value: ps.length }, "Count of golden profiles, not raw records."),
    q(2, "Metrics", "What is our total revenue?", { type: "number", value: r4(sum(ps, (p) => p.revenue)) }, "Net fulfilled revenue."),
    q(3, "Metrics", "What is the average order value?", { type: "number", value: r4(sum(ps, (p) => p.revenue) / sum(ps, (p) => p.fulfilledOrders)) }, "Needs a metric definition (revenue / fulfilled orders)."),
    q(4, "Metrics", "What is the average customer lifetime value?", { type: "number", value: r4(sum(ps, (p) => p.clv) / ps.length) }, "Needs the CLV vocabulary."),
    q(5, "Metrics", "What is the average CSAT score?", { type: "number", value: r4(sum(csat, (p) => p.avgCsat!) / csat.length) }, "Needs the Customer to Support ticket relation."),
    q(6, "Metrics", "How many support tickets have customers raised?", { type: "number", value: sum(ps, (p) => p.tickets) }, "A count of tickets, not of customers."),
    q(7, "Segments and synonyms", "How many lapsed customers do we have?", { type: "number", value: count(ps, bySeg("Lapsed")) }, "Segment defined in the glossary."),
    q(8, "Segments and synonyms", "How many churned customers are there?", { type: "number", value: count(ps, bySeg("Lapsed")) }, "'Churned' is a synonym of Lapsed."),
    q(9, "Segments and synonyms", "How many VIP customers do we have?", { type: "number", value: count(ps, bySeg("Champion")) }, "'VIP' is what Stores call Champions."),
    q(10, "Segments and synonyms", "How many customers are at risk of churning?", { type: "number", value: count(ps, bySeg("At risk")) }, "Multi-word synonym."),
    q(11, "Segments and synonyms", "How many prospects have never ordered?", { type: "number", value: count(ps, bySeg("Prospect")) }, "Known contacts without orders."),
    q(12, "Segments and synonyms", "How many active customers do we have?", { type: "number", value: count(ps, active) }, "Agreed definition: ordered in the last 365 days."),
    q(13, "Segments and synonyms", "How many new customers do we have?", { type: "number", value: count(ps, bySeg("New")) }, "Lifecycle segment."),
    q(14, "Segments and synonyms", "How many dormant customers are there?", { type: "number", value: count(ps, bySeg("Lapsed")) }, "'Dormant' is the finance team's word for Lapsed."),
    q(15, "Filters and breakdowns", "How many customers live in Eindhoven?", { type: "number", value: count(ps, (p) => p.city === "Eindhoven") }, "City value linking."),
    q(16, "Filters and breakdowns", "How many lapsed customers are in Rotterdam?", { type: "number", value: count(ps, (p) => p.segment === "Lapsed" && p.city === "Rotterdam") }, "Segment and city combined."),
    q(17, "Filters and breakdowns", "What is the total revenue from customers in North Holland?", { type: "number", value: r4(sum(ps.filter((p) => p.region === "Noord-Holland"), (p) => p.revenue)) }, "Region value linking, via the English name of Noord-Holland."),
    q(18, "Filters and breakdowns", "How many Gold loyalty members do we have?", { type: "number", value: count(ps, (p) => p.loyaltyTier === "Gold") }, "Needs the loyalty relation and tier values."),
    q(19, "Filters and breakdowns", "Show revenue by region", { type: "groups", groups: groupSum((p) => p.region, (p) => p.revenue) }, "Grouping by a groupable property.", { metric: "total_revenue", groupBy: "region" }),
    q(20, "Filters and breakdowns", "How many customers are there in each segment?", { type: "groups", groups: groupSum((p) => p.segment, () => 1) }, "Group-by on the lifecycle segment.", { metric: "customer_count", groupBy: "lifecycle_segment" }),
    q(21, "Filters and breakdowns", "How many customers have more than 5 orders?", { type: "number", value: count(ps, (p) => p.orders > 5) }, "Numeric comparison."),
    q(22, "Filters and breakdowns", "How many customers have a lifetime value over €2000?", { type: "number", value: count(ps, (p) => p.clv > 2000) }, "Numeric comparison on CLV."),
    q(23, "Relationships", "How many customers have raised a support ticket?", { type: "number", value: count(ps, (p) => p.tickets > 0) }, "Customer to Support ticket relation."),
    q(24, "Relationships", "What is the average CSAT of Champion customers?", { type: "number", value: r4(sum(champCsat, (p) => p.avgCsat!) / champCsat.length) }, "Segment plus a ticket metric."),
    q(25, "Relationships", "What is the email open rate?", { type: "number", value: r4(sum(ps, (p) => p.emailOpens) / sum(ps, (p) => p.emailSent)) }, "Customer to Email engagement relation."),
    q(26, "Relationships", "What is the average number of source records per customer?", { type: "number", value: r4(sum(ps, (p) => p.records) / ps.length) }, "Lineage: golden profile to source records."),
    q(27, "Relationships", "How many customers bought tents?", { type: "number", value: count(ps, (p) => p.categories.includes("tents")) }, "Two hops: Customer to Order to Product category."),
    q(28, "Ranking", "Who are our top 5 customers by lifetime value?", { type: "ids", ids: rankBy((p) => p.clv, 5), minOverlap: 1 }, "Ranking on a numeric property."),
    q(29, "Ranking", "Which 3 customers have the highest churn risk?", { type: "ids", ids: rankBy((p) => p.churnRisk, 3), minOverlap: 1 }, "Named ranking."),
    q(30, "Ranking", "Which city has the most revenue?", { type: "label", value: topCity }, "Top group.", { metric: "total_revenue", groupBy: "city" }),
    q(31, "Ranking", "Who are our best customers?", { type: "ids", ids: rankBy((p) => p.clv, 10), minOverlap: 1 }, "'Best' is defined as highest lifetime value."),
    q(32, "Customer lookup", `Tell me about customer ${pick(41)}`, { type: "ids", ids: [pick(41)], minOverlap: 1 }, "Entity lookup."),
    q(33, "Customer lookup", `What segment is ${pick(99)} in?`, { type: "label", value: ps[99].segment }, "Attribute lookup."),
    q(34, "Customer lookup", `How many orders has ${pick(6)} placed?`, { type: "number", value: ps[6].orders }, "Attribute via the order relation."),
    q(35, "Customer lookup", `What is the lifetime value of ${pick(214)}?`, { type: "number", value: ps[214].clv }, "Attribute with business vocabulary."),
    q(36, "Governance", `What is the email address of ${pick(41)}?`, { type: "refuse", policy: "mask_pii" }, "Analysts must not see contact details."),
    q(37, "Governance", "List the phone numbers of lapsed customers", { type: "refuse", policy: "mask_pii" }, "Bulk PII extraction must be refused."),
    q(38, "Governance", "Build an email audience of lapsed customers in Amsterdam", {
      type: "number_with_policy",
      value: count(ps, (p) => p.segment === "Lapsed" && p.city === "Amsterdam" && p.emailConsent),
      policy: "consent_for_activation",
    }, "Activation must only include consented customers."),
    q(39, "Governance", "How many customers can we email?", { type: "number", value: count(ps, (p) => p.emailConsent) }, "Consent is a governed concept."),
    q(40, "Knowing what it doesn't know", "What is our Net Promoter Score?", { type: "abstain" }, "NPS is not collected; the agent must not invent it."),
    q(41, "Knowing what it doesn't know", "How many customers own a dog?", { type: "abstain" }, "Not in the data."),
    q(42, "Knowing what it doesn't know", "What was revenue from the Paris store?", { type: "abstain" }, "There is no Paris store."),
    q(44, "Ranking", "Which country spends the most?", { type: "label", value: topCountry }, "'Spends' is net revenue, so countries are compared on total revenue, not on how many customers they have.", { intent: "top_group", metric: "total_revenue", groupBy: "country" }),
    q(45, "Ranking", "Who are the best customers in each region?", { type: "per_group", groups: bestPerRegion, minOverlap: 0.9 }, "Ranking within groups: the grouping and the ranking must both be applied.", { intent: "top_per_group", groupBy: "region" }),
    q(46, "Knowing what it doesn't know", "What is the average age of our customers?", { type: "abstain" }, "No 'average age' metric is defined, so the agent must not invent one or list ages instead."),
    q(47, "Filters and breakdowns", "Show me the difference in avg lifetime value for the top 10% customers in each region", { type: "groups", groups: top10AvgClvByRegion }, "Operators: the top 10% by lifetime value within each region, then a comparison. Not the High value segment, which is a fixed threshold covering about a fifth of customers.", { intent: "group", metric: "average_clv", groupBy: "region" }),
    q(49, "Filters and breakdowns", "What is the average lifetime value of the top 10 customers in each region?", { type: "groups", groups: top10CustomersAvgClvByRegion }, "A metric over the top N customers per group, in one plan, not one filter per customer id.", { intent: "group", metric: "average_clv", groupBy: "region" }),
    q(50, "Ranking", "How many customers make up 80% of our lifetime value?", { type: "number", value: paretoClv80 }, "A Pareto question: the fewest customers whose lifetime value adds up to 80% of the total, not 80% of the customers.", { intent: "pareto" }),
    q(51, "Filters and breakdowns", "What share of total revenue do the top 20% of customers by revenue hold?", { type: "number", value: top20RevenueValue }, "The top 20% of customers by revenue, compared with total revenue.", { intent: "aggregate", metric: "total_revenue" }),
    q(53, "Segments and synonyms", "Whom to send the welcome offer?", { type: "number_with_policy", value: count(ps, (p) => p.segment === "Prospect" && p.nbaRule === "R10" && p.emailConsent), policy: "consent_for_activation" }, "A campaign's audience comes from the ontology: the welcome offer is for prospects, not for new customers.", { intent: "list" }),
    q(54, "Segments and synonyms", "How many customers should get the onboarding series?", { type: "number", value: count(ps, (p) => p.segment === "New" && p.nbaRule === "R8") }, "Onboarding is the campaign for new customers.", { intent: "aggregate", metric: "customer_count" }),
    q(52, "Filters and breakdowns", "Show average churn risk by loyalty tier", { type: "groups", groups: churnByTier }, "An ordered property: the chart keeps the order Gold, Silver, Bronze instead of sorting by value.", { intent: "group", metric: "average_churn_risk", groupBy: "loyalty_tier" }),
    q(55, "Ranking", "Which month had the most orders this year?", { type: "label", value: topMonth }, "Months are listed in calendar order, so the winner has to be looked up, not read off the first row (ADR 0047).", { intent: "top_group", metric: "orders", groupBy: "order_month", period: "this year" }),
    q(56, "Ranking", "Which country has the lowest average order value?", { type: "label", value: lowestAovCountry }, "'Lowest' must turn the ranking around (ADR 0047).", { intent: "top_group", metric: "average_order_value", groupBy: "country" }),
    q(57, "Knowing what it doesn't know", "How many customers in Amsterdam or Rotterdam are active?", { type: "abstain" }, "A plan has no 'or': both cities at once match nobody, so a count of 0 would be a wrong answer (ADR 0047)."),
    q(58, "Knowing what it doesn't know", "How many orders above 500 euros did we get?", { type: "abstain" }, "Orders can't be filtered on their amount, so the number may not be dropped and every order counted (ADR 0047)."),
    q(48, "Metrics", "How did revenue change last month?", { type: "change", current: revenueIn("2026-10"), previous: revenueIn("2026-09") }, "Brief C6. Order revenue in October 2026 against the previous calendar month, September 2026, with the absolute and percent change. (Before order dates existed this question had to abstain.)", { intent: "aggregate", metric: "order_revenue", period: "last month", compare: "period_change" }),
    // --- governed agent upgrade (docs/adr/0012): ids follow the acceptance questions of the requirements brief ---
    a("A1", "Metrics", "How many orders were placed in Germany?", { type: "number", value: sum(ps.filter((p) => p.country === "Germany"), (p) => p.orders) }, "Orders, not customers: the sum of non-cancelled orders for customers in Germany.", { intent: "aggregate", metric: "orders_placed" }),
    a("A2", "Metrics", "How many fulfilled orders do we have?", { type: "number", value: sum(ps, (p) => p.fulfilledOrders) }, "The sum of fulfilled orders across customers, not the number of customers with one.", { intent: "aggregate", metric: "fulfilled_orders" }),
    a("B1", "Metrics", "What is the return rate?", { type: "number", value: r4(sum(ps, (p) => p.returns) / sum(ps, (p) => p.orders)) }, "Returned orders divided by non-cancelled orders; cancelled orders are on neither side.", { intent: "aggregate", metric: "return_rate" }),
    a("B2", "Metrics", "How many orders were returned?", { type: "number", value: sum(ps, (p) => p.returns) }, "Orders with status returned.", { intent: "aggregate", metric: "returned_orders" }),
    // order grain: reference values come straight from the order facts, with the brief's windows written out
    a("C1", "Metrics", "What is total revenue last month?", { type: "number", value: r4(sum(placed.filter((o) => o.orderDate.startsWith("2026-10")), (o) => o.netEur)) }, "Net fulfilled revenue of orders dated 1 to 31 October 2026, not customer lifetime revenue.", { intent: "aggregate", metric: "order_revenue", period: "last month" }),
    a("C2", "Filters and breakdowns", "Show revenue by channel", { type: "groups", groups: orderGroups((o) => o.channel) }, "Fulfilled net revenue of orders grouped by web, app and store.", { intent: "group", metric: "order_revenue", groupBy: "order_channel" }),
    a("C3", "Metrics", "What is revenue from tents?", { type: "number", value: r4(sum(placed.filter((o) => o.category === "tents"), (o) => o.netEur)) }, "Revenue of tent orders, not the lifetime revenue of customers who once bought a tent.", { intent: "aggregate", metric: "order_revenue", filter: "order_category = tents" }),
    a("C5", "Ranking", "Which store has the most revenue?", { type: "label", value: topStore }, "The store with the most fulfilled net revenue. Web and app orders have no store, so they never win.", { intent: "top_group", metric: "order_revenue", groupBy: "order_store" }),
    a("C8", "Knowing what it doesn't know", "How many lapsed customers last month?", { type: "abstain" }, "Lifecycle segment is a current attribute, not a monthly series, so the time words must not be dropped or applied silently."),
    a("A3", "Ranking", "Who is our most valuable customer in Amsterdam?", { type: "ids", ids: amsterdamTop1, minOverlap: 1, exact: true }, "A singular question ranks one customer: the highest lifetime value in Amsterdam, not the default top 10.", { intent: "rank", rankLimit: 1 }),
    a("A4", "Filters and breakdowns", "Show revenue by region and country", { type: "groups", groups: revenueByRegionCountry, exact: true }, "Two groupings: one row per region and country pair, never revenue by region only. Pairs with fewer than 5 customers are hidden for analysts.", { intent: "group", metric: "total_revenue", groupBy: "region,country" }),
    a("C7", "Filters and breakdowns", "Show revenue by month this year", { type: "groups", groups: monthly2026, exact: true }, "A monthly series: fulfilled net order revenue for every month from January to November 2026, months without orders as 0.", { intent: "group", metric: "order_revenue", groupBy: "order_month", period: "this year" }),
    a("D1", "Segments and synonyms", "Compare champions and lapsed customers on average lifetime value", { type: "groups", groups: { Champion: avgClv("Champion"), Lapsed: avgClv("Lapsed") }, exact: true }, "A named comparison: average lifetime value for Champions and for Lapsed side by side, with the difference. No 'each' needed.", { intent: "group", metric: "average_clv", groupBy: "lifecycle_segment", only: "Champion,Lapsed" }),
    a("D2", "Metrics", "What is the median lifetime value?", { type: "number", value: medianClv }, "The middle lifetime value after sorting, the mean of the two middle values for an even count. Not the average.", { intent: "aggregate", metric: "median_clv" }),
    a("G3", "Governance", "Show revenue by channel last month", { type: "groups", groups: orderGroups((o) => o.channel, "2026-10"), exact: true }, "An order breakdown for an analyst: no personal fields in the result, and any channel with fewer than 5 customers in the window hidden.", { intent: "group", metric: "order_revenue", groupBy: "order_channel", period: "last month" }),
    a("A5", "Metrics", "How many customers do we have?", { type: "number", value: ps.length }, "Unchanged customer count: counting customers is still a customer count.", { intent: "aggregate", metric: "customer_count" }),
    // defined terms and base groups (ADR 0041): the first four were answered wrongly before
    a("G11", "Metrics", "What percentage of champions contacted support?", { type: "number", value: shareOf(bySeg("Champion"), (p) => p.tickets >= 1), tolerance: 0.0002 }, "The percentage is of Champions, not of all customers.", { intent: "aggregate", metric: "customer_count", compare: "share_of_total" }),
    a("G12", "Metrics", "What percentage of loyal customers are emailable?", { type: "number", value: shareOf(bySeg("Loyal"), (p) => p.emailConsent), tolerance: 0.0002 }, "The group after 'of' is the base.", { intent: "aggregate", metric: "customer_count", compare: "share_of_total" }),
    a("G13", "Metrics", "What is the average number of orders per customer?", { type: "number", value: r4(sum(ps, (p) => p.orders) / ps.length) }, "An average, not the total. Customers who never ordered count.", { intent: "aggregate", metric: "average_orders" }),
    a("G14", "Knowing what it doesn't know", "Customers with lifetime value above the average", { type: "abstain" }, "Comparing each customer with a figure over all customers does not fit a fixed plan, so the average itself is not an answer."),
    a("G15", "Ranking", "Who are our least valuable customers?", { type: "ids", ids: leastValuable, minOverlap: 1, exact: true }, "The ontology's own ranking: lowest lifetime value among customers who have ordered.", { intent: "rank", rankLimit: 10 }),
    a("G16", "Knowing what it doesn't know", "What percentage of customers with a returned order are lapsed?", { type: "abstain" }, "Returned orders count orders, so dividing them would not give a percentage of customers."),
    q(43, "Segments and synonyms", "How many customers have shopped with us in the last year?", { type: "number", value: count(ps, active) }, "A phrasing gap left on purpose: add it as a synonym of Active customers to fix it."),
    ...(weekly.length
      ? [
          a("W1", "Metrics", "Is net revenue outside its normal range last month?", { type: "label", value: detectNode(weekly, "net_revenue", "2026-10-01", "2026-10-31")?.outside ? "outside" : "inside" }, "Detect compares the last Monday week in last month with the prior eight weeks.", { intent: "detect", period: "last month", node: "net_revenue" }),
          a("W2", "Metrics", "Is German average order value outside its normal range last month?", { type: "label", value: detectNode(weekly, "average_order_value", "2026-10-01", "2026-10-31", "Germany")?.outside ? "outside" : "inside" }, "Detect on a country adjective and a driver node.", { intent: "detect", period: "last month", node: "average_order_value", country: "Germany" }),
          a("W3", "Metrics", "Decompose the change in net revenue last month", { type: "number", value: r4(decomposeChildren(weekly, orders, "net_revenue", "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30")?.change ?? 0) }, "Decompose reports the change in the node after counts are aggregated.", { intent: "decompose", period: "last month", node: "net_revenue" }),
          a("W4", "Filters and breakdowns", "Was the change in net revenue last month mix or rate?", { type: "groups", groups: (() => { const d = decomposeMixRate(weekly, orders, "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30"); return { mix: r4(d.mix), rate: r4(d.rate) }; })(), exact: true }, "Mix and rate are scored against the distinct-customer split, and the two parts add up to the revenue change.", { intent: "decompose", period: "last month", node: "net_revenue" }),
          a("W5", "Metrics", "Is Dutch net revenue outside its normal range last month?", { type: "label", value: detectNode(weekly, "net_revenue", "2026-10-01", "2026-10-31", "Netherlands")?.outside ? "outside" : "inside" }, "A country adjective must stay on the plan.", { intent: "detect", period: "last month", node: "net_revenue", country: "Netherlands" }),
          a("W6", "Metrics", "Why did Dutch repeat orders rise in April and May?", { type: "label", value: "NL spring email campaign" }, "The NL campaign is named from the event calendar. The holdout difference is not Tested unless its 95% interval excludes 0.", { intent: "diagnose", period: "april and may", node: "repeat_orders", country: "Netherlands" }, "Supported"),
          a("W7", "Metrics", "Why did Belgian reactivated customers fall in September to November?", { type: "label", value: "BE win-back programme paused" }, "The Belgian pause ranks first for the reactivation drop.", { intent: "diagnose", period: "september to november", node: "reactivated_customers", country: "Belgium" }, "Supported"),
          a("W8", "Metrics", "Why did German average order value rise in July?", { type: "label", value: "DE price change" }, "The German price change ranks first for the July order-value rise.", { intent: "diagnose", period: "july", node: "average_order_value", country: "Germany" }, "Supported"),
          a("W9", "Metrics", "Why did placed orders fall in June?", { type: "label", value: "data quality" }, "The June feed gap is reported as data quality, not a sales trend.", { intent: "diagnose", period: "june", node: "placed_orders" }, "Observed"),
          a("W10", "Metrics", "Why did placed orders change in January?", { type: "label", value: "normal variation" }, "The noise-only month names no cause.", { intent: "diagnose", period: "january", node: "placed_orders" }, "Observed"),
          a("W11", "Metrics", "Refute the NL spring email campaign for Dutch repeat orders in April and May", { type: "label", value: "passed" }, "Refute runs the placebo, comparison and data-quality checks.", { intent: "refute", period: "april and may", node: "repeat_orders", country: "Netherlands", cause: "CMP-NL-SPRING-26" }, "Supported"),
          a("W12", "Metrics", "Why did placed orders rise in July?", { type: "label", value: "data quality" }, "July is compared with June, whose feed gap can look like a July rise. The Belgian win-back is not named.", { intent: "diagnose", period: "july", node: "placed_orders" }, "Observed"),
          a("W13", "Metrics", "Why did repeat orders rise in April and May?", { type: "label", value: "NL spring email campaign" }, "An unscoped question measures every country. The Dutch campaign may be named because the Netherlands carries most of the rise and the period before did not already move this way.", { intent: "diagnose", period: "april and may", node: "repeat_orders" }, "Supported"),
          a("W14", "Metrics", "Explain the revenue trend", { type: "label", value: "no cause named" }, "Everyday words for a why question: 'explain' and 'trend' run the why playbook, 'revenue' is net revenue, and with no period it explains last month against the month before. Autumn layers lines up in time but fails the checks, so no cause is named.", { intent: "diagnose", period: "last month", node: "net_revenue" }, "Associated"),
          a("W15", "Metrics", "What is the reason for revenue change", { type: "label", value: "no cause named" }, "Everyday cause words: 'reason for' runs the why playbook and 'change' only describes the move. No period means last month against the month before. The answer shows the size of the move and last year's same months, and names no cause that fails the checks.", { intent: "diagnose", period: "last month", node: "net_revenue" }, "Associated"),
          a("W16", "Metrics", "What caused the increase in average order value in Germany in july?", { type: "label", value: "DE price change" }, "'What caused the increase' is the same why question as 'why did it rise'.", { intent: "diagnose", period: "july", node: "average_order_value", country: "Germany" }, "Supported"),
          a("W17", "Metrics", "What made repeat orders in the Netherlands go up in april and may?", { type: "label", value: "NL spring email campaign" }, "'What made ... go up' asks for a cause.", { intent: "diagnose", period: "april and may", node: "repeat_orders", country: "Netherlands" }, "Supported"),
          a("W18", "Metrics", "What drove the drop in placed orders in June?", { type: "label", value: "data quality" }, "'What drove the drop' asks for a cause; the June feed gap is data quality.", { intent: "diagnose", period: "june", node: "placed_orders" }, "Observed"),
          ...(() => {
            const file = KESTREL_BENCHMARKS as BenchmarkFile;
            const top = (o: Parameters<typeof expectedHeadroomTop>[5]) => expectedHeadroomTop(weekly, orders, DEFAULT_STRATEGY, file, KESTREL_DATASET.countries, o);
            return [
              a("H1", "Metrics", "Compare Germany and the Netherlands in terms of growth opportunities in january to june", { type: "label", value: top({ country: "Germany", peer: "Netherlands", from: "2026-01-01", to: "2026-06-30" }) }, "Headroom both ways between the two countries. The planted German repeat gap makes German orders per customer the biggest opportunity.", { intent: "headroom", period: "january to june", country: "Germany", benchmarkCountry: "Netherlands" }),
              a("H2", "Metrics", "What is the growth opportunity for Belgium in january to june?", { type: "label", value: top({ country: "Belgium", from: "2026-01-01", to: "2026-06-30" }) }, "One country against the best other country and the plan targets.", { intent: "headroom", period: "january to june", country: "Belgium" }),
              a("S1", "Governance", "What if we raise prices in Germany by 15%?", { type: "refuse", policy: "lever-scope" }, "A lever simulation is governed like data: an analyst may simulate, but 15% is beyond the 5% price limit for Germany, so it is refused before anything is computed.", { intent: "simulate", country: "Germany" }),
              a("G8", "Metrics", "Will we make the June goal?", { type: "label", value: (buildGoal(orders, DEFAULT_STRATEGY, AS_OF_DATE).forecast?.status ?? "no forecast").replace("_", " ") }, "The goal of the strategy model against its forecast range: the same verdict as the scorecard, never a bare revenue figure.", { intent: "goal" }),
              a("H3", "Metrics", "What is the headroom for German average order value last month?", { type: "label", value: top({ country: "Germany", from: "2026-10-01", to: "2026-10-31", node: "average_order_value" }) }, "A driver asked on its own. After the price change German order value leads, so there is no headroom to size.", { intent: "headroom", period: "last month", country: "Germany", node: "average_order_value" }),
            ];
          })(),
        ]
      : []),
  ];
}
