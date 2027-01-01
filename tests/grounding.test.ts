import { describe, expect, it } from "vitest";
import { execute } from "../src/lib/agent/executor";
import { unsupportedNumbers } from "../src/lib/agent/llm/shared";
import { planQuestion } from "../src/lib/agent/planner";
import type { DataRow, Plan } from "../src/lib/agent/types";
import { uncoveredSlots, validatePlan } from "../src/lib/agent/validate";
import { V3 } from "../src/lib/ontology/versions";

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });
const rows: DataRow[] = Array.from({ length: 12 }, (_, i) => ({ id: `K-${String(i + 1).padStart(5, "0")}`, name: "Ann Bee", region: i < 6 ? "Utrecht" : "Berlin", clv: 100 * i, revenue: 10 * i, segment: "Loyal" }));

describe("whole-plan validation", () => {
  it("rejects a group plan that also carries a ranking (the Mistral case)", async () => {
    const p = plan({ intent: "group", metric: "customer_count", groupBy: "region", rank: { property: "lifetime_value", order: "desc", limit: 10 } });
    expect(validatePlan(p, V3).map((x) => x.slot)).toEqual(["rank"]);
    const a = await execute(p, { ontology: V3, rows, role: "analyst", engine: "mistral" });
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/cannot use a ranking/);
  });
  it("requires an explicit metric for aggregations", async () => {
    expect(validatePlan(plan({ intent: "group", groupBy: "region" }), V3).map((x) => x.slot)).toContain("metric");
  });
  it("checks slot types against the ontology", async () => {
    expect(validatePlan(plan({ intent: "group", metric: "customer_count", groupBy: "categories_bought" }), V3)[0].message).toMatch(/not marked as groupable/);
    expect(validatePlan(plan({ metric: "customer_count", filters: [{ property: "city", op: ">", value: 3 }] }), V3).length).toBeGreaterThan(0);
    expect(validatePlan(plan({ metric: "customer_count", filters: [{ property: "city", op: "=", value: "Paris" }] }), V3)[0].message).toMatch(/not an allowed value/);
    expect(validatePlan(plan({ intent: "rank", rank: { property: "city", order: "desc", limit: 5 } }), V3)[0].message).toMatch(/not numeric/);
  });
  it("reports filled slots the executor did not apply", async () => {
    expect(uncoveredSlots(plan({ metric: "x", fields: ["age"] }), new Set(["metric"]))).toEqual(["fields"]);
  });
  it("runs top N per group and says what it computed", async () => {
    const a = await execute(plan({ intent: "top_per_group", groupBy: "region", rank: { property: "lifetime_value", order: "desc", limit: 2 } }), { ontology: V3, rows, role: "analyst", engine: "deterministic" });
    expect(a.status).toBe("answered");
    expect(a.perGroup).toEqual([
      { key: "Berlin", ids: ["K-00012", "K-00011"] },
      { key: "Utrecht", ids: ["K-00006", "K-00005"] },
    ]);
    expect(a.executed).toBe("customers in each Region, top 2 by Lifetime value (highest first)");
  });
});

describe("deterministic planner names its metric", () => {
  it("compares countries on spend, not on customer count", async () => {
    const r = planQuestion("Which country spends the most?", V3);
    expect(r.plan).toMatchObject({ intent: "top_group", metric: "total_revenue", groupBy: "country" });
  });
  it("abstains when no metric defines the aggregate", async () => {
    expect(planQuestion("What is the average age of our customers?", V3).plan).toBeNull();
  });
  it("abstains on 'best' without a measure instead of counting", async () => {
    expect(planQuestion("which customers are the best ones in what region?", V3).plan).toBeNull();
  });
  it("ranks within groups", async () => {
    expect(planQuestion("Who are the best customers in each region?", V3).plan).toMatchObject({ intent: "top_per_group", groupBy: "region", rank: { property: "lifetime_value", limit: 3 } });
  });
});

describe("language-model wording", () => {
  it("flags figures that are not in the result", async () => {
    const text = "The high_value segment already represents the top ~10 % of customers, so: Highest: Vlaams-Brabant at € 3,815.93";
    expect(unsupportedNumbers(text, ['{"rows":[["Vlaams-Brabant","€ 3.815,93"]]}'])).toEqual(["10"]);
    expect(unsupportedNumbers("Vlaams-Brabant leads at € 3,815.93 (K-00944).", ['["€ 3.815,93","K-00944"]'])).toEqual([]);
    // neighbouring numbers in a row stay separate numbers, and do not allow the glued one
    expect(unsupportedNumbers("861 sent, 326 opened", [{ rows: [["Gift guide", 861, 326, 104]] }])).toEqual([]);
    expect(unsupportedNumbers("861326104", [{ rows: [["Gift guide", 861, 326, 104]] }])).toEqual(["861326104"]);
  });
});

