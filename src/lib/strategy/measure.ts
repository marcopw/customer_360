/**
 * Node values from weekly facts. Counts are summed first; ratios are derived after that,
 * so a rounded weekly ratio is never added across countries or segments.
 */
import type { OrderFact } from "../profile/order-facts";
import { weekStart, type WeeklyFact } from "../profile/weekly-facts";
import { DEFAULT_STRATEGY } from "./versions";
import type { StrategyModel, TreeNode } from "./types";

export interface Counts {
  revenue: number;
  orders: number;
  customers: number;
  repeatOrders: number;
  fulfilled: number;
  reactivated: number;
}

const zero = (): Counts => ({ revenue: 0, orders: 0, customers: 0, repeatOrders: 0, fulfilled: 0, reactivated: 0 });

export function addFact(c: Counts, f: WeeklyFact): Counts {
  return {
    revenue: c.revenue + f.revenueEur,
    orders: c.orders + f.orders,
    customers: c.customers + f.customers,
    repeatOrders: c.repeatOrders + f.repeatOrders,
    fulfilled: c.fulfilled + f.fulfilledOrders,
    reactivated: c.reactivated + f.reactivatedCustomers,
  };
}

export function sumFacts(facts: WeeklyFact[], pred: (f: WeeklyFact) => boolean = () => true): Counts {
  return facts.filter(pred).reduce(addFact, zero());
}

export function nodeValue(nodeId: string, c: Counts, model: StrategyModel = DEFAULT_STRATEGY): number {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (!node) return 0;
  if (node.formula?.op === "ratio") {
    const num = nodeValue(node.formula.children[0], c, model);
    const den = nodeValue(node.formula.children[1], c, model);
    return den ? num / den : 0;
  }
  switch (node.binding) {
    case "revenue_eur":
      return c.revenue;
    case "orders":
      return c.orders;
    case "customers":
      return c.customers;
    case "repeat_orders":
      return c.repeatOrders;
    case "reactivated_customers":
      return c.reactivated;
    case "aov_eur":
      return c.fulfilled ? c.revenue / c.fulfilled : 0;
    default:
      return 0;
  }
}

/** Weeks whose Monday falls inside the inclusive window. */
export const weeksIn = (facts: WeeklyFact[], from: string, to: string) => [...new Set(facts.filter((f) => f.weekStart >= from && f.weekStart <= to).map((f) => f.weekStart))].sort();

export function valueIn(facts: WeeklyFact[], nodeId: string, from: string, to: string, country?: string): number {
  return nodeValue(nodeId, sumFacts(facts, (f) => f.weekStart >= from && f.weekStart <= to && (!country || f.country === country)));
}

export function detectNode(facts: WeeklyFact[], nodeId: string, from: string, to: string, country?: string, k = 2) {
  const weeks = weeksIn(facts, from, to);
  const week = weeks.at(-1);
  if (!week) return null;
  const value = valueIn(facts, nodeId, week, week, country);
  const trail = [...new Set(facts.map((f) => f.weekStart))].filter((w) => w < week).sort().slice(-8);
  const series = trail.map((w) => valueIn(facts, nodeId, w, w, country));
  const mean = series.length ? series.reduce((s, v) => s + v, 0) / series.length : 0;
  const variance = series.length > 1 ? series.reduce((s, v) => s + (v - mean) ** 2, 0) / (series.length - 1) : 0;
  const sd = Math.sqrt(variance);
  const low = mean - k * sd;
  const high = mean + k * sd;
  return { week, value, mean, sd, low, high, outside: series.length >= 4 && (value < low || value > high) };
}

