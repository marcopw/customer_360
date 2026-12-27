/**
 * Node values from measure facts. Base measures are summed first; ratios are derived after
 * that, so a rounded weekly ratio is never added across countries or segments. Every value is
 * read through the model's measure list (src/lib/strategy/measures.ts): no node has its own code.
 */
import type { OrderFact } from "../profile/order-facts";
import { weekStart } from "../profile/weekly-facts";
import { addValues, isDistinct, measureOrders, measureValue, type Counts, type MeasureFact } from "./measures";
import { DEFAULT_STRATEGY } from "./versions";
import type { StrategyModel, TreeNode } from "./types";

export type { Counts } from "./measures";

export function sumFacts(facts: MeasureFact[], pred: (f: MeasureFact) => boolean = () => true): Counts {
  let c: Counts = {};
  for (const f of facts) if (pred(f)) c = addValues(c, f);
  return c;
}

export function nodeValue(nodeId: string, c: Counts, model: StrategyModel = DEFAULT_STRATEGY, depth = 0): number {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (!node || depth > 12) return 0;
  if (node.formula?.op === "ratio") {
    const den = nodeValue(node.formula.children[1], c, model, depth + 1);
    return den ? nodeValue(node.formula.children[0], c, model, depth + 1) / den : 0;
  }
  if (node.binding) return measureValue(node.binding, c, model.measures);
  if (node.formula?.op === "product") return node.formula.children.reduce((p, id) => p * nodeValue(id, c, model, depth + 1), 1);
  if (node.formula?.op === "sum") return node.formula.children.reduce((p, id) => p + nodeValue(id, c, model, depth + 1), 0);
  return 0;
}

/** A node is additive across countries when it is a count or a sum, not a ratio or an average. */
export function isAdditive(nodeId: string, model: StrategyModel = DEFAULT_STRATEGY): boolean {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (!node || node.formula?.op === "ratio") return false;
  if (node.binding) return model.measures.find((m) => m.id === node.binding)?.agg !== "ratio";
  return node.formula?.op === "product" && node.unit !== "ratio";
}

/** Weeks whose Monday falls inside the inclusive window. */
export const weeksIn = (facts: MeasureFact[], from: string, to: string) => [...new Set(facts.filter((f) => f.weekStart >= from && f.weekStart <= to).map((f) => f.weekStart))].sort();

export function valueIn(facts: MeasureFact[], nodeId: string, from: string, to: string, country?: string, model: StrategyModel = DEFAULT_STRATEGY): number {
  return nodeValue(nodeId, sumFacts(facts, (f) => f.weekStart >= from && f.weekStart <= to && (!country || f.country === country)), model);
}

export function detectNode(facts: MeasureFact[], nodeId: string, from: string, to: string, country?: string, k = 2, model: StrategyModel = DEFAULT_STRATEGY) {
  const weeks = weeksIn(facts, from, to);
  const week = weeks.at(-1);
  if (!week) return null;
  const value = valueIn(facts, nodeId, week, week, country, model);
  const trail = [...new Set(facts.map((f) => f.weekStart))].filter((w) => w < week).sort().slice(-8);
  const series = trail.map((w) => valueIn(facts, nodeId, w, w, country, model));
  const mean = series.length ? series.reduce((s, v) => s + v, 0) / series.length : 0;
  const variance = series.length > 1 ? series.reduce((s, v) => s + (v - mean) ** 2, 0) / (series.length - 1) : 0;
  const sd = Math.sqrt(variance);
  const low = mean - k * sd;
  const high = mean + k * sd;
  return { week, value, mean, sd, low, high, outside: series.length >= 4 && (value < low || value > high) };
}

