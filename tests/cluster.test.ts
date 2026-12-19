import { describe, expect, it } from "vitest";
import { clusterPairs, evaluateClusters, weightToProb } from "@/lib/resolution/cluster";

describe("clustering and metrics", () => {
  const guards = [
    { dob: "1980-01-01", first: "John" },
    { dob: "1980-01-01", first: "Jon" },
    { dob: "2010-05-05", first: "Emily" }, // same household, different person
  ];
  const pairs = [
    { a: 0, b: 1, w: 20 },
    { a: 1, b: 2, w: 14 },
  ];

  it("merges above threshold and blocks household fusion with guardrails", async () => {
    const on = clusterPairs(3, pairs, 12, guards);
    expect(on.clusterCount).toBe(2);
    expect(on.mergesBlocked).toBe(1);
    const off = clusterPairs(3, pairs, 12, guards, false);
    expect(off.clusterCount).toBe(1);
  });

  it("scores pairwise precision and recall against the answer key", async () => {
    const truth = ["p1", "p1", "p2"];
    const on = clusterPairs(3, pairs, 12, guards);
    const m = evaluateClusters(on.clusterOf, truth, 12);
    expect(m.precision).toBe(1);
    expect(m.recall).toBe(1);
    const off = clusterPairs(3, pairs, 12, guards, false);
    const m2 = evaluateClusters(off.clusterOf, truth, 12);
    expect(m2.precision).toBeCloseTo(1 / 3);
    expect(m2.overMerged).toBe(1);
  });

  it("converts bits to probability", async () => {
    expect(weightToProb(0)).toBe(0.5);
    expect(weightToProb(10)).toBeGreaterThan(0.999);
  });
});
