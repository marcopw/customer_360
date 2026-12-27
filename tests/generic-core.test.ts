/** Issue #30, slice 2.0a: one measure definition, evaluated in TypeScript and compiled to SQL, and dimensions from config. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileDetect, compileWindow } from "@/lib/agent/strategy-sql";
import { compilePeriodNode } from "@/lib/agent/refute-sql";
import { KESTREL_DATASET, type DatasetConfig } from "@/lib/dataset/config";
import { AS_OF } from "@/lib/data/random";
import { runPipeline } from "@/lib/pipeline";
import type { OrderFact } from "@/lib/profile/order-facts";
import { buildWeeklyBrief } from "@/lib/strategy/brief";
import { detectNode, nodeValue, periodCounts } from "@/lib/strategy/measure";
import { buildMeasureFacts, measureOrders, measureSql, validateMeasures, type MeasureDef } from "@/lib/strategy/measures";
import { buildTreeArtifact, computable, treeOrder } from "@/lib/strategy/tree";
import type { StrategyModel } from "@/lib/strategy/types";
import { validateStrategy } from "@/lib/strategy/validate";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const r = runPipeline();
const asOf = AS_OF.toISOString().slice(0, 10);
type Db = ReturnType<typeof agentDbFor>;
let agent: Awaited<ReturnType<typeof openAgentDb>>;
let db: Db;
beforeAll(async () => {
  agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
  db = agentDbFor(agent.con);
});
afterAll(() => agent.close());

const sqlValue = async (q: { sql: string; params: Record<string, string | number | boolean> }) => Number((await db.query(q.sql, q.params, "analyst"))[0]?.value ?? 0);
const ids = (m: StrategyModel) => treeOrder(m).map((o) => o.id).filter((id) => computable(m.nodes.find((n) => n.id === id)!, m));
const COUNTRIES = [undefined, "Netherlands", "Belgium", "Germany"];

describe("measures as data", () => {
  it("the shipped model and its measures are valid", () => {
    expect(validateMeasures(DEFAULT_STRATEGY.measures)).toEqual([]);
    expect(validateStrategy(DEFAULT_STRATEGY)).toEqual([]);
  });

  it("TypeScript and compiled SQL agree for every node, country and window", async () => {
    const windows = [
      ["2026-11-02", "2026-11-23"],
      ["2026-04-06", "2026-05-25"],
    ];
    for (const id of ids(DEFAULT_STRATEGY))
      for (const country of COUNTRIES)
        for (const [from, to] of windows) {
          const ts = nodeValue(id, periodCounts(r.measureFacts, r.orderFacts, from, to, country), DEFAULT_STRATEGY);
          const sql = await sqlValue(compileWindow("analyst", id, from, to, country));
          expect(sql, `${id} ${country ?? "All"} ${from}`).toBeCloseTo(ts, 6);
        }
  });

  it("weekly detect and calendar-date periods agree with SQL", async () => {
    for (const id of ids(DEFAULT_STRATEGY))
      for (const country of COUNTRIES) {
        const d = detectNode(r.measureFacts, id, "2026-11-23", "2026-11-29", country)!;
        const row = (await db.query(compileDetect("analyst", id, "2026-11-23", "2026-09-28", country).sql, compileDetect("analyst", id, "2026-11-23", "2026-09-28", country).params, "analyst"))[0];
        expect(Number(row.value), `${id} ${country ?? "All"}`).toBeCloseTo(d.value, 6);
        const rows = r.orderFacts.filter((o) => o.orderDate >= "2026-09-01" && o.orderDate <= "2026-10-31" && (!country || o.country === country));
        const ts = nodeValue(id, measureOrders(rows, DEFAULT_STRATEGY.measures), DEFAULT_STRATEGY);
        expect(await sqlValue(compilePeriodNode("analyst", id, "2026-09-01", "2026-10-31", country)), `${id} period`).toBeCloseTo(ts, 6);
      }
  });

  it("a new measure and node show numbers without code changes, in TypeScript and SQL", async () => {
    const returned: MeasureDef = { id: "returned_orders", label: "Returned orders", unit: "count", agg: "count", where: ["isPlaced", "isReturned"] };
    const model: StrategyModel = {
      ...DEFAULT_STRATEGY,
      measures: [...DEFAULT_STRATEGY.measures, returned],
      nodes: [...DEFAULT_STRATEGY.nodes, { id: "returned_orders", label: "Returned orders", description: "Orders sent back.", unit: "count", grain: "week_country_segment", binding: "returned_orders", formula: null, driverOf: "placed_orders", normalRange: { method: "trailing_weeks", weeks: 8 }, owner: "Operations" }],
    };
    expect(validateStrategy(model)).toEqual([]);
    const facts = buildMeasureFacts(r.orderFacts, model.measures);
    const tree = buildTreeArtifact(facts, r.orderFacts, model, r.eventCalendar, asOf);
    const box = tree.snapshots.find((s) => s.scope === "All" && s.weeks === 13 && s.compare === "last_year")!.boxes.find((b) => b.id === "returned_orders")!;
    expect(box.planned).toBe(false);
    expect(box.value).toBeGreaterThan(0);
    const snap = tree.snapshots.find((s) => s.scope === "All" && s.weeks === 13)!;
    expect(await sqlValue(compileWindow("analyst", "returned_orders", snap.from, snap.to, undefined, model))).toBeCloseTo(box.value, 6);
    expect(measureSql("returned_orders", model.measures)).toBe("count(*) FILTER (WHERE is_placed = 1 AND is_returned = 1)");
  });

  it("rejects a binding to a measure that does not exist, and a circular ratio", () => {
    const bad: StrategyModel = { ...DEFAULT_STRATEGY, nodes: DEFAULT_STRATEGY.nodes.map((n) => (n.id === "repeat_orders" ? { ...n, binding: "nope" } : n)) };
    expect(validateStrategy(bad)).toContain("repeat_orders binds unknown measure nope");
    const loop: MeasureDef[] = [
      { id: "a", label: "a", unit: "ratio", agg: "ratio", num: "b", den: "b" },
      { id: "b", label: "b", unit: "ratio", agg: "ratio", num: "a", den: "a" },
    ];
    expect(validateMeasures(loop).some((i) => i.includes("circular"))).toBe(true);
  });
});

describe("dimensions from config", () => {
  // Same orders, relabelled: Germany is "Deutschland" in the data and Belgian orders now come from a fourth country, Austria.
  const relabel = (o: OrderFact): OrderFact => ({ ...o, country: o.country === "Germany" ? "Deutschland" : o.country === "Belgium" ? "Österreich" : o.country });
  const orders = r.orderFacts.map(relabel);
  const dataset: DatasetConfig = {
    ...KESTREL_DATASET,
    id: "relabelled",
    countries: [
      { code: "NL", name: "Netherlands" },
      { code: "BE", name: "Belgium" },
      { code: "DE", name: "Deutschland" },
      { code: "AT", name: "Österreich" },
    ],
  };
  const facts = buildMeasureFacts(orders, DEFAULT_STRATEGY.measures);

  it("builds the tree for every configured country, with numbers that follow the data", () => {
    const base = buildTreeArtifact(r.measureFacts, r.orderFacts, DEFAULT_STRATEGY, r.eventCalendar, asOf);
    const tree = buildTreeArtifact(facts, orders, DEFAULT_STRATEGY, r.eventCalendar, asOf, dataset);
    expect(tree.countries.map((c) => c.code)).toEqual(["NL", "BE", "DE", "AT"]);
    const box = (t: typeof tree, scope: string) => t.snapshots.find((s) => s.scope === scope && s.weeks === 8 && s.compare === "last_year")!.boxes.find((b) => b.id === "net_revenue")!.value;
    expect(box(tree, "AT")).toBeCloseTo(box(base, "BE"), 6);
    expect(box(tree, "DE")).toBeCloseTo(box(base, "DE"), 6);
    expect(box(tree, "BE")).toBe(0);
    expect(box(tree, "All")).toBeCloseTo(box(base, "All"), 6);
    expect(tree.splits[0].rows.map((x) => x.country)).toEqual(["NL", "BE", "DE", "AT"]);
  });

  it("the weekly brief checks every configured country", () => {
    const brief = buildWeeklyBrief(facts, DEFAULT_STRATEGY, asOf, [], dataset);
    expect(brief.checks).toBe(ids(DEFAULT_STRATEGY).length * 5);
  });
});