/** Period counts: additive measures are summed; distinct counts are recounted across the Monday weeks of the window. */
export function periodCounts(facts: MeasureFact[], orders: OrderFact[], from: string, to: string, country?: string, segment?: string, model: StrategyModel = DEFAULT_STRATEGY): Counts {
  const summed = sumFacts(facts, (f) => f.weekStart >= from && f.weekStart <= to && (!country || f.country === country) && (!segment || f.segment === segment));
  const distinct = model.measures.filter(isDistinct);
  if (distinct.length === 0) return summed;
  const rows = orders.filter((o) => {
    const week = weekStart(o.orderDate);
    return week >= from && week <= to && (!country || (o.country ?? "Unknown") === country) && (!segment || o.segment === segment);
  });
  return { ...summed, ...measureOrders(rows, distinct) };
}

/** Product or ratio children: contributions that add up to the parent change. */
export function decomposeChildren(facts: MeasureFact[], orders: OrderFact[], nodeId: string, from: string, to: string, prevFrom: string, prevTo: string, country?: string, model: StrategyModel = DEFAULT_STRATEGY) {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (!node?.formula || node.formula.op === "sum") return null;
  const now = periodCounts(facts, orders, from, to, country, undefined, model);
  const prev = periodCounts(facts, orders, prevFrom, prevTo, country, undefined, model);
  const [a, b] = node.formula.children;
  const a0 = nodeValue(a, prev, model);
  const b0 = nodeValue(b, prev, model);
  const a1 = nodeValue(a, now, model);
  const b1 = nodeValue(b, now, model);
  const parent0 = nodeValue(nodeId, prev, model);
  const parent1 = nodeValue(nodeId, now, model);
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

/**
 * Mix versus rate for the goal node by segment: customers (the goal's customer measure) times
 * value per customer. Uses the model's first distinct-customer measure and the goal node.
 */
export function decomposeMixRate(facts: MeasureFact[], orders: OrderFact[], from: string, to: string, prevFrom: string, prevTo: string, country?: string, model: StrategyModel = DEFAULT_STRATEGY) {
  const segments = [...new Set(facts.map((f) => f.segment))];
  const goal = model.goal.nodeId;
  const customers = model.measures.find((m) => isDistinct(m))?.id ?? "customers";
  const slice = (a: string, b: string, segment?: string) => periodCounts(facts, orders, a, b, country, segment, model);
  let mix = 0;
  let rate = 0;
  for (const segment of segments) {
    const p = slice(prevFrom, prevTo, segment);
    const n = slice(from, to, segment);
    const pc = p[customers] ?? 0;
    const nc = n[customers] ?? 0;
    const rate0 = pc ? nodeValue(goal, p, model) / pc : 0;
    const rate1 = nc ? nodeValue(goal, n, model) / nc : 0;
    mix += (nc - pc) * rate0;
    rate += nc * (rate1 - rate0);
  }
  const change = nodeValue(goal, slice(from, to), model) - nodeValue(goal, slice(prevFrom, prevTo), model);
  return { change, mix, rate };
}

export function identityGaps(facts: MeasureFact[], model: StrategyModel = DEFAULT_STRATEGY): string[] {
  const gaps: string[] = [];
  const groups = new Map<string, MeasureFact[]>();
  for (const f of facts) {
    const key = `${f.weekStart}|${f.country}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const check = (label: string, rows: MeasureFact[]) => {
    const c = sumFacts(rows);
    for (const node of model.nodes) {
      if (node.formula?.op !== "product" || !node.binding) continue;
      const parent = nodeValue(node.id, c, model);
      const product = node.formula.children.reduce((p, id) => p * nodeValue(id, c, model), 1);
      if (Math.abs(parent - product) > Math.max(0.02, Math.abs(parent) * 1e-6)) gaps.push(`${label} ${node.id}: ${parent} vs ${product}`);
    }
  };
  for (const f of facts) check(`${f.weekStart} ${f.country} ${f.segment}`, [f]);
  for (const [key, rows] of groups) check(key, rows);
  return gaps;
}

export const nodeById = (id: string, model: StrategyModel = DEFAULT_STRATEGY): TreeNode | undefined => model.nodes.find((n) => n.id === id);
