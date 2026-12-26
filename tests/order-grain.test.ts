import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "@/lib/agent/executor";
import { planQuestion } from "@/lib/agent/planner";
import { compileOrderQuery } from "@/lib/agent/sql";
import type { AgentDb, Plan } from "@/lib/agent/types";
import { validatePlan } from "@/lib/agent/validate";
import { V3 } from "@/lib/ontology/versions";
import type { OrderFact } from "@/lib/profile/order-facts";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { agentDbFor } from "@/lib/warehouse/agent-db";

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });
const LAST_MONTH = { from: "2026-10-01", to: "2026-10-31", label: "last month" };

describe("planner: order grain (R-GRAIN-3, R-GRAIN-4, R-TIME-2)", () => {
  it("revenue last month is order revenue in the calendar window", () => {
    expect(planQuestion("What is total revenue last month?", V3).plan).toMatchObject({ intent: "aggregate", metric: "order_revenue", period: LAST_MONTH });
  });
  it("revenue by channel groups order revenue by channel", () => {
    expect(planQuestion("Show revenue by channel", V3).plan).toMatchObject({ intent: "group", metric: "order_revenue", groupBy: "order_channel" });
  });
  it("revenue from tents is the revenue of tent orders", () => {
    expect(planQuestion("What is revenue from tents?", V3).plan).toMatchObject({ metric: "order_revenue", filters: [{ property: "order_category", op: "=", value: "tents" }] });
    expect(planQuestion("What is tent revenue?", V3).plan).toMatchObject({ metric: "order_revenue", filters: [{ property: "order_category", value: "tents" }] });
  });
  it("customers who bought tents stays a customer question", () => {
    expect(planQuestion("How many customers bought tents?", V3).plan).toMatchObject({ metric: "customer_count", filters: [{ property: "categories_bought", op: "contains", value: "tents" }] });
    expect(planQuestion("What is the total revenue from customers who bought tents?", V3).plan).toMatchObject({ metric: "total_revenue", filters: [{ property: "categories_bought" }] });
  });
  it("which store is a store ranking, not a channel filter", () => {
    expect(planQuestion("Which store has the most revenue?", V3).plan).toMatchObject({ intent: "top_group", metric: "order_revenue", groupBy: "order_store" });
    expect(planQuestion("What is in-store revenue?", V3).plan).toMatchObject({ metric: "order_revenue", filters: [{ property: "order_channel", value: "store" }] });
  });
  it("named order measures keep their status", () => {
    expect(planQuestion("How many fulfilled orders last month?", V3).plan).toMatchObject({ metric: "orders", filters: [{ property: "order_status", value: "fulfilled" }], period: LAST_MONTH });
    expect(planQuestion("How many cancelled orders do we have?", V3).plan).toMatchObject({ metric: "orders", filters: [{ property: "order_status", value: "cancelled" }] });
  });
  it("keeps revenue on the customer grain when no order cue is named", () => {
    expect(planQuestion("What is our total revenue?", V3).plan).toMatchObject({ metric: "total_revenue" });
    expect(planQuestion("Show revenue by region", V3).plan).toMatchObject({ metric: "total_revenue", groupBy: "region" });
  });
  it("abstains on a period applied to a current attribute, naming the period", () => {
    const r = planQuestion("How many lapsed customers last month?", V3);
    expect(r.plan).toBeNull();
    expect(r.reason).toMatch(/current attribute/);
    expect(r.unknown).toContain("last month");
  });
  it("abstains on windows nobody agreed on", () => {
    expect(planQuestion("What was revenue in the last 45 days?", V3).unknown).toEqual(["last 45 days"]);
    expect(planQuestion("What was revenue last quarter?", V3).plan).toBeNull();
  });
  it("still abstains on a store that does not exist", () => {
    expect(planQuestion("What was revenue from the Paris store?", V3).plan).toBeNull();
  });
});

describe("plan contract for order grain", () => {
  it("rejects a period on a customer metric and names the order metric", () => {
    expect(validatePlan(plan({ metric: "total_revenue", period: LAST_MONTH }), V3)[0].message).toMatch(/order_revenue/);
  });
  it("rejects a window that is not the agreed one", () => {
    expect(validatePlan(plan({ metric: "order_revenue", period: { from: "2026-10-01", to: "2026-10-15", label: "last month" } }), V3)[0].message).toMatch(/not 2026-10-01 to 2026-10-15/);
    expect(validatePlan(plan({ metric: "order_revenue", period: { from: "2026-07-01", to: "2026-09-30", label: "last quarter" } }), V3)[0].message).toMatch(/not an agreed period/);
  });
  it("rejects order properties under a customer metric", () => {
    expect(validatePlan(plan({ intent: "group", metric: "total_revenue", groupBy: "order_channel" }), V3)[0].message).toMatch(/order grain.*order_revenue/);
  });
  it("only aggregates, groups and picks top groups over orders", () => {
    expect(validatePlan(plan({ intent: "rank", metric: "order_revenue", rank: { property: "lifetime_value", order: "desc", limit: 5 } }), V3).some((p) => /computed over orders/.test(p.message))).toBe(true);
  });
});

