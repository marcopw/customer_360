import { describe, expect, it } from "vitest";
import type { OptionLine, TestPlan } from "@/lib/agent/types";
import { campaignPlan, decide, DEFAULT_HOLDOUT_PCT, exportLog, importLog, loadLog, logDecision } from "@/lib/strategy/decisions";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const line: OptionLine = { leverId: "spring_email", label: "Seasonal email campaign", size: "1 contact a month", sizeValue: 1, verdict: "test_first", reason: "…", grade: "Associated", net: { low: -1816, point: 1099, high: 7081 }, cost: 1816, reach: 134, confounded: [] };
const other: OptionLine = { leverId: "points_promo", label: "Loyalty points promotion", verdict: "dont", reason: "No evidence that is not confounded.", confounded: ["BE loyalty points promotion overlapped BE win-back programme"] };
const design: TestPlan = { status: "answered", unit: "count", feasible: true, lever: "spring_email", label: "Seasonal email campaign", countries: ["Belgium", "Netherlands"], metric: "repeat orders per customer", months: 3, holdoutPct: 25, treated: 418, holdout: 139, expected: 0.264, detectable: 0.254, start: "2026-12-01", review: "2027-03-01", reason: "", audience: [{ country: "Belgium", n: 134 }, { country: "Netherlands", n: 423 }] };

describe("campaign plan", () => {
  it("takes audience per country, holdout, metric and review date from the test design", () => {
    const p = campaignPlan(line, "Belgium", design, "2026-11-30")!;
    expect(p.audience).toEqual([
      { country: "Belgium", reached: 100, heldOut: 34 },
      { country: "Netherlands", reached: 317, heldOut: 106 },
    ]);
    expect(p).toMatchObject({ holdoutPct: 25, metric: "repeat orders per customer", review: "2027-03-01", expected: line.net });
  });
  it("keeps a default holdout for a roll-out without a design, and has no plan for a test without one", () => {
    expect(campaignPlan({ ...line, verdict: "roll_out", grade: "Tested" }, "Belgium", null, "2026-11-30")).toMatchObject({ holdoutPct: DEFAULT_HOLDOUT_PCT, audience: [{ reached: 121, heldOut: 13 }] });
    expect(campaignPlan(line, "Belgium", null, "2026-11-30")).toBeNull();
    expect(campaignPlan(other, "Belgium", null, "2026-11-30")).toBeNull();
  });
});

describe("decision log", () => {
  const plan = campaignPlan(line, "Belgium", design, "2026-11-30")!;
  it("logs a proposal with reason, alternatives, evidence and prediction, only for a role that may propose", () => {
    const kv = memory();
    expect(logDecision(kv, loadLog(kv), { model: DEFAULT_STRATEGY, role: "analyst", country: "Belgium", line, others: [line, other], reason: "Best central estimate", plan }).error).toMatch(/Only a marketer may propose/);
    expect(logDecision(kv, loadLog(kv), { model: DEFAULT_STRATEGY, role: "marketer", country: "Belgium", line, others: [line, other], reason: " ", plan }).error).toMatch(/reason/);
    const { log } = logDecision(kv, loadLog(kv), { model: DEFAULT_STRATEGY, role: "marketer", country: "Belgium", line, others: [line, other], reason: "Best central estimate; test before spending", plan });
    const d = loadLog(kv).decisions[0];
    expect(log.decisions).toHaveLength(1);
    expect(d).toMatchObject({ status: "proposed", proposedBy: "marketer", reason: "Best central estimate; test before spending", prediction: line.net, alternatives: [{ leverId: "points_promo", verdict: "dont" }] });
  });
  it("lets only an approver decide, once", () => {
    const kv = memory();
    const { log } = logDecision(kv, loadLog(kv), { model: DEFAULT_STRATEGY, role: "marketer", country: "Belgium", line, others: [line], reason: "Test it", plan });
    const id = log.decisions[0].id;
    expect(decide(kv, log, DEFAULT_STRATEGY, id, "marketer", "approved").error).toMatch(/Only a steward may approve/);
    const ok = decide(kv, log, DEFAULT_STRATEGY, id, "steward", "approved");
    expect(ok.log.decisions[0]).toMatchObject({ status: "approved", decidedBy: "steward" });
    expect(decide(kv, ok.log, DEFAULT_STRATEGY, id, "steward", "rejected").error).toMatch(/already approved/);
  });
  it("exports and imports JSON, leaving out entries that are not valid", () => {
    const a = memory();
    const { log } = logDecision(a, loadLog(a), { model: DEFAULT_STRATEGY, role: "marketer", country: "Belgium", line, others: [line], reason: "Test it", plan });
    const json = JSON.parse(exportLog(log));
    json.decisions.push({ id: "broken" });
    const b = memory();
    const r = importLog(b, loadLog(b), JSON.stringify(json));
    expect(r.added).toBe(1);
    expect(r.error).toMatch(/1 entries were not valid/);
    expect(importLog(b, r.log, exportLog(log)).added).toBe(0);
    expect(importLog(b, r.log, "{").error).toMatch(/not valid JSON/);
  });
});
