import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { plain } from "@/lib/warehouse/guard";

let r: PipelineOutput;
let db: Awaited<ReturnType<typeof openAgentDb>>;
beforeAll(async () => {
  r = runPipeline();
  db = await openAgentDb(r.lite, r.orderFacts);
}, 60_000);
afterAll(() => db?.close());

const rows = async (sql: string) => (await db.con.runAndReadAll(sql)).getRowObjectsJS().map((x) => plain(x) as Record<string, unknown>);

describe("order facts reconcile with the profiles (R-GRAIN-2)", () => {
  it("net revenue of fulfilled orders equals the sum of profile revenue", async () => {
    const facts = r.orderFacts.reduce((s, o) => s + o.netEur, 0);
    const profiles = r.lite.reduce((s, p) => s + p.revenue, 0);
    // profiles round to cents per customer, facts per order: allow a cent per profile at most
    expect(Math.abs(facts - profiles)).toBeLessThan(0.01 * r.lite.length);
    expect(Math.abs(facts - profiles)).toBeLessThan(1);
  });
  it("non-cancelled orders equal the sum of profile orders, per customer too", async () => {
    expect(r.orderFacts.filter((o) => o.status !== "cancelled").length).toBe(r.lite.reduce((s, p) => s + p.orders, 0));
    const per = new Map<string, number>();
    for (const o of r.orderFacts) if (o.status !== "cancelled") per.set(o.profileId, (per.get(o.profileId) ?? 0) + 1);
    expect(r.lite.every((p) => (per.get(p.id) ?? 0) === p.orders)).toBe(true);
    expect(r.orderFacts.filter((o) => o.status === "fulfilled").length).toBe(r.lite.reduce((s, p) => s + p.fulfilledOrders, 0));
    expect(r.orderFacts.filter((o) => o.status === "returned").length).toBe(r.lite.reduce((s, p) => s + p.returns, 0));
  });
  it("never attributes a web or app order to a store", async () => {
    expect(r.orderFacts.filter((o) => o.channel !== "store" && o.storeId !== null)).toHaveLength(0);
    expect(r.orderFacts.filter((o) => o.channel === "store").every((o) => /^ST\d\d$/.test(String(o.storeId)))).toBe(true);
  });
  it("is deterministic for the seed", async () => {
    expect(runPipeline().orderFacts).toEqual(r.orderFacts);
  });
});

describe("agent layer in DuckDB (R-TIME-3)", () => {
  it("loads the same order facts and totals", async () => {
    const [x] = await rows("SELECT count(*) AS n, sum(net_eur) AS rev, count(*) FILTER (WHERE status <> 'cancelled') AS placed FROM marts.order_facts");
    expect(x.n).toBe(r.orderFacts.length);
    expect(x.placed).toBe(r.lite.reduce((s, p) => s + p.orders, 0));
    expect(Math.abs(Number(x.rev) - r.orderFacts.reduce((s, o) => s + o.netEur, 0))).toBeLessThan(0.001);
  });
  it("gives every role order facts without personal columns", async () => {
    for (const role of ["analyst", "marketer", "steward"]) {
      const cols = (await rows(`SELECT column_name FROM duckdb_columns() WHERE schema_name = '${role}' AND table_name = 'order_facts'`)).map((c) => c.column_name);
      expect(cols).toContain("net_eur");
      for (const pii of ["name", "email", "phone", "postcode", "age"]) expect(cols).not.toContain(pii);
    }
  });
  it("masks the analyst customer view", async () => {
    const [x] = await rows("SELECT email, age FROM analyst.customers WHERE email IS NOT NULL LIMIT 1");
    expect(String(x.email)).toContain("•••@");
    expect(x.age).toBeNull();
  });
});
