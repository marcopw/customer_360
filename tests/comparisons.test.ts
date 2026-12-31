import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "@/lib/agent/executor";
import { PlanSchema } from "@/lib/agent/llm/shared";
import { droppedParts } from "@/lib/agent/llm/retries";
import { planQuestion } from "@/lib/agent/planner";
import { compileCustomerQuery, metricSql } from "@/lib/agent/sql";
import type { AgentDb, DataRow, Plan } from "@/lib/agent/types";
import { validatePlan } from "@/lib/agent/validate";
import { V3 } from "@/lib/ontology/versions";
import type { OrderFact } from "@/lib/profile/order-facts";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { agentDbFor } from "@/lib/warehouse/agent-db";

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });
const LAST_MONTH = { from: "2026-10-01", to: "2026-10-31", label: "last month" };
const THIS_YEAR = { from: "2026-01-01", to: "2026-11-30", label: "this year" };
const problems = (p: Partial<Plan>) => validatePlan(plan(p), V3).map((x) => x.message).join(" ");

describe("planner: comparisons and statistics (Phase D)", () => {
  it("two groupings keep both, in order (R-GRP-1, A4)", () => {
    expect(planQuestion("Show revenue by region and country", V3).plan).toMatchObject({ intent: "group", metric: "total_revenue", groupBy: ["region", "country"] });
    expect(planQuestion("Show revenue by channel and country", V3).plan).toMatchObject({ metric: "order_revenue", groupBy: ["order_channel", "country"] });
  });
  it("a winner over pairs abstains and names the second grouping", () => {
    const r = planQuestion("Which region and country has the most revenue?", V3);
    expect(r.plan).toBeNull();
    expect(r.unplanned).toEqual(["country"]);
  });
  it("named groups become a group plan with only those values (R-CMP-1, D1)", () => {
    expect(planQuestion("Compare champions and lapsed customers on average lifetime value", V3).plan).toMatchObject({ intent: "group", metric: "average_clv", groupBy: "lifecycle_segment", only: ["Champion", "Lapsed"], segments: [] });
    expect(planQuestion("Compare Germany and Belgium on revenue", V3).plan).toMatchObject({ groupBy: "country", only: ["Germany", "Belgium"], filters: [] });
  });
  it("a median is its own metric, never an average (R-STAT-1, D2)", () => {
    expect(planQuestion("What is the median lifetime value?", V3).plan).toMatchObject({ intent: "aggregate", metric: "median_clv" });
    // no median order value is defined, so "median" stays ungrounded
    expect(planQuestion("What is the median order value?", V3).plan).toBeNull();
  });
  it("a change question compares the period with the one before (R-STAT-2, C6)", () => {
    expect(planQuestion("How did revenue change last month?", V3).plan).toMatchObject({ metric: "order_revenue", period: LAST_MONTH, compare: "period_change" });
    const noPeriod = planQuestion("How did revenue change?", V3);
    expect(noPeriod.plan).toBeNull();
    expect(noPeriod.unplanned).toEqual(["change"]);
  });
  it("revenue by month is a monthly series of order revenue (R-STAT-3, C7)", () => {
    expect(planQuestion("Show revenue by month this year", V3).plan).toMatchObject({ intent: "group", metric: "order_revenue", groupBy: "order_month", period: THIS_YEAR });
    expect(planQuestion("Show monthly revenue this year", V3).plan).toMatchObject({ groupBy: "order_month", period: THIS_YEAR });
    // "month" inside "last month" is the period, not the grouping
    expect(planQuestion("What is total revenue last month?", V3).plan).not.toHaveProperty("groupBy");
  });
});

