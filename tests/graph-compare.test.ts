import { beforeAll, describe, expect, it } from "vitest";
import { customerGraph } from "@/lib/graph/build";
import { benchmark, similarCustomers } from "@/lib/graph/compare";
import { V1, V3 } from "@/lib/ontology/versions";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import type { Profile, ProfileLite } from "@/lib/profile/types";

const lite = (id: string, x: Partial<ProfileLite> = {}) =>
  ({ id, name: id, householdId: `H-${id}`, orders: 1, fulfilledOrders: 1, revenue: 100, aov: 100, clv: 100, recencyDays: 10, categories: [], segment: "Loyal", city: "Gent", loyaltyTier: null, ...x }) as ProfileLite;
const ALL = { segment: true, city: true, tier: true };

describe("benchmark", () => {
  const peers = Array.from({ length: 10 }, (_, i) => lite(`p${i}`, { orders: i + 1, revenue: 100, recencyDays: (i + 1) * 10 }));

  it("puts the customer next to the median of the others and says where they stand", () => {
    const me = lite("me", { orders: 9, recencyDays: 15 });
    const b = benchmark(me, [...peers, me], "customers");
    expect(b.rows.find((r) => r.label === "Orders")).toEqual({ label: "Orders", mine: "9", typical: "5,5", standing: "more than 80%" });
    expect(b.rows.find((r) => r.label === "Net revenue")?.standing).toBe("typical");
    expect(b.rows.find((r) => r.label === "Days since last order")?.standing).toBe("shorter than 90%");
  });

  it("leaves out contacts who never ordered, and refuses small groups and customers without orders", () => {
    const never = Array.from({ length: 50 }, (_, i) => lite(`n${i}`, { orders: 0, revenue: 0, recencyDays: null }));
    expect(benchmark(lite("me"), [...peers, ...never], "customers").rows[0].typical).toBe("5,5");
    expect(benchmark(lite("me"), [...peers.slice(1), ...never], "customers").rows).toEqual([]);
    expect(benchmark(lite("me", { orders: 0 }), peers, "customers").rows).toEqual([]);
  });
});

describe("similar customers", () => {
  it("counts a shared rare category more than a shared common one", () => {
    const common = Array.from({ length: 20 }, (_, i) => lite(`c${i}`, { categories: ["tents", "sleep"] }));
    const me = lite("me", { categories: ["tents", "climbing"] });
    const [first] = similarCustomers(me, [me, ...common, lite("rare", { categories: ["climbing"] }), lite("plain", { categories: ["tents"] })], ALL);
    expect(first.id).toBe("rare");
    expect(first.sharedCategories).toEqual(["climbing"]);
  });

  it("breaks ties on other shared nodes, and leaves out the household", () => {
    const me = lite("me", { categories: ["tents"], loyaltyTier: "Gold" });
    const out = similarCustomers(me, [me, lite("far", { categories: ["tents"], city: "Köln" }), lite("near", { categories: ["tents"], loyaltyTier: "Gold" }), lite("home", { categories: ["tents"], householdId: me.householdId })], ALL);
    expect(out.map((x) => x.id)).toEqual(["near", "far"]);
    expect(out[0].sharedNodes.map((x) => x.label)).toEqual(["Loyal", "Gent", "Gold member"]);
  });
});

describe("in the customer graph", () => {
  let r: PipelineOutput;
  let full: Map<string, Profile>;
  beforeAll(() => {
    r = runPipeline();
    full = new Map(r.profiles.map((p) => [p.id, p]));
  }, 60_000);

  it("benchmarks every group node and links similar customers to what they share", () => {
    const g = customerGraph(V3, full.get("K-00391")!, r.lite, full);
    for (const type of ["segment", "city", "region", "loyalty_membership", "product_category"]) expect(g.nodes.find((n) => n.type === type)?.benchmark?.rows, type).toHaveLength(4);
    expect(g.nodes.find((n) => n.type === "order")?.benchmark).toBeUndefined();
    expect(g.similar?.[0]).toMatchObject({ id: "K-00648", score: expect.closeTo(0.801, 3) });
    for (const s of g.similar!) expect(g.edges.filter((e) => e.source === s.id && e.target.startsWith("cat:"))).toHaveLength(s.sharedCategories.length);
  });

  it("only draws edges between nodes that exist, for every customer", () => {
    for (const p of r.profiles.filter((_, i) => i % 10 === 0)) {
      const g = customerGraph(V3, p, r.lite, full);
      const ids = new Set(g.nodes.map((n) => n.id));
      expect(g.edges.filter((e) => !ids.has(e.source) || !ids.has(e.target)), p.id).toEqual([]);
    }
  });

  it("has no similar customers when the ontology has no product categories", () => {
    expect(customerGraph(V1, full.get("K-00391")!, r.lite, full).similar).toEqual([]);
  });
});