describe("SQL compiler (R-SQL-1, R-SQL-5)", () => {
  it("binds every value as a parameter and reads only the role's views", () => {
    const q = compileOrderQuery(plan({ metric: "order_revenue", filters: [{ property: "order_category", op: "=", value: "tents'; DROP TABLE x; --" }], period: LAST_MONTH }), V3, "analyst", {
      conditions: [{ p: V3.properties.find((p) => p.id === "order_category")!, c: { property: "order_category", op: "=", value: "tents'; DROP TABLE x; --" } }],
      groupBy: [],
      period: true,
    });
    expect(q.sql).not.toContain("DROP");
    expect(q.sql).not.toContain("tents");
    expect(Object.values(q.params)).toContain("tents'; DROP TABLE x; --");
    expect(q.sql).toMatch(/FROM analyst\.order_facts f/);
    expect(q.sql).not.toMatch(/marts\.|core\.|steward\./);
  });
  it("joins the role's customer view only for customer attributes", () => {
    const country = V3.properties.find((p) => p.id === "country")!;
    const q = compileOrderQuery(plan({ intent: "group", metric: "order_revenue", groupBy: "country" }), V3, "marketer", { conditions: [], groupBy: [country], period: false });
    expect(q.sql).toMatch(/JOIN marketer\.customers c ON c\.id = f\.profile_id/);
  });
});

describe("executing order plans in DuckDB", () => {
  let r: PipelineOutput;
  let db: AgentDb & { statements: string[] };
  let close = () => {};
  beforeAll(async () => {
    r = runPipeline();
    const agent = await openAgentDb(r.lite, r.orderFacts);
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 60_000);
  afterAll(() => close());
  const run = (p: Partial<Plan>, role: "analyst" | "steward" = "analyst") => execute(plan(p), { ontology: V3, rows: [], role, engine: "mistral", db });

  it("unfiltered order revenue and orders reconcile with the profile totals (R-GRAIN-2)", async () => {
    const rev = await run({ metric: "order_revenue" });
    expect(Math.abs(rev.value! - r.lite.reduce((s, p) => s + p.revenue, 0))).toBeLessThan(1);
    const orders = await run({ metric: "orders" });
    expect(orders.value).toBe(r.lite.reduce((s, p) => s + p.orders, 0));
    expect(orders.executed).toMatch(/excluding cancelled orders/);
  });
  it("names the window, the metric and the grouping in the answer (R-UX-2)", async () => {
    const a = await run({ intent: "group", metric: "order_revenue", groupBy: "order_channel", period: LAST_MONTH });
    expect(a.status).toBe("answered");
    expect(a.text).toMatch(/Order revenue last month \(1 October to 31 October 2026\) by channel/);
    expect(a.executed).toMatch(/last month/);
  });
  it("revenue by channel carries no personal fields (G3)", async () => {
    const a = await run({ intent: "group", metric: "order_revenue", groupBy: "order_channel" });
    expect(JSON.stringify({ groups: a.groups, table: a.table, chart: a.chart })).not.toMatch(/@|K-\d{5}/);
    expect(a.personal).toBeUndefined();
  });
  it("never lets web and app orders win a store ranking", async () => {
    const a = await run({ intent: "top_group", metric: "order_revenue", groupBy: "order_store" });
    expect(a.label).not.toBe("Online");
    expect(a.groups!.find((g) => g.key === "Online")!.value).toBeGreaterThan(a.value!);
    expect(a.chart?.rows.at(-1)).toMatchObject({ key: "Online", muted: true });
  });
  it("runs every statement through the role guard", async () => {
    await expect(db.query("SELECT * FROM steward.order_facts", {}, "analyst")).rejects.toThrow(/cannot read the steward schema/);
    await expect(db.query("SELECT * FROM marts.order_facts", {}, "marketer")).rejects.toThrow(/cannot read the marts schema/);
    expect(db.statements.every((s) => !/marts\.|core\./.test(s))).toBe(true);
  });
});

describe("minimum group size on order breakdowns", () => {
  it("hides a store whose orders come from fewer than 5 customers, for analysts only", async () => {
    const base = { orderDate: "2026-10-03", orderMonth: "2026-10", channel: "store" as const, storeId: "ST01", category: "tents", items: 1, totalEur: 100, discountEur: 0, status: "fulfilled" as const, netEur: 100, isFulfilled: 1, isReturned: 0, isPlaced: 1, isRepeat: 0, isReactivation: 0, country: "Netherlands", region: "Utrecht", city: "Utrecht", segment: "Loyal", loyaltyTier: null, emailConsent: true };
    const facts: OrderFact[] = [
      ...Array.from({ length: 6 }, (_, i) => ({ ...base, orderId: `O${i}`, profileId: `K-0000${i}`, storeName: "Kestrel Utrecht" })),
      ...Array.from({ length: 6 }, (_, i) => ({ ...base, orderId: `P${i}`, profileId: "K-00009", storeName: "Kestrel Gent" })),
    ];
    const agent = await openAgentDb([{ id: "K-00009" }], facts);
    try {
      const db = agentDbFor(agent.con);
      const p = plan({ intent: "group", metric: "order_revenue", groupBy: "order_store" });
      const analyst = await execute(p, { ontology: V3, rows: [], role: "analyst", engine: "deterministic", db });
      expect(analyst.groups!.map((g) => g.key)).toEqual(["Kestrel Utrecht"]);
      expect(analyst.hiddenGroups).toBe(1);
      expect(analyst.policies).toContain("min_group_size");
      expect(JSON.stringify(analyst.table)).not.toContain("Gent");
      const steward = await execute(p, { ontology: V3, rows: [], role: "steward", engine: "deterministic", db });
      expect(steward.groups!.map((g) => g.key).sort()).toEqual(["Kestrel Gent", "Kestrel Utrecht"]);
    } finally {
      agent.close();
    }
  });
});
