import { describe, expect, it } from "vitest";
import type { CampaignMeasure } from "../src/lib/agent/types";
import { type Decision, decisionOutcome } from "../src/lib/strategy/decisions";
import { EVIDENCE_LIBRARY, libraryFor } from "../src/lib/strategy/evidence-library";

const measure = (over: Partial<CampaignMeasure> = {}): CampaignMeasure =>
  ({
    status: "answered", campaignId: "CMP-DE-AUTUMN-26", name: "DE autumn email", country: "Germany", where: " in Germany", from: "2026-09-28", to: "2026-11-27", running: false, review: "2026-11-27",
    metric: "repeat orders per customer", treated: 44, heldOut: 30, treatedMean: 0.41, holdoutMean: 0.47, diff: -0.058, low: -0.376, high: 0.261, before: { treated: 0.2, holdout: 0.2 },
    perOrderEur: 80, euros: { low: -500, point: -80, high: 400 }, costEur: 300, roi: null, lever: "spring_email", grade: "Associated", verdict: "no_effect", ...over,
  }) as CampaignMeasure;

const decision = (plan: { start: string; review: string }, status: Decision["status"] = "approved"): Decision =>
  ({ id: "D-1", country: "Germany", status, option: { leverId: "spring_email", label: "Seasonal email", verdict: "test_first" }, prediction: { low: -1000, point: 3000, high: 8000 }, plan: { ...plan } }) as unknown as Decision;

describe("evidence library", () => {
  it("holds the German zero-effect email, for Germany only", () => {
    expect(EVIDENCE_LIBRARY.map((e) => e.eventId)).toContain("CMP-DE-AUTUMN-26");
    expect(libraryFor("spring_email", "DE").length).toBe(1);
    expect(libraryFor("spring_email", "NL")).toEqual([]);
    expect(libraryFor("spring_email", null)).toEqual([]);
  });
});

describe("prediction against outcome", () => {
  it("sets a measured campaign after the plan's start against the prediction once the review date passed", () => {
    const o = decisionOutcome(decision({ start: "2026-09-01", review: "2026-12-01" }), [measure()], "2026-12-30");
    expect(o?.state).toBe("outcome");
    if (o?.state !== "outcome") return;
    expect(o.net).toEqual({ low: -800, point: -380, high: 100 });
    expect(o.inRange).toBe(true);
  });
  it("says the review is due when nothing was measured", () => {
    expect(decisionOutcome(decision({ start: "2026-12-01", review: "2026-12-20" }), [measure()], "2026-12-30")).toEqual({ state: "due" });
    expect(decisionOutcome(decision({ start: "2026-12-01", review: "2026-12-20" }, "proposed"), [], "2026-12-30")).toBeNull();
  });
  it("shows an earlier measured result before the review date, in the same country only", () => {
    expect(decisionOutcome(decision({ start: "2026-12-01", review: "2027-03-01" }), [measure()], "2026-12-30")?.state).toBe("earlier");
    expect(decisionOutcome(decision({ start: "2026-12-01", review: "2027-03-01" }), [measure({ country: "Netherlands" })], "2026-12-30")).toBeNull();
    expect(decisionOutcome(decision({ start: "2026-12-01", review: "2027-03-01" }), [measure({ running: true })], "2026-12-30")).toBeNull();
  });
});