describe("plan contract for the new slots", () => {
  it("allows at most two different groupings, on group plans only", () => {
    expect(problems({ intent: "group", metric: "total_revenue", groupBy: ["region", "country", "city"] })).toMatch(/third grouping/);
    expect(problems({ intent: "group", metric: "total_revenue", groupBy: ["region", "region"] })).toMatch(/different properties/);
    expect(problems({ intent: "top_group", metric: "total_revenue", groupBy: ["region", "country"] })).toMatch(/one grouping/);
    expect(problems({ intent: "group", metric: "total_revenue", groupBy: ["region", "country"], compare: "spread" })).toMatch(/one grouping/);
    expect(problems({ intent: "group", metric: "total_revenue", groupBy: ["region", "country"] })).toBe("");
  });
  it("checks named groups against the grouping's values", () => {
    expect(problems({ intent: "group", metric: "average_clv", groupBy: "lifecycle_segment", only: ["Champion", "Gold"] })).toMatch(/"Gold" is not an allowed value/);
    expect(problems({ intent: "group", metric: "average_clv", groupBy: "lifecycle_segment", only: ["Champion"] })).toMatch(/at least two/);
    expect(problems({ intent: "aggregate", metric: "average_clv", only: ["Champion", "Lapsed"] })).toMatch(/cannot use a list of named groups/);
  });
  it("a period change needs an aggregate order metric and a period", () => {
    expect(problems({ metric: "order_revenue", compare: "period_change" })).toMatch(/needs a period/);
    expect(problems({ metric: "total_revenue", compare: "period_change" })).toMatch(/computed over orders/);
    expect(problems({ intent: "group", metric: "order_revenue", groupBy: "order_channel", period: LAST_MONTH, compare: "period_change" })).toMatch(/aggregate plan/);
    expect(problems({ metric: "order_revenue", period: LAST_MONTH, compare: "period_change" })).toBe("");
  });
  it("a median has no share of a total", () => {
    expect(problems({ metric: "median_clv", compare: "share_of_total" })).toMatch(/average or a ratio|no meaning/);
  });
  it("the model's schema accepts the new slots, and a retry may not drop a grouping", () => {
    expect(PlanSchema.safeParse({ intent: "group", metric: "total_revenue", groupBy: ["region", "country"] }).success).toBe(true);
    expect(PlanSchema.safeParse({ intent: "group", metric: "total_revenue", groupBy: ["region", "country", "city"] }).success).toBe(false);
    expect(PlanSchema.safeParse({ intent: "aggregate", metric: "order_revenue", period: LAST_MONTH, compare: "period_change" }).success).toBe(true);
    expect(droppedParts(plan({ intent: "group", groupBy: ["region", "country"] }), plan({ intent: "group", groupBy: "region" }))).toEqual(["the grouping by country"]);
  });
  it("compiles the median to DuckDB's interpolating median, with values as parameters", () => {
    expect(metricSql(V3.metrics.find((m) => m.id === "median_clv")!, V3)).toBe("median(c.clv)");
    const country = V3.properties.find((p) => p.id === "country")!;
    const q = compileCustomerQuery(plan({ metric: "median_clv" }), V3, "analyst", { conditions: [{ p: country, c: { property: "country", op: "=", value: "Germany'; DROP" } }] }, { kind: "aggregate" });
    expect(q.sql).not.toContain("Germany");
    expect(Object.values(q.params)).toContain("Germany'; DROP");
  });
});

