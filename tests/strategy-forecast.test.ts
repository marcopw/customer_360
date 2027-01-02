/** ADR 0056: the forecast, its replay, and accepting a gap. */
import { describe, expect, it } from "vitest";
import { AS_OF } from "@/lib/data/random";
import { runPipeline } from "@/lib/pipeline";
import { addMonths } from "@/lib/strategy/dates";
import type { KeyValue } from "@/lib/strategy/drafts";
import { buildForecast } from "@/lib/strategy/forecast";
import { buildGoal } from "@/lib/strategy/goal";
import { acceptGap, GOAL_REVIEWS_KEY, loadReviews, reviewFor } from "@/lib/strategy/goal-review";
import type { Goal, StrategyModel } from "@/lib/strategy/types";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

const { orderFacts } = runPipeline();
const asOf = AS_OF.toISOString().slice(0, 10);
const withGoal = (goal: Partial<Goal>): StrategyModel => ({ ...DEFAULT_STRATEGY, goal: { ...DEFAULT_STRATEGY.goal, ...goal } });
const sum = (vs: number[]) => vs.reduce((s, v) => s + v, 0);
/** A business that sells `level(year)` a day. */
const steady = (level: (year: number) => number) => (from: string, to: string) => {
  let s = 0;
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) s += level(new Date(t).getUTCFullYear());
  return s;
};
const PERIOD = { start: "2026-12-01", end: "2027-06-30", growth: 0.1 };

describe("goal forecast", () => {
  it("adds up over the goal period and keeps the range around it", () => {
    const g = buildGoal(orderFacts, DEFAULT_STRATEGY, asOf);
    const f = g.forecast!;
    const ahead = f.months.filter((m) => m.target !== null);
    expect(ahead.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
    expect(sum(ahead.map((m) => m.expected))).toBeCloseTo(f.total, 4);
    expect(sum(ahead.map((m) => m.target!))).toBeCloseTo(g.scopes[0].target, 2);
    expect(f.months.filter((m) => m.measured > 0)).toHaveLength(12);
    expect(f.low).toBeCloseTo(f.total * (1 - f.largestMiss), 4);
    expect(f.largestMiss).toBe(Math.max(...f.replays.map((r) => Math.abs(r.miss))));
  });

  it("only widens the unknown part once the goal runs, and splits a month that is half measured", () => {
    const g = buildGoal(orderFacts.filter((o) => o.orderDate <= "2026-11-14"), withGoal({ startDate: "2026-09-01" }), "2026-11-14");
    const f = g.forecast!;
    const november = f.months.find((m) => m.month === "2026-11")!;
    expect(november.measured).toBeGreaterThan(0);
    expect(november.expected).toBeGreaterThan(0);
    expect(f.low).toBeCloseTo(g.scopes[0].actual + (f.total - g.scopes[0].actual) * (1 - f.largestMiss), 2);
    expect(sum(f.months.filter((m) => m.target !== null).map((m) => m.measured + m.expected))).toBeCloseTo(f.total, 2);
  });

  it("never looks past the last day with data, in the forecast or in a replay", () => {
    const at = "2026-08-31";
    const value = (from: string, to: string) => {
      if (to > at) throw new Error(`looked at ${to}`);
      return sum(orderFacts.filter((o) => o.orderDate >= from && o.orderDate <= to).map((o) => o.netEur));
    };
    const f = buildForecast(value, { start: "2026-09-01", end: "2027-03-31", target: 1, growth: 0.1 }, "2023-11-26", at)!;
    expect(f.replays[0]).toMatchObject({ from: "2026-02-01", to: "2026-08-31" });
  });

  it("is exact for a business that does not change, and sets the status from the range", () => {
    const flat = (target: number) => buildForecast(steady(() => 100), { ...PERIOD, target }, "2023-01-01", "2026-11-30")!;
    const total = flat(1).total;
    expect(total).toBeCloseTo(21_200, 4);
    expect(flat(1).largestMiss).toBeLessThan(0.01);
    expect(flat(total * 0.9).status).toBe("on_track");
    expect(flat(total).status).toBe("at_risk");
    expect(flat(total * 1.1).status).toBe("off_track");
  });

  it("gives no forecast without enough history, after the goal ended, or for a measure that does not add up", () => {
    expect(buildForecast(steady(() => 100), { ...PERIOD, target: 1 }, "2024-10-01", "2026-11-30")).toBeNull();
    expect(buildGoal(orderFacts, withGoal({ startDate: "2026-07-01", date: "2026-09-30" }), asOf).forecast).toBeNull();
    const customers = { ...withGoal({ nodeId: "ordering_customers" }) };
    expect(buildGoal(orderFacts, customers, asOf).forecast).toBeNull();
  });

  it("keeps month ends when it moves dates", () => {
    expect(addMonths("2026-11-30", -9)).toBe("2026-02-28");
    expect(addMonths("2026-02-28", 1)).toBe("2026-03-31");
    expect(addMonths("2026-01-30", 1)).toBe("2026-02-28");
    expect(addMonths("2026-11-14", 3)).toBe("2027-02-14");
  });
});

describe("accepting a gap", () => {
  const m = new Map<string, string>();
  const kv: KeyValue = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
  const gap = { modelId: "s1@1.0", asOf, status: "at_risk" as const, forecast: 1, target: 2, reason: "Spring is small", by: "steward" as const };
  it("needs an approver and a reason, and asks again when something changes", () => {
    expect(acceptGap(kv, { ...gap, by: "marketer" }).error).toMatch(/Only a steward/);
    expect(acceptGap(kv, { ...gap, reason: " " }).error).toMatch(/reason/);
    expect(loadReviews(kv)).toEqual([]);
    expect(acceptGap(kv, gap).error).toBeUndefined();
    expect(reviewFor(loadReviews(kv), gap)?.reason).toBe("Spring is small");
    for (const change of [{ modelId: "s1@1.1" }, { asOf: "2026-12-31" }, { status: "off_track" as const }]) expect(reviewFor(loadReviews(kv), { ...gap, ...change })).toBeUndefined();
    m.set(GOAL_REVIEWS_KEY, "broken");
    expect(loadReviews(kv)).toEqual([]);
  });
});
