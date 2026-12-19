import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideChart, MAX_BARS, TRUNCATED_BARS } from "@/lib/agent/chart-spec";
import { execute } from "@/lib/agent/executor";
import { answerDeterministic } from "@/lib/agent/planner";
import type { AgentAnswer, AgentDb, DataRow, Plan } from "@/lib/agent/types";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { buildGoldenSet, type GoldenQuestion } from "@/lib/evals/golden";
import { V3 } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });
const REGIONS = ["Utrecht", "Berlin", "Flanders", "Bavaria"];
const TIERS = ["Bronze", "Gold", "Silver"];
// 40 customers: 10 per region, value rising with the id, so regions differ clearly
const rows: DataRow[] = Array.from({ length: 40 }, (_, i) => ({
  id: `K-${String(i + 1).padStart(5, "0")}`,
  name: "Ann Bee",
  email: "ann@example.com",
  region: REGIONS[i % 4],
  city: `City ${i}`,
  loyaltyTier: TIERS[i % 3],
  clv: 100 * (i % 4) + i,
  revenue: 10 * (i % 4) + i,
  churnRisk: 0.1 + (i % 3) * 0.1,
  segment: "Loyal",
}));
const run = (p: Partial<Plan>, data = rows, engine: AgentAnswer["engine"] = "deterministic") => execute(plan(p), { ontology: V3, rows: data, role: "analyst", engine });
const reason = (a: AgentAnswer) => decideChart(a.plan!, a, V3).reason;

describe("chart choice follows the analysis", () => {
  it("draws no chart for a single number", async () => {
    const a = await run({ metric: "total_revenue" });
    expect(a.chart).toBeUndefined();
    expect(reason(a)).toBe("single_value");
    expect(a.trace.at(-1)).toEqual({ step: "Chart", detail: expect.stringMatching(/^None: a single number/) });
  });
  it("draws ranked bars for a group, sorted high to low, with group sizes", async () => {
    const a = await run({ intent: "group", metric: "total_revenue", groupBy: "region" });
    expect(a.chart?.kind).toBe("ranked_bars");
    const vals = a.chart!.rows.map((r) => r.value);
    expect(vals).toEqual([...vals].sort((x, y) => y - x));
    expect(a.chart!.rows.every((r) => r.n === 10)).toBe(true);
    expect(a.chart!.highlight).toBeUndefined();
  });
  it("highlights only the winner for the highest group", async () => {
    const a = await run({ intent: "top_group", metric: "total_revenue", groupBy: "region" });
    expect(a.chart?.highlight).toEqual([a.label]);
  });
  it("keeps the natural order of an ordered property", async () => {
    const a = await run({ intent: "group", metric: "average_churn_risk", groupBy: "loyalty_tier" });
    expect(a.chart?.kind).toBe("ordered_bars");
    expect(a.chart!.rows.map((r) => r.key)).toEqual(["Gold", "Silver", "Bronze"]);
  });
  it("draws deviation dots around the overall value for a comparison", async () => {
    const a = await run({ intent: "group", metric: "average_clv", groupBy: "region", compare: "spread" });
    expect(a.chart?.kind).toBe("deviation_dots");
    expect(a.chart!.reference?.value).toBe(a.comparison!.overall);
    expect(a.chart!.highlight).toEqual([a.comparison!.highest, a.comparison!.lowest]);
  });
  it("draws a concentration curve for a Pareto question, from 0 to 100%", async () => {
    const a = await run({ intent: "pareto", pareto: { property: "customer_revenue", percent: 80 } });
    expect(a.chart?.kind).toBe("concentration_curve");
    const pts = a.chart!.points!;
    expect(pts).toHaveLength(101);
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[100].y).toBeCloseTo(1, 4);
    expect(pts.every((p, i) => i === 0 || p.y >= pts[i - 1].y)).toBe(true);
    expect(a.chart!.marker!.x).toBe(a.pareto!.customerShare);
  });
  it("draws a part-of-whole bar for a share of the total", async () => {
    const a = await run({ metric: "total_revenue", filters: [{ property: "region", op: "=", value: "Utrecht" }], compare: "share_of_total" });
    expect(a.chart?.kind).toBe("part_of_whole");
    expect(a.chart!.rows[0].value + a.chart!.rows[1].value).toBeCloseTo(a.shareOfTotal!.total, 2);
  });
});

