/** Slice 3.1 (issue #41): lever costs, gross margin, the decoy lever and the "what next" answer key. */
import { describe, expect, it } from "vitest";
import { eventCalendarRows } from "@/lib/data/causal";
import { runPipeline } from "@/lib/pipeline";
import { contributionChange, DECISION_SCENARIOS, decisionAnswerKey, DECOY, leverCostEur } from "@/lib/strategy/decision-key";
import type { StrategyModel } from "@/lib/strategy/types";
import { validateStrategy } from "@/lib/strategy/validate";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

const edit = (patch: (m: StrategyModel) => void) => {
  const m = structuredClone(DEFAULT_STRATEGY);
  patch(m);
  return validateStrategy(m);
};

describe("lever costs and gross margin", () => {
  it("every shipped lever has a cost with a source, and the model has a gross margin", () => {
    expect(validateStrategy(DEFAULT_STRATEGY)).toEqual([]);
    expect(DEFAULT_STRATEGY.levers.every((l) => l.cost?.source.name && l.cost.source.date)).toBe(true);
    expect(DEFAULT_STRATEGY.economics?.grossMarginPct).toBe(45);
  });

  it("refuses a cost without a source, a negative cost and a cost per contact on a price lever", () => {
    expect(edit((m) => (m.levers[0].cost!.source = { name: "", date: "2026-12-01" }))).toContain("lever winback_email cost needs a source and a date");
    expect(edit((m) => (m.levers[0].cost!.fixedEurPerMonth = -1))).toContain("lever winback_email cost cannot be negative");
    expect(edit((m) => (m.levers.find((l) => l.id === "price_change")!.cost!.perContactEur = 0.1))).toContain("lever price_change is a price lever: it has no cost per contact");
    expect(edit((m) => (m.economics = { grossMarginPct: 145, source: { name: "x", date: "2026-01-01" } }))).toContain("gross margin must be between 0% and 100%");
  });

  it("prices a contact lever per contact and per month, and a price lever by its fixed cost only", () => {
    const winback = DEFAULT_STRATEGY.levers.find((l) => l.id === "winback_email")!;
    const price = DEFAULT_STRATEGY.levers.find((l) => l.id === "price_change")!;
    expect(leverCostEur(winback, 100)).toBeCloseTo(100 * 0.04 * 3 + 400 * 3);
    expect(leverCostEur(price, 100)).toBe(750);
  });

  it("counts a volume change at the margin, and a price rise as margin", () => {
    expect(contributionChange(1000, 45, 0, 0.1)).toBeCloseTo(45);
    expect(contributionChange(1000, 45, 0.1, 0)).toBeCloseTo(100);
  });
});

describe("the what-next answer key", () => {
  const key = decisionAnswerKey(runPipeline().orderFacts, DEFAULT_STRATEGY);

  it("names the declared best lever in every scenario, and nothing in Germany for a steward", () => {
    for (const d of key) expect(d.best, d.scenario.id).toBe(d.scenario.expected);
    expect(DECISION_SCENARIOS.find((s) => s.id === "D3")?.expected).toBeNull();
  });

  it("gives the decoy no effect, so it never clears its cost", () => {
    for (const d of key) {
      const decoy = d.values.find((v) => v.leverId === DECOY.leverId)!;
      expect(decoy.contributionEur).toBe(0);
      expect(decoy.netEur).toBeLessThan(0);
    }
  });

  it("puts the decoy's one past use inside the win-back programme", () => {
    const e = eventCalendarRows().find((x) => x.event_id === DECOY.eventId)!;
    expect(e.country).toBe("BE");
    expect(e.start_date >= DECOY.overlaps.from && e.end_date <= DECOY.overlaps.to).toBe(true);
  });
});
