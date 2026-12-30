import { describe, expect, it } from "vitest";
import { orderCountMismatch } from "../src/lib/agent/llm/shared";
import { planQuestion } from "../src/lib/agent/planner";
import type { Plan } from "../src/lib/agent/types";
import { V3 } from "../src/lib/ontology/versions";

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });

describe("question-to-plan coverage (R-FID-1)", () => {
  it("never answers revenue by region alone when the question also names country", async () => {
    const r = planQuestion("Show revenue by region and country", V3);
    if (r.plan) expect(r.plan.groupBy).not.toBe("region");
    else expect(r.unplanned).toContain("country");
  });
  it("abstains on a property the plan has no place for, instead of counting everyone", async () => {
    const r = planQuestion("How many customers have email consent?", V3);
    expect(r.plan).toBeNull();
    expect(r.unplanned).toContain("email consent");
    expect(r.reason).toMatch(/asks for more than this plan can hold/);
  });
  it("lets a relation word that only connects other words through", async () => {
    expect(planQuestion("How many customers live in Eindhoven?", V3).plan).toMatchObject({ metric: "customer_count", filters: [{ property: "city", value: "Eindhoven" }] });
  });
  it("keeps the customer count for questions about customers", async () => {
    expect(planQuestion("How many customers do we have?", V3).plan).toMatchObject({ intent: "aggregate", metric: "customer_count" });
  });
});

describe("a named measure is never a customer count (R-FID-2)", () => {
  for (const q of ["How many orders were placed in Germany?", "How many fulfilled orders do we have?"])
    it(q, async () => {
      const r = planQuestion(q, V3);
      expect(r.plan?.metric).not.toBe("customer_count");
    });
  it("uses the order metrics once they exist (R-MET-1, R-MET-2)", async () => {
    expect(planQuestion("How many orders were placed in Germany?", V3).plan).toMatchObject({ metric: "orders_placed", filters: [{ property: "country", value: "Germany" }] });
    expect(planQuestion("How many fulfilled orders do we have?", V3).plan).toMatchObject({ metric: "fulfilled_orders" });
    expect(planQuestion("How many orders were returned?", V3).plan).toMatchObject({ metric: "returned_orders" });
    expect(planQuestion("What is the return rate?", V3).plan).toMatchObject({ metric: "return_rate" });
  });
  it("keeps a total named in a comparison as a filter on customers", async () => {
    expect(planQuestion("How many customers placed more than 5 orders?", V3).plan).toMatchObject({ metric: "customer_count", filters: [{ property: "order_count", op: ">", value: 5 }] });
  });
  it("still counts tickets with the ticket metric", async () => {
    expect(planQuestion("How many support tickets have customers raised?", V3).plan).toMatchObject({ metric: "tickets_raised" });
  });
});

describe("singular rank means one row (R-FID-3)", () => {
  it("ranks one customer for a singular question", async () => {
    expect(planQuestion("Who is our most valuable customer in Amsterdam?", V3).plan).toMatchObject({ intent: "rank", rank: { property: "lifetime_value", limit: 1 }, filters: [{ property: "city", value: "Amsterdam" }] });
    expect(planQuestion("Who is our best customer?", V3).plan?.rank?.limit).toBe(1);
  });
  it("keeps the default for plural questions and a named number wins", async () => {
    expect(planQuestion("Who are our best customers?", V3).plan?.rank?.limit).toBe(10);
    expect(planQuestion("Who are our top 5 customers by lifetime value?", V3).plan?.rank?.limit).toBe(5);
  });
});

describe("model plans get the order-count check (R-FID-5)", () => {
  it("refuses a customer count for an order-count question", async () => {
    expect(orderCountMismatch("How many orders were placed in Germany?", plan({ metric: "customer_count", filters: [{ property: "country", op: "=", value: "Germany" }] }), V3)).toMatch(/counts orders/);
    expect(orderCountMismatch("What is the number of purchases?", plan({ metric: "customer_count" }), V3)).toMatch(/counts orders/);
  });
  it("lets questions that count customers through", async () => {
    expect(orderCountMismatch("How many customers placed more than 5 orders?", plan({ metric: "customer_count" }), V3)).toBeNull();
    expect(orderCountMismatch("How many orders were placed?", plan({ metric: "total_revenue" }), V3)).toBeNull();
  });
});

describe("ratios over nothing (R-MET-4)", () => {
  it("abstains instead of returning a 0% return rate when there are no orders", async () => {
    const { execute } = await import("../src/lib/agent/executor");
    const rows = [{ id: "K-00001", orders: 0, returns: 0, country: "Germany" }];
    const a = await execute(plan({ metric: "return_rate" }), { ontology: V3, rows, role: "analyst", engine: "deterministic" });
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/undefined/);
  });
});
