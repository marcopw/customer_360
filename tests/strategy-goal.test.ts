/** ADR 0055: the goal has its own period, and a role that may propose nothing can still read the options. */
import { describe, expect, it } from "vitest";
import { AS_OF } from "@/lib/data/random";
import { runPipeline } from "@/lib/pipeline";
import { proposerFor } from "@/lib/strategy/decisions";
import { approveDraft, loadStore, modelIssues, saveDraft, type KeyValue } from "@/lib/strategy/drafts";
import { buildGoal, yearBefore } from "@/lib/strategy/goal";
import { type Goal, goalPctLabel, type StrategyModel } from "@/lib/strategy/types";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

const { orderFacts } = runPipeline();
const asOf = AS_OF.toISOString().slice(0, 10);
const withGoal = (goal: Partial<Goal>): StrategyModel => ({ ...DEFAULT_STRATEGY, goal: { ...DEFAULT_STRATEGY.goal, ...goal } });
const revenue = (from: string, to: string) => orderFacts.filter((o) => o.orderDate.slice(0, 10) >= from && o.orderDate.slice(0, 10) <= to).reduce((s, o) => s + o.netEur, 0);

describe("goal over its own period", () => {
  it("sets the target on the same dates a year earlier, per country", () => {
    const g = buildGoal(orderFacts, DEFAULT_STRATEGY, asOf);
    const [all, ...countries] = g.scopes;
    expect(g.status).toBe("not_started");
    expect(g.through).toBeNull();
    expect(all.target).toBeCloseTo(all.baseline * 1.1, 6);
    expect(countries.reduce((s, c) => s + c.baseline, 0)).toBeCloseTo(all.baseline, 2);
    expect(all.baseline).toBeCloseTo(revenue("2025-12-01", "2026-06-30"), 2);
  });

  it("compares the days so far with the same days last year", () => {
    const g = buildGoal(orderFacts, withGoal({ startDate: "2026-09-01", date: "2027-06-30" }), asOf);
    expect(g.status).toBe("running");
    expect(g.through).toBe(asOf);
    expect(g.scopes[0].actual).toBeCloseTo(revenue("2026-09-01", asOf), 2);
    expect(g.scopes[0].targetToDate).toBeCloseTo(revenue("2025-09-01", yearBefore(asOf)) * 1.1, 2);
    expect(g.scopes[0].targetToDate).toBeLessThan(g.scopes[0].target);
  });

  it("closes a past goal on its end date", () => {
    const g = buildGoal(orderFacts, withGoal({ startDate: "2026-07-01", date: "2026-09-30" }), asOf);
    expect(g.status).toBe("ended");
    expect(g.scopes[0].targetToDate).toBeCloseTo(g.scopes[0].target, 6);
  });

  it("shows no target when last year is not in the data, or there is no start date", () => {
    expect(buildGoal(orderFacts, withGoal({ startDate: "2027-07-01", date: "2028-06-30" }), asOf)).toMatchObject({ status: "no_baseline", scopes: [] });
    expect(buildGoal(orderFacts, withGoal({ startDate: "2019-01-01", date: "2019-06-30" }), asOf).status).toBe("no_baseline");
    expect(buildGoal(orderFacts, withGoal({ startDate: undefined }), asOf).status).toBe("no_period");
  });

  it("moves a leap day to 28 February", () => {
    expect(yearBefore("2028-02-29")).toBe("2027-02-28");
    expect(yearBefore("2027-06-30")).toBe("2026-06-30");
  });
});

describe("editing the goal", () => {
  const first = (goal: Partial<Goal>) => modelIssues(withGoal(goal)).join(" | ");
  it("says what is wrong with a goal", () => {
    expect(first({ startDate: "2027-07-01", date: "2027-06-30" })).toMatch(/end after it starts/);
    expect(first({ startDate: "2026-12-01", date: "2028-06-30" })).toMatch(/at most one year/);
    expect(first({ startDate: "" })).toMatch(/start date/);
    expect(first({ date: "2027-02-30" })).toMatch(/end date/);
    expect(first({ owner: " " })).toMatch(/owner/);
    expect(first({ label: "" })).toMatch(/name/);
    for (const value of [0, -0.1, Number.NaN, 6]) expect(first({ target: { ...DEFAULT_STRATEGY.goal.target, value } })).toMatch(/target/);
  });

  it("keeps a changed goal through draft and approval, and models without a start date stay valid", () => {
    const m = new Map<string, string>();
    const kv: KeyValue = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
    const model = withGoal({ target: { ...DEFAULT_STRATEGY.goal.target, value: 0.25 }, owner: "Sales lead" });
    saveDraft(kv, model);
    expect(approveDraft(kv, model.id, "steward").error).toBeUndefined();
    expect(loadStore(kv).drafts.some((d) => d.model.goal.owner === "Sales lead" && d.model.goal.target.value === 0.25)).toBe(true);
    expect(modelIssues(withGoal({ startDate: undefined }))).toEqual([]);
  });

  it("writes the target in Dutch number format", () => {
    expect(goalPctLabel(0.1)).toBe("+10%");
    expect(goalPctLabel(0.075)).toBe("+7,5%");
  });
});

describe("whose options a role reads", () => {
  it("keeps a proposing role's own options and gives the analyst the marketer's", () => {
    expect(proposerFor(DEFAULT_STRATEGY, "marketer")).toBe("marketer");
    expect(proposerFor(DEFAULT_STRATEGY, "steward")).toBe("steward");
    expect(proposerFor(DEFAULT_STRATEGY, "analyst")).toBe("marketer");
    expect(proposerFor({ ...DEFAULT_STRATEGY, levers: [] }, "analyst")).toBe("analyst");
  });
});
