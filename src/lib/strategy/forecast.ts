/**
 * Where the goal will land (ADR 0056). Each coming month is last year's month plus half of the recent
 * growth, and that growth fades by a tenth a month. The range is not a formula: the same method is
 * replayed on earlier periods of the same length, seeing only the data of that day, and the largest miss
 * sets the range. Too few periods to replay means no forecast.
 */
import { addMonths, yearBefore } from "./dates";

export const GROWTH_MONTHS = 6;
export const FADE = 0.9;
export const MIN_REPLAYS = 3;
const MAX_REPLAYS = 12;

/** On track: the whole range clears the goal. At risk: the goal falls inside it. Off track: the whole range falls short. */
export type ForecastStatus = "on_track" | "at_risk" | "off_track";

/** One calendar month: what was measured, what is expected for its remaining days, and the goal for its days in the goal period. */
export interface ForecastMonth {
  month: string;
  measured: number;
  expected: number;
  target: number | null;
}

export interface GoalForecast {
  /** Measured so far in the goal period plus the forecast for the rest. */
  total: number;
  low: number;
  high: number;
  status: ForecastStatus;
  /** Growth of the last six months on the same months a year earlier. */
  growth: number;
  /** Forecast against what really happened (-0.05 is 5% too low), one per replayed period, newest first. */
  replays: { from: string; to: string; miss: number }[];
  /** Largest miss of a whole period, either way: the half-width of the range. */
  largestMiss: number;
  /** Average miss of a whole period, and what repeating last year's figures would have missed on the same periods. */
  averageMiss: number;
  lastYearMiss: number;
  /** Average miss of a single month, either way. */
  monthMiss: number;
  /** The twelve months before the forecast, then the forecast months. */
  months: ForecastMonth[];
}

interface Block {
  from: string;
  to: string;
  /** Months ahead of the last day with data, from 1. */
  ahead: number;
}

const nextDay = (d: string) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10);
const monthEnd = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** The days after asOf up to end, cut at month ends and at the goal's start. */
function blocksAfter(asOf: string, start: string, end: string): Block[] {
  const out: Block[] = [];
  let from = nextDay(asOf);
  let ahead = 1;
  while (from <= end) {
    const to = [monthEnd(from), end, ...(from < start ? [new Date(Date.parse(start) - 86_400_000).toISOString().slice(0, 10)] : [])].sort()[0];
    out.push({ from, to, ahead });
    if (to === monthEnd(from)) ahead++;
    from = nextDay(to);
  }
  return out;
}

/** value(from, to) sums the goal's measure over inclusive dates. first is the first day with data. */
export function buildForecast(value: (from: string, to: string) => number, goal: { start: string; end: string; target: number; growth: number }, first: string, asOf: string): GoalForecast | null {
  const all = blocksAfter(asOf, goal.start, goal.end);
  const blocks = all.filter((b) => b.from >= goal.start);
  if (!blocks.length) return null;
  const growthAt = (origin: string) => {
    const from = nextDay(addMonths(origin, -GROWTH_MONTHS));
    const before = value(yearBefore(from), yearBefore(origin));
    return before > 0 ? value(from, origin) / before - 1 : 0;
  };
  const expect = (b: Block, growth: number) => value(yearBefore(b.from), yearBefore(b.to)) * (1 + (growth / 2) * FADE ** b.ahead);

  const replays: GoalForecast["replays"] = [];
  const monthMisses: number[] = [];
  const naive: number[] = [];
  for (let n = 1; replays.length < MAX_REPLAYS; n++) {
    const origin = addMonths(asOf, -n);
    if (yearBefore(addMonths(origin, -GROWTH_MONTHS)) < first) break;
    const past = blocks.map((b) => ({ ...b, from: nextDay(addMonths(new Date(Date.parse(b.from) - 86_400_000).toISOString().slice(0, 10), -n)), to: addMonths(b.to, -n) }));
    if (past.at(-1)!.to > asOf) continue;
    const g = growthAt(origin);
    const said = past.map((b) => expect(b, g));
    const real = past.map((b) => value(b.from, b.to));
    const sum = real.reduce((s, v) => s + v, 0);
    if (sum <= 0) break;
    replays.push({ from: past[0].from, to: past.at(-1)!.to, miss: said.reduce((s, v) => s + v, 0) / sum - 1 });
    naive.push(Math.abs(past.reduce((s, b) => s + expect(b, 0), 0) / sum - 1));
    real.forEach((v, i) => v > 0 && monthMisses.push(Math.abs(said[i] / v - 1)));
  }
  if (replays.length < MIN_REPLAYS) return null;

  const mean = (vs: number[]) => vs.reduce((s, v) => s + v, 0) / vs.length;
  const growth = growthAt(asOf);
  const rest = blocks.reduce((s, b) => s + expect(b, growth), 0);
  const sofar = asOf >= goal.start ? value(goal.start, asOf) : 0;
  const largestMiss = Math.max(...replays.map((r) => Math.abs(r.miss)));
  const [low, high] = [sofar + rest * (1 - largestMiss), sofar + rest * (1 + largestMiss)];

  const firstMonth = addMonths(`${asOf.slice(0, 7)}-01`, asOf === monthEnd(asOf) ? -11 : -12);
  const months: ForecastMonth[] = [];
  for (let m = firstMonth; m <= goal.end; m = nextDay(monthEnd(m))) {
    const end = monthEnd(m);
    const [from, to] = [m > goal.start ? m : goal.start, end < goal.end ? end : goal.end];
    months.push({
      month: m.slice(0, 7),
      measured: m <= asOf ? value(m, end < asOf ? end : asOf) : 0,
      expected: all.filter((b) => b.from.slice(0, 7) === m.slice(0, 7)).reduce((s, b) => s + expect(b, growth), 0),
      target: from <= to ? value(yearBefore(from), yearBefore(to)) * (1 + goal.growth) : null,
    });
  }
  return {
    total: sofar + rest,
    low,
    high,
    status: low >= goal.target ? "on_track" : high < goal.target ? "off_track" : "at_risk",
    growth,
    replays,
    largestMiss,
    averageMiss: mean(replays.map((r) => Math.abs(r.miss))),
    lastYearMiss: mean(naive),
    monthMiss: mean(monthMisses),
    months,
  };
}
