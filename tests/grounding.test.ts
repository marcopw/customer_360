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
  it("rejects a group plan that also carries a ranking (the Mistral case)", () => {
    const p = plan({ intent: "group", metric: "customer_count", groupBy: "region", rank: { property: "lifetime_value", order: "desc", limit: 10 } });
    expect(validatePlan(p, V3).map((x) => x.slot)).toEqual(["rank"]);
    const a = execute(p, { ontology: V3, rows, role: "analyst", engine: "mistral" });
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/cannot use a ranking/);
  });
  it("requires an explicit metric for aggregations", () => {
    expect(validatePlan(plan({ intent: "group", groupBy: "region" }), V3).map((x) => x.slot)).toContain("metric");
  });
  it("checks slot types against the ontology", () => {
    expect(validatePlan(plan({ intent: "group", metric: "customer_count", groupBy: "categories_bought" }), V3)[0].message).toMatch(/not marked as groupable/);
    expect(validatePlan(plan({ metric: "customer_count", filters: [{ property: "city", op: ">", value: 3 }] }), V3).length).toBeGreaterThan(0);
    expect(validatePlan(plan({ metric: "customer_count", filters: [{ property: "city", op: "=", value: "Paris" }] }), V3)[0].message).toMatch(/not an allowed value/);
    expect(validatePlan(plan({ intent: "rank", rank: { property: "city", order: "desc", limit: 5 } }), V3)[0].message).toMatch(/not numeric/);
  });
  it("reports filled slots the executor did not apply", () => {
    expect(uncoveredSlots(plan({ metric: "x", fields: ["age"] }), new Set(["metric"]))).toEqual(["fields"]);
  });
  it("runs top N per group and says what it computed", () => {
    const a = execute(plan({ intent: "top_per_group", groupBy: "region", rank: { property: "lifetime_value", order: "desc", limit: 2 } }), { ontology: V3, rows, role: "analyst", engine: "deterministic" });
    expect(a.status).toBe("answered");
    expect(a.perGroup).toEqual([
      { key: "Berlin", ids: ["K-00012", "K-00011"] },
      { key: "Utrecht", ids: ["K-00006", "K-00005"] },
    ]);
    expect(a.executed).toBe("customers in each Region, top 2 by Lifetime value (highest first)");
  });
});

describe("deterministic planner names its metric", () => {
  it("compares countries on spend, not on customer count", () => {
    const r = planQuestion("Which country spends the most?", V3);
    expect(r.plan).toMatchObject({ intent: "top_group", metric: "total_revenue", groupBy: "country" });
  });
  it("abstains when no metric defines the aggregate", () => {
    expect(planQuestion("What is the average age of our customers?", V3).plan).toBeNull();
  });
  it("abstains on 'best' without a measure instead of counting", () => {
    expect(planQuestion("which customers are the best ones in what region?", V3).plan).toBeNull();
  });
  it("ranks within groups", () => {
    expect(planQuestion("Who are the best customers in each region?", V3).plan).toMatchObject({ intent: "top_per_group", groupBy: "region", rank: { property: "lifetime_value", limit: 3 } });
  });
});

describe("language-model wording", () => {
  it("flags figures that are not in the result", () => {
    const text = "The high_value segment already represents the top ~10 % of customers, so: Highest: Vlaams-Brabant at € 3,815.93";
    expect(unsupportedNumbers(text, ['{"rows":[["Vlaams-Brabant","€ 3.815,93"]]}'])).toEqual(["10"]);
    expect(unsupportedNumbers("Vlaams-Brabant leads at € 3,815.93 (K-00944).", ['["€ 3.815,93","K-00944"]'])).toEqual([]);
  });
});
