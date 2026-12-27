/** Issue #30, slice 2.1: benchmarks from config with source and date, and the headroom answer key. */
import { describe, expect, it } from "vitest";
import KESTREL from "../benchmarks/kestrel.json";
import { countryCodes } from "@/lib/dataset/config";
import { runPipeline } from "@/lib/pipeline";
import { benchmarksFor, validateBenchmarks, type Benchmark, type BenchmarkFile } from "@/lib/strategy/benchmarks";
import { headroomAnswerKey } from "@/lib/strategy/headroom-key";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

const file = KESTREL as BenchmarkFile;
const check = (b: Benchmark) => validateBenchmarks({ dataset: "t", benchmarks: [b] }, DEFAULT_STRATEGY, countryCodes());

describe("benchmarks", () => {
  it("the shipped file is valid: every figure has a source and a date", () => {
    expect(validateBenchmarks(file, DEFAULT_STRATEGY, countryCodes())).toEqual([]);
  });

  it("refuses an external figure without a source, a date or a link", () => {
    const external: Benchmark = { id: "x", kind: "external", label: "Market AOV", nodeId: "average_order_value", value: 200, countries: ["NL"], source: { name: "", date: "" } };
    const issues = check(external);
    expect(issues).toContain("benchmark x has no source");
    expect(issues).toContain("benchmark x needs the date of its source (YYYY-MM-DD)");
    expect(issues).toContain("external benchmark x needs a link to its source");
    expect(check({ ...external, source: { name: "Trade body report", date: "2026-03-01", url: "https://example.org/report" } })).toEqual([]);
  });

  it("refuses an internal best-country benchmark on a count, which grows with country size", () => {
    expect(check({ id: "y", kind: "internal_best", label: "Best", nodes: ["placed_orders"], source: { name: "data", date: "live" } })[0]).toMatch(/grows with country size/);
  });

  it("finds the benchmarks for a node and country", () => {
    expect(benchmarksFor(file, "orders_per_customer", "DE").map((b) => b.id)).toEqual(["best-country"]);
    expect(benchmarksFor(file, "average_order_value", "DE").map((b) => b.id)).toEqual(["best-country", "plan-2026-average-order-value"]);
    expect(benchmarksFor(file, "placed_orders", "DE")).toEqual([]);
  });
});

describe("headroom answer key", () => {
  const r = runPipeline();
  const key = headroomAnswerKey(r.causal);
  it("records the planted German repeat gap and what it cost", () => {
    expect(key.topNode).toBe("orders_per_customer");
    expect(key.gapShare).toBe(0.3);
    expect(key.withheldOrders).toBeGreaterThan(30);
    expect(key.withheldRevenue).toBeGreaterThan(5000);
  });
  it("withheld orders are German repeat orders only", () => {
    expect(r.causal.withheldRepeats.length).toBeGreaterThan(key.withheldOrders);
  });
});
