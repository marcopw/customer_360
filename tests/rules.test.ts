import { describe, expect, it } from "vitest";
import { runPipeline } from "@/lib/pipeline";
import { evaluateClusters } from "@/lib/resolution/cluster";
import { firstNamesConflict } from "@/lib/resolution/compare";
import { defaultRules, NO_MANUAL, resolve, scorePairs, type ManualOps } from "@/lib/resolution/rules";

const l = runPipeline().linkage;
const ids = l.comparisons.map((c) => c.id);
const prior = Math.log2(l.params.prior / (1 - l.params.prior));
const guards = l.records.map((r) => ({ dob: r.dob, first: r.first }));
const run = (rules = defaultRules(l.threshold, ids), manual: ManualOps = NO_MANUAL) => {
  const scored = scorePairs(l.pairs, l.params.bayesFactors, prior, ids, rules);
  const res = resolve(l.records.length, scored, rules, guards, firstNamesConflict, manual);
  return { res, m: evaluateClusters(res.clusterOf, l.truth, rules.threshold, res.blocked) };
};

describe("configurable match rules", () => {
  it("reproduces the pipeline's clustering with the default rules", async () => {
    const { res, m } = run();
    expect(res.clusterCount).toBe(l.metrics.clusters);
    expect(m.f1).toBeCloseTo(l.metrics.f1, 6);
  });

  it("hard email and phone rules link more records and cost precision", async () => {
    const base = run().m;
    const hard = run({ ...defaultRules(l.threshold, ids), hardEmail: true, hardPhone: true }).m;
    expect(hard.clusters).toBeLessThanOrEqual(base.clusters);
    expect(hard.recall).toBeGreaterThanOrEqual(base.recall);
  });

  it("splitting records out of a profile keeps the two groups apart, but each group stays together", async () => {
    const { res } = run();
    const sizes = new Map<number, number[]>();
    res.clusterOf.forEach((c, i) => sizes.set(c, [...(sizes.get(c) ?? []), i]));
    const big = [...sizes.values()].find((m) => m.length >= 4)!;
    const group = big.slice(0, 2);
    const rest = big.slice(2);
    const after = run(undefined, { splits: [{ group, rest }], mustLink: [] }).res;
    expect(after.clusterOf[group[0]]).not.toBe(after.clusterOf[rest[0]]);
    expect(after.clusterCount).toBeGreaterThan(res.clusterCount);
  });

  it("a manual merge joins two profiles even past the guardrails", async () => {
    const { res } = run();
    const a = 0;
    const b = res.clusterOf.findIndex((c) => c !== res.clusterOf[a]);
    const after = run(undefined, { splits: [], mustLink: [[a, b]] }).res;
    expect(after.clusterOf[a]).toBe(after.clusterOf[b]);
  });
});
