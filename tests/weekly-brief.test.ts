import { describe, expect, it } from "vitest";
import { AS_OF } from "@/lib/data/random";
import { OUTAGE_FROM, OUTAGE_TO } from "@/lib/data/causal";
import { runPipeline } from "@/lib/pipeline";
import { BRIEF_MAX, buildWeeklyBrief } from "@/lib/strategy/brief";
import { detectNode } from "@/lib/strategy/measure";
import { COUNTRY_NAME } from "@/lib/strategy/tree";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

const r = runPipeline();
const asOf = AS_OF.toISOString().slice(0, 10);
const brief = buildWeeklyBrief(r.measureFacts, DEFAULT_STRATEGY, asOf, r.sourceDailyVolume);

describe("weekly brief", () => {
  it("covers the last complete week and every computable box in every scope", () => {
    expect(brief.week).toBe("2026-11-23");
    expect(brief.weekEnd).toBe("2026-11-29");
    expect(brief.checks).toBe(8 * 4);
  });

  it("shows at most three exceptions, largest deviation first", () => {
    expect(brief.items.length).toBeGreaterThan(0);
    expect(brief.items.length).toBeLessThanOrEqual(BRIEF_MAX);
    const z = brief.items.map((i) => Math.abs(i.z));
    expect([...z].sort((a, b) => b - a)).toEqual(z);
  });

  it("only lists boxes that detect puts outside their range, one item per box", () => {
    for (const i of brief.items) {
      const d = detectNode(r.measureFacts, i.nodeId!, brief.week, brief.weekEnd, i.scope === "All" ? undefined : COUNTRY_NAME[i.scope])!;
      expect(d.outside).toBe(true);
      expect(i.value).toBeCloseTo(d.value, 6);
    }
    expect(new Set(brief.items.map((i) => i.nodeId)).size).toBe(brief.items.length);
  });

  it("prefers the whole company over a country when both are outside", () => {
    // Black Friday week: placed orders are up everywhere.
    const placed = brief.items.find((i) => i.nodeId === "placed_orders")!;
    expect(placed.scope).toBe("All");
    expect([...placed.alsoIn].sort()).toEqual(["BE", "DE", "NL"]);
  });

  it("puts a feed gap first in the outage week", () => {
    const b = buildWeeklyBrief(r.measureFacts, DEFAULT_STRATEGY, "2026-06-15", r.sourceDailyVolume);
    expect(b.week).toBe("2026-06-08");
    expect(b.items[0].kind).toBe("data_quality");
    expect(b.items[0].gapDays).toEqual(["2026-06-08", "2026-06-09", "2026-06-10"].filter((d) => d >= OUTAGE_FROM && d <= OUTAGE_TO));
    expect(b.items.length).toBeLessThanOrEqual(BRIEF_MAX);
  });

  it("is empty when nothing is outside its range", () => {
    const model = { ...DEFAULT_STRATEGY, nodes: DEFAULT_STRATEGY.nodes.filter((n) => n.id === "net_revenue"), levers: [] };
    const quiet = buildWeeklyBrief(r.measureFacts, model, "2026-10-05", []); // a week without a sale
    expect(quiet.checks).toBe(4);
    expect(quiet.items).toEqual([]);
  });
});