describe("operators", () => {
  it("parses top X% per group and a comparison", async () => {
    const r = planQuestion("Show me the difference in avg lifetime value for the top 10% customers in each region", V3);
    expect(r.plan).toMatchObject({ intent: "group", metric: "average_clv", groupBy: "region", compare: "spread", share: { property: "lifetime_value", order: "desc", percent: 10, perGroup: true } });
  });
  it("uses the property after 'by' as the measure", async () => {
    const r = planQuestion("What is the total revenue of the bottom 20% customers by lifetime value in each country?", V3);
    expect(r.plan?.share).toEqual({ property: "lifetime_value", order: "asc", percent: 20, perGroup: true });
    expect(r.plan?.metric).toBe("total_revenue");
  });
  it("rejects a per-group share without a grouping, and a comparison outside group plans", async () => {
    expect(validatePlan(plan({ metric: "customer_count", share: { property: "lifetime_value", order: "desc", percent: 10, perGroup: true } }), V3)[0].slot).toBe("share");
    expect(validatePlan(plan({ metric: "customer_count", compare: "spread" }), V3)[0].slot).toBe("compare");
  });
  it("keeps ceil(n × p%) customers per group, then compares groups", async () => {
    const a = await execute(plan({ intent: "group", metric: "average_clv", groupBy: "region", compare: "spread", share: { property: "lifetime_value", order: "desc", percent: 50, perGroup: true } }), {
      ontology: { ...V3, policies: V3.policies.filter((p) => p.kind !== "min_group_size") },
      rows,
      role: "analyst",
      engine: "deterministic",
    });
    expect(a.status).toBe("answered");
    // Utrecht clv 0..500 → top 3: 500, 400, 300; Berlin 600..1100 → 1100, 1000, 900
    expect(a.groups).toEqual([
      { key: "Berlin", value: 1000, n: 3, diff: 300 },
      { key: "Utrecht", value: 400, n: 3, diff: -300 },
    ]);
    expect(a.comparison).toEqual({ overall: 700, highest: "Berlin", lowest: "Utrecht", gap: 600 });
    expect(a.executed).toMatch(/top 50% by Lifetime value within each group/);
  });
});

describe("requirement proposals", () => {
  it("prefill a GitHub issue and store nothing", async () => {
    const { requirementIssueUrl } = await import("../src/lib/site");
    const url = new URL(requirementIssueUrl({ question: "How did revenue change last month?", ontology: "Level 3", engine: "deterministic", reason: "No time dimension", missing: ["last", "month"] }));
    expect(url.pathname).toBe("/marcopw/customer_360/issues/new");
    expect(url.searchParams.get("body")).toContain("Missing: last, month");
  });
});

describe("top N customers as an operator", () => {
  it("parses a count share and keeps rank questions as rankings", async () => {
    expect(planQuestion("What is the average lifetime value of the top 10 customers in each region?", V3).plan).toMatchObject({ intent: "group", metric: "average_clv", groupBy: "region", share: { property: "lifetime_value", order: "desc", count: 10, perGroup: true } });
    expect(planQuestion("Who are our top 5 customers by lifetime value?", V3).plan).toMatchObject({ intent: "rank", rank: { property: "lifetime_value", limit: 5 } });
  });
  it("rejects a share with both a percent and a count", async () => {
    expect(validatePlan(plan({ metric: "customer_count", share: { property: "lifetime_value", order: "desc", percent: 10, count: 5, perGroup: false } }), V3)[0].slot).toBe("share");
  });
  it("reports a repeated problem once", async () => {
    const filters = Array.from({ length: 30 }, (_, i) => ({ property: "customer_id", op: "=" as const, value: `K-0000${i % 10}` }));
    const a = await execute(plan({ intent: "group", metric: "average_clv", groupBy: "region", filters }), { ontology: V3, rows, role: "analyst", engine: "mistral" });
    expect(a.planProblems).toEqual(['"Customer ID" cannot be used as a filter.']);
    expect(a.text).toMatch(/30 problems in total, 29 repeated/);
  });
});

describe("Pareto and share of total", () => {
  it("reads 'make up 80% of revenue' as a Pareto question, not as 80% of customers", async () => {
    expect(planQuestion("How many customers make up 80% of revenue?", V3).plan).toMatchObject({ intent: "pareto", pareto: { property: "customer_revenue", percent: 80 } });
    expect(planQuestion("how many customers determine 80% of the value?", V3).plan).toMatchObject({ intent: "pareto", pareto: { property: "lifetime_value", percent: 80 } });
  });
  it("finds the fewest customers that reach the share", async () => {
    // clv 0..1100 in steps of 100 → total 6600; 80% = 5280 → 1100+1000+900+800+700+600 = 5100 < 5280, +500 = 5600 → 7 customers
    const a = await execute(plan({ intent: "pareto", pareto: { property: "lifetime_value", percent: 80 } }), { ontology: V3, rows, role: "analyst", engine: "deterministic" });
    expect(a.pareto).toMatchObject({ customers: 7, ofCustomers: 12, value: 5600, total: 6600 });
  });
  it("compares a selection with the total, and refuses it for averages", async () => {
    expect(planQuestion("what is the total revenue of champions vs the total", V3).plan).toMatchObject({ intent: "aggregate", metric: "total_revenue", compare: "share_of_total" });
    expect(validatePlan(plan({ metric: "average_clv", compare: "share_of_total" }), V3)[0].slot).toBe("compare");
  });
});