describe("charts are suppressed when they add nothing", () => {
  it("never charts a refusal or an abstention", async () => {
    const a = await run({ intent: "group", metric: "customer_count", groupBy: "region", rank: { property: "lifetime_value", order: "desc", limit: 3 } });
    expect(a.status).not.toBe("answered");
    expect(a.chart).toBeUndefined();
  });
  it("leaves lists, lookups and rankings to the table", async () => {
    expect(reason(await run({ intent: "list", filters: [{ property: "region", op: "=", value: "Utrecht" }] }))).toBe("table_is_answer");
    expect(reason(await run({ intent: "rank", rank: { property: "lifetime_value", order: "desc", limit: 5 } }))).toBe("no_chart_kind");
  });
  it("skips fewer than three groups", async () => {
    const two = rows.filter((r) => r.region === "Utrecht" || r.region === "Berlin");
    expect(reason(await run({ intent: "group", metric: "total_revenue", groupBy: "region" }, two))).toBe("too_few_points");
  });
  it("skips groups that are level", async () => {
    const level = rows.map((r) => ({ ...r, revenue: 50 }));
    expect(reason(await run({ intent: "group", metric: "total_revenue", groupBy: "region" }, level))).toBe("no_variation");
  });
  it("skips a share under 1%", async () => {
    const tiny = rows.map((r) => ({ ...r, revenue: r.region === "Utrecht" ? 0.01 : 1000 }));
    const a = await run({ metric: "total_revenue", filters: [{ property: "region", op: "=", value: "Utrecht" }], compare: "share_of_total" }, tiny);
    expect(reason(a)).toBe("kind_rule_failed");
  });
  it("states truncation, and only sums the rest for additive metrics", async () => {
    const many: DataRow[] = Array.from({ length: 30 * 5 }, (_, i) => ({ ...rows[0], id: `K-${String(i + 1).padStart(5, "0")}`, city: `Town ${i % 30}`, revenue: i }));
    const o = { ...V3, properties: V3.properties.map((p) => (p.id === "city" ? { ...p, values: undefined } : p)) };
    const sum = await execute(plan({ intent: "group", metric: "total_revenue", groupBy: "city" }), { ontology: o, rows: many, role: "analyst", engine: "deterministic" });
    expect(30).toBeGreaterThan(MAX_BARS);
    expect(sum.chart!.rows).toHaveLength(TRUNCATED_BARS + 1);
    expect(sum.chart!.rows.at(-1)!.label).toBe("All other cities");
    expect(sum.chart!.notes[0]).toMatch(/top 15 of 30 cities/);
    const avg = await execute(plan({ intent: "group", metric: "average_clv", groupBy: "city" }), { ontology: o, rows: many.map((r, i) => ({ ...r, clv: i })), role: "analyst", engine: "deterministic" });
    expect(avg.chart!.rows).toHaveLength(TRUNCATED_BARS);
  });
  it("puts the Unknown group last, muted and never highlighted", async () => {
    const withUnknown = rows.map((r, i) => (i < 8 ? { ...r, region: null, revenue: 10_000 } : r));
    const a = await run({ intent: "top_group", metric: "total_revenue", groupBy: "region" }, withUnknown);
    const last = a.chart!.rows.at(-1)!;
    expect(last.key).toBe("Unknown");
    expect(last.muted).toBe(true);
    expect(a.chart!.highlight).not.toContain("Unknown");
  });
});

describe("chart invariants over every golden question", () => {
  let golden: GoldenQuestion[];
  let data: DataRow[];
  let db: AgentDb;
  let close = () => {};
  beforeAll(async () => {
    const { lite, orderFacts } = runPipeline();
    data = lite as unknown as DataRow[];
    golden = buildGoldenSet(lite, orderFacts);
    const agent = await openAgentDb(lite, orderFacts);
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 60_000);
  afterAll(() => close());

  it("matches the expected chart for every golden question", async () => {
    const wrong = (await Promise.all(golden.map(async (q) => ({ q, got: (await answerDeterministic(q.question, V3, data, "analyst", db)).chart?.kind ?? "none" }))))
      .filter(({ q, got }) => q.chart !== got)
      .map(({ q, got }) => `${q.id}: expected ${q.chart}, got ${got}`);
    expect(wrong).toEqual([]);
  });

  it("copies every value from the answer, shows no personal data, and is the same on every engine", async () => {
    for (const q of golden) {
      for (const role of ["analyst", "steward"] as const) {
        const a = await answerDeterministic(q.question, V3, data, role, db);
        if (!a.chart) continue;
        expect(a.status).toBe("answered");
        const known = new Set([...(a.groups ?? []).map((g) => g.value), a.comparison?.overall, a.shareOfTotal?.value]);
        if (a.chart.kind === "ranked_bars" || a.chart.kind === "ordered_bars" || a.chart.kind === "deviation_dots")
          for (const r of a.chart.rows.filter((x) => x.key !== "__rest")) expect(known.has(r.value)).toBe(true);
        const json = JSON.stringify(a.chart);
        expect(json).not.toMatch(/@|\[\[personal_/);
        for (const v of a.personal ?? []) expect(json).not.toContain(v);
        expect(json.length).toBeLessThan(10_000);
        const viaModel = await execute(a.plan!, { ontology: V3, rows: data, role, engine: "mistral", db });
        expect(viaModel.chart).toEqual(a.chart);
      }
    }
  });
});

describe("an empty Unknown group", () => {
  it("is left out of the chart with a note, and stays in the table", async () => {
    const withEmpty = rows.map((r, i) => (i < 8 ? { ...r, region: null, revenue: 0 } : r));
    const a = await run({ intent: "group", metric: "total_revenue", groupBy: "region" }, withEmpty);
    expect(a.chart!.rows.map((r) => r.key)).not.toContain("Unknown");
    expect(a.chart!.notes.join(" ")).toMatch(/Customers without a region \(8\) have €\s0/);
    expect(a.table!.rows.map((r) => r[0])).toContain("Unknown");
  });
});