/** Period counts: additive facts are summed; ordering customers are distinct across the Monday weeks in the window. */
export function periodCounts(facts: WeeklyFact[], orders: OrderFact[], from: string, to: string, country?: string, segment?: string): Counts {
  const summed = sumFacts(facts, (f) => f.weekStart >= from && f.weekStart <= to && (!country || f.country === country) && (!segment || f.segment === segment));
  const ids = new Set<string>();
  for (const o of orders) {
    if (!o.isPlaced) continue;
    const week = weekStart(o.orderDate);
    if (week < from || week > to) continue;
    if (country && (o.country ?? "Unknown") !== country) continue;
    if (segment && o.segment !== segment) continue;
    ids.add(o.profileId);
  }
  return { ...summed, customers: ids.size };
}

/** Product or ratio children: contributions that add up to the parent change. */
export function decomposeChildren(facts: WeeklyFact[], orders: OrderFact[], nodeId: string, from: string, to: string, prevFrom: string, prevTo: string, country?: string) {
  const node = DEFAULT_STRATEGY.nodes.find((n) => n.id === nodeId);
  if (!node?.formula || node.formula.op === "sum") return null;
  const now = periodCounts(facts, orders, from, to, country);
  const prev = periodCounts(facts, orders, prevFrom, prevTo, country);
  const [a, b] = node.formula.children;
  const a0 = nodeValue(a, prev);
  const b0 = nodeValue(b, prev);
  const a1 = nodeValue(a, now);
  const b1 = nodeValue(b, now);
  const parent0 = nodeValue(nodeId, prev);
  const parent1 = nodeValue(nodeId, now);
  const parts =
    node.formula.op === "product"
      ? [
          { key: a, value: (a1 - a0) * b0 },
          { key: b, value: a1 * (b1 - b0) },
        ]
      : [
          { key: a, value: b1 ? (a1 - a0) / b0 : 0 },
          { key: b, value: b0 && b1 ? a1 * (1 / b1 - 1 / b0) : 0 },
        ];
  return { parent0, parent1, change: parent1 - parent0, parts };
}

/** Mix versus rate for net revenue by segment. */
export function decomposeMixRate(facts: WeeklyFact[], orders: OrderFact[], from: string, to: string, prevFrom: string, prevTo: string, country?: string) {
  const segments = [...new Set(facts.map((f) => f.segment))];
  const slice = (a: string, b: string, segment: string) => periodCounts(facts, orders, a, b, country, segment);
  const total = (a: string, b: string) => periodCounts(facts, orders, a, b, country);
  let mix = 0;
  let rate = 0;
  for (const segment of segments) {
    const p = slice(prevFrom, prevTo, segment);
    const n = slice(from, to, segment);
    const rate0 = p.customers ? p.revenue / p.customers : 0;
    const rate1 = n.customers ? n.revenue / n.customers : 0;
    mix += (n.customers - p.customers) * rate0;
    rate += n.customers * (rate1 - rate0);
  }
  const change = total(from, to).revenue - total(prevFrom, prevTo).revenue;
  return { change, mix, rate };
}

export function identityGaps(facts: WeeklyFact[], model: StrategyModel = DEFAULT_STRATEGY): string[] {
  const gaps: string[] = [];
  const groups = new Map<string, WeeklyFact[]>();
  for (const f of facts) {
    const key = `${f.weekStart}|${f.country}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const check = (label: string, rows: WeeklyFact[]) => {
    const c = rows.reduce(addFact, zero());
    for (const node of model.nodes) {
      if (node.formula?.op !== "product") continue;
      const parent = nodeValue(node.id, c, model);
      const product = node.formula.children.reduce((p, id) => p * nodeValue(id, c, model), 1);
      if (Math.abs(parent - product) > 0.02) gaps.push(`${label} ${node.id}: ${parent} vs ${product}`);
    }
  };
  for (const f of facts) check(`${f.weekStart} ${f.country} ${f.segment}`, [f]);
  for (const [key, rows] of groups) check(key, rows);
  return gaps;
}

export const nodeById = (id: string): TreeNode | undefined => DEFAULT_STRATEGY.nodes.find((n) => n.id === id);
