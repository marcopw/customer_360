/**
 * The goal over its own period (ADR 0055). A goal has a start and an end date. Its baseline is the same
 * calendar dates one year earlier, its target is that baseline plus the growth asked for, and progress
 * compares the days so far with the same days last year. What is still to come is in forecast.ts.
 */
import { activeDataset, countryCodes, countryName, type DatasetConfig } from "../dataset/config";
import type { OrderFact } from "../profile/order-facts";
import { yearBefore } from "./dates";
import { buildForecast, type GoalForecast } from "./forecast";
import { nodeValue } from "./measure";
import { isDistinct, measureOrders } from "./measures";
import type { StrategyModel } from "./types";

export type GoalStatus = "no_period" | "no_baseline" | "not_started" | "running" | "ended";

export interface GoalScope {
  scope: string;
  /** Whole goal period, one year earlier. */
  baseline: number;
  target: number;
  /** Days of the goal period that have data, against the same days last year. */
  actual: number;
  lastYearToDate: number;
  targetToDate: number;
}

export interface GoalView {
  label: string;
  nodeId: string;
  owner: string;
  targetPct: number;
  start: string | null;
  end: string;
  /** Last day with data inside the goal period; null before the goal starts. */
  through: string | null;
  /** no_baseline: last year's dates are not all in the data, so there is no target to show. */
  status: GoalStatus;
  scopes: GoalScope[];
  /** All countries together; a single country is too small. Null when the goal ended or there is too little history to replay. */
  forecast: GoalForecast | null;
}

export { yearBefore };

/** The goal node's value over a range of dates, for one country or all of them, and the first day with data. */
export interface GoalSource {
  first: string;
  value(from: string, to: string, country?: string): number;
}

export function buildGoal(orders: OrderFact[], model: StrategyModel, asOf: string, ds: DatasetConfig = activeDataset()): GoalView {
  const first = orders.reduce((min, o) => (o.orderDate < min ? o.orderDate : min), "9999-12-31").slice(0, 10);
  const value = (from: string, to: string, country?: string) =>
    nodeValue(model.goal.nodeId, measureOrders(orders.filter((o) => o.orderDate.slice(0, 10) >= from && o.orderDate.slice(0, 10) <= to && (!country || o.country === country)), model.measures), model);
  return goalFrom({ first, value }, model, asOf, countryCodes(ds), ds);
}

/** The same goal view from any source of values: the scorecard reads order facts, Ask reads the role's own view in DuckDB. */
export function goalFrom({ first, value }: GoalSource, model: StrategyModel, asOf: string, countries: string[] = [], ds: DatasetConfig = activeDataset()): GoalView {
  const g = model.goal;
  const base = { label: g.label, nodeId: g.nodeId, owner: g.owner, targetPct: g.target.value, start: g.startDate ?? null, end: g.date, through: null, scopes: [], forecast: null };
  const start = g.startDate;
  if (!start) return { ...base, status: "no_period" };
  if (yearBefore(g.date) > asOf || yearBefore(start) < first) return { ...base, status: "no_baseline" };

  const through = asOf < start ? null : asOf < g.date ? asOf : g.date;
  const scopes = ["All", ...countries].map((scope): GoalScope => {
    const country = scope === "All" ? undefined : countryName(scope, ds);
    const baseline = value(yearBefore(start), yearBefore(g.date), country);
    const lastYearToDate = through ? value(yearBefore(start), yearBefore(through), country) : 0;
    return {
      scope,
      baseline,
      target: baseline * (1 + g.target.value),
      actual: through ? value(start, through, country) : 0,
      lastYearToDate,
      targetToDate: lastYearToDate * (1 + g.target.value),
    };
  });
  // Months only add up for a sum or a count of orders, not for a ratio or for distinct customers.
  const measure = model.measures.find((m) => m.id === model.nodes.find((n) => n.id === g.nodeId)?.binding);
  const adds = measure !== undefined && measure.agg !== "ratio" && !isDistinct(measure);
  const memo = new Map<string, number>();
  const all = (from: string, to: string) => {
    const k = `${from}|${to}`;
    if (!memo.has(k)) memo.set(k, value(from, to));
    return memo.get(k)!;
  };
  const forecast = adds && asOf < g.date ? buildForecast(all, { start, end: g.date, target: scopes[0].target, growth: g.target.value }, first, asOf) : null;
  return { ...base, forecast, through, status: !through ? "not_started" : asOf >= g.date ? "ended" : "running", scopes };
}
