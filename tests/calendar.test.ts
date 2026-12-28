import { describe, expect, it } from "vitest";
import { AS_OF_DATE, describeWindow, findPeriod, monthsIn, previousPeriod, resolvePeriod } from "../src/lib/agent/calendar";

const w = (phrase: string) => {
  const p = resolvePeriod(phrase);
  return p ? [p.from, p.to] : null;
};

describe("calendar (R-TIME-1)", () => {
  it("resolves every agreed window against the as-of date", async () => {
    expect(AS_OF_DATE).toBe("2026-11-30");
    expect(w("last month")).toEqual(["2026-10-01", "2026-10-31"]);
    expect(w("this month")).toEqual(["2026-11-01", "2026-11-30"]);
    expect(w("last year")).toEqual(["2025-01-01", "2025-12-31"]);
    expect(w("this year")).toEqual(["2026-01-01", "2026-11-30"]);
    expect(w("year to date")).toEqual(["2026-01-01", "2026-11-30"]);
    expect(w("last 30 days")).toEqual(["2026-11-01", "2026-11-30"]);
    expect(w("last 90 days")).toEqual(["2026-09-02", "2026-11-30"]);
    expect(w("last 365 days")).toEqual(["2025-12-01", "2026-11-30"]);
    expect(w("april and may")).toEqual(["2026-04-01", "2026-05-31"]);
    expect(w("january")).toEqual(["2026-01-01", "2026-01-31"]);
    expect(resolvePeriod("may")).toBeNull();
    expect(w("in may")).toEqual(["2026-05-01", "2026-05-31"]);
    expect(w("march")).toEqual(["2026-03-01", "2026-03-31"]);
    expect(w("september to november")).toEqual(["2026-09-01", "2026-11-30"]);
    expect(w("december")).toEqual(["2025-12-01", "2025-12-31"]);
  });
  it("keeps the label of the phrase, even when two windows are equal", async () => {
    expect(resolvePeriod("this month")!.label).toBe("this month");
    expect(resolvePeriod("last 30 days")!.label).toBe("last 30 days");
    expect(resolvePeriod("past 90 days")!.label).toBe("last 90 days");
    expect(resolvePeriod("ytd")!.label).toBe("year to date");
  });
  it("knows calendar quarters, compared with the same days of the quarter before", () => {
    expect(resolvePeriod("last quarter")).toMatchObject({ from: "2026-07-01", to: "2026-09-30" });
    expect(resolvePeriod("this quarter")).toMatchObject({ from: "2026-10-01", to: "2026-11-30" });
    expect(previousPeriod(resolvePeriod("last quarter")!)).toMatchObject({ from: "2026-04-01", to: "2026-06-30", label: "the quarter before" });
    expect(previousPeriod(resolvePeriod("this quarter")!)).toMatchObject({ from: "2026-07-01", to: "2026-08-30", label: "the same days of the quarter before" });
  });
  it("does not guess windows it has no agreement for", async () => {
    expect(resolvePeriod("last 45 days")).toBeNull();
    expect(resolvePeriod("last week")).toBeNull();
    expect(findPeriod("revenue in the last 45 days".split(" "))).toMatchObject({ unknown: "last 45 days" });
    expect(findPeriod("revenue last week".split(" "))).toMatchObject({ unknown: "last week" });
    expect(findPeriod("what is total revenue".split(" "))).toBeNull();
  });
  it("finds a phrase inside a question", async () => {
    expect(findPeriod("what is total revenue last month".split(" "))).toMatchObject({ period: { label: "last month" }, start: 4, end: 6 });
    expect(findPeriod("revenue by month this year".split(" "))).toMatchObject({ period: { label: "this year" }, start: 3, end: 5 });
  });
  it("compares a calendar month with the month before, other windows with the same length before", async () => {
    expect(previousPeriod(resolvePeriod("last month")!)).toMatchObject({ from: "2026-09-01", to: "2026-09-30" });
    expect(previousPeriod(resolvePeriod("this month")!)).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    expect(previousPeriod(resolvePeriod("last 90 days")!)).toMatchObject({ from: "2026-06-04", to: "2026-09-01" });
  });
  it("lists the months of a window and describes it", async () => {
    expect(monthsIn(resolvePeriod("this year")!)).toHaveLength(11);
    expect(monthsIn(resolvePeriod("this year")!)[10]).toBe("2026-11");
    expect(describeWindow(resolvePeriod("last month")!)).toBe("1 October to 31 October 2026");
  });
});