describe("executing comparisons and statistics", () => {
  let r: PipelineOutput;
  let db: AgentDb;
  let close = () => {};
  beforeAll(async () => {
    r = runPipeline();
    const agent = await openAgentDb(r.lite, r.orderFacts);
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 60_000);
  afterAll(() => close());
  const run = (p: Partial<Plan>, role: "analyst" | "steward" = "analyst") => execute(plan(p), { ontology: V3, role, engine: "deterministic", db });

  it("two groupings return both keys per row, hide small pairs and draw no chart", async () => {
    const a = await run({ intent: "group", metric: "total_revenue", groupBy: ["region", "country"] });
    expect(a.status).toBe("answered");
    expect(a.groups!.every((g) => g.keys?.length === 2 && (g.n ?? 0) >= 5)).toBe(true);
    expect(a.table!.columns.slice(0, 2)).toEqual(["Region", "Country"]);
    expect(a.chart).toBeUndefined();
    expect(a.trace.find((t) => t.step === "Chart")!.detail).toMatch(/two groupings/);
    expect(a.executed).toMatch(/Region and Country pair/);
    const steward = await run({ intent: "group", metric: "total_revenue", groupBy: ["region", "country"] }, "steward");
    expect(steward.groups!.length).toBeGreaterThanOrEqual(a.groups!.length);
  });
  it("named groups give both values and the difference", async () => {
    const a = await run({ intent: "group", metric: "average_clv", groupBy: "lifecycle_segment", only: ["Champion", "Lapsed"] });
    const avg = (s: string) => {
      const xs = r.lite.filter((p) => p.segment === s);
      return xs.reduce((t, p) => t + p.clv, 0) / xs.length;
    };
    expect(a.groups!.map((g) => g.key)).toEqual(["Champion", "Lapsed"]);
    expect(a.pair!.difference).toBeCloseTo(avg("Champion") - avg("Lapsed"), 2);
    expect(a.text).toMatch(/higher than Lapsed/);
  });
  it("the median of an even count is the mean of the two middle values", async () => {
    const rows: DataRow[] = [1, 2, 3, 10].map((clv, i) => ({ id: `K-0000${i}`, clv, segment: "Loyal" }));
    const a = await execute(plan({ metric: "median_clv" }), { ontology: V3, rows, role: "analyst", engine: "deterministic" });
    expect(a.value).toBe(2.5);
    expect(a.chart).toBeUndefined();
  });
  it("a period change states both values, the change and the percent", async () => {
    const a = await run({ metric: "order_revenue", period: LAST_MONTH, compare: "period_change" });
    const rev = (m: string) => r.orderFacts.filter((o) => o.orderMonth === m).reduce((s, o) => s + o.netEur, 0);
    expect(a.periodChange!.current).toBeCloseTo(rev("2026-10"), 1);
    expect(a.periodChange!.previous).toBeCloseTo(rev("2026-09"), 1);
    expect(a.periodChange!.previousWindow).toMatchObject({ from: "2026-09-01", to: "2026-09-30" });
    expect(a.text).toMatch(/against .* in 1 September to 30 September 2026\. A change of/);
    expect(a.chart).toBeUndefined();
  });
  it("a monthly series has every month of the window, in calendar order", async () => {
    const a = await run({ intent: "group", metric: "order_revenue", groupBy: "order_month", period: THIS_YEAR });
    expect(a.groups!.map((g) => g.key)).toEqual(Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`));
    expect(a.chart?.kind).toBe("ordered_bars");
    expect(a.chart!.rows.map((x) => x.key)).toEqual(a.groups!.map((g) => g.key));
  });
  it("months without orders show 0 and are not hidden as small groups", async () => {
    const base = { orderDate: "2026-03-03", orderMonth: "2026-03", channel: "web" as const, storeId: null, storeName: "Online", category: "tents", items: 1, totalEur: 50, discountEur: 0, status: "fulfilled" as const, netEur: 50, isFulfilled: 1, isReturned: 0, isPlaced: 1, isRepeat: 0, isReactivation: 0, country: "Netherlands", region: "Utrecht", city: "Utrecht", segment: "Loyal", loyaltyTier: null, emailConsent: true };
    const facts: OrderFact[] = Array.from({ length: 5 }, (_, i) => ({ ...base, orderId: `O${i}`, profileId: `K-0000${i}` }));
    const agent = await openAgentDb([], facts);
    try {
      const a = await execute(plan({ intent: "group", metric: "order_revenue", groupBy: "order_month", period: THIS_YEAR }), { ontology: V3, role: "analyst", engine: "deterministic", db: agentDbFor(agent.con) });
      expect(a.groups!).toHaveLength(11);
      expect(a.groups!.find((g) => g.key === "2026-03")!.value).toBe(250);
      expect(a.groups!.filter((g) => g.value === 0)).toHaveLength(10);
      expect(a.hiddenGroups).toBeUndefined();
    } finally {
      agent.close();
    }
  });
});
