/**
 * Measures (issue #30, slice 2.0a). A tree node binds to a measure by id. A measure is plain
 * data on the order grain: an aggregate (count, sum, distinct count) of an order-fact column,
 * over the orders that carry every listed flag, or a ratio of two other measures. The same
 * definition is evaluated in TypeScript for the tree and the brief, and compiled to DuckDB SQL
 * for the agent, so there is no per-node code anywhere. A test checks the two agree.
 */
import { DEFAULT_ONTOLOGY } from "../ontology/versions";
import type { OrderFact } from "../profile/order-facts";
import { weekStart } from "../profile/weekly-facts";
import { sumFromOntology } from "./shared-metrics";

/** 0/1 columns on order facts that a measure can filter on. */
export const ORDER_FLAGS = ["isPlaced", "isFulfilled", "isReturned", "isRepeat", "isReactivation"] as const;
export type OrderFlag = (typeof ORDER_FLAGS)[number];
/** Order-fact columns a measure can aggregate. */
export const MEASURE_COLUMNS = ["netEur", "totalEur", "discountEur", "items", "profileId", "orderId"] as const;
export type MeasureColumn = (typeof MEASURE_COLUMNS)[number];

export type MeasureDef =
  | { id: string; label: string; unit: "eur" | "count"; agg: "count"; where: OrderFlag[] }
  | { id: string; label: string; unit: "eur" | "count"; agg: "sum" | "count_distinct"; column: MeasureColumn; where: OrderFlag[] }
  | { id: string; label: string; unit: "eur" | "count" | "ratio"; agg: "ratio"; num: string; den: string };

export const DEFAULT_MEASURES: MeasureDef[] = [
  // Revenue is read from the ontology metric (ADR 0058); the other shared numbers are checked against theirs.
  sumFromOntology("revenue_eur", "Net revenue (fulfilled orders, after discount)", DEFAULT_ONTOLOGY),
  { id: "orders", label: "Placed orders", unit: "count", agg: "count", where: ["isPlaced"] },
  { id: "customers", label: "Ordering customers", unit: "count", agg: "count_distinct", column: "profileId", where: ["isPlaced"] },
  { id: "repeat_orders", label: "Orders from customers who ordered before", unit: "count", agg: "count", where: ["isPlaced", "isRepeat"] },
  { id: "reactivated_customers", label: "Customers ordering again after 180 days or more", unit: "count", agg: "count_distinct", column: "profileId", where: ["isPlaced", "isReactivation"] },
  { id: "fulfilled_orders", label: "Fulfilled orders", unit: "count", agg: "count", where: ["isPlaced", "isFulfilled"] },
  { id: "aov_eur", label: "Average order value (fulfilled orders)", unit: "eur", agg: "ratio", num: "revenue_eur", den: "fulfilled_orders" },
];

/** Values per measure id. */
export type Counts = Record<string, number>;

/** One row per Monday week, country and segment, with every base measure (ratios are derived later). */
export interface MeasureFact {
  weekStart: string;
  country: string;
  segment: string;
  values: Counts;
}

const toSnake = (s: string) => s.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
const passes = (o: OrderFact, where: OrderFlag[]) => where.every((f) => Number(o[f]) === 1);
export const isBase = (m: MeasureDef) => m.agg !== "ratio";
export const isDistinct = (m: MeasureDef) => m.agg === "count_distinct";

/** Base measures over a set of orders. Distinct counts are distinct within the set. */
export function measureOrders(orders: OrderFact[], measures: MeasureDef[]): Counts {
  const out: Counts = {};
  for (const m of measures) {
    if (m.agg === "ratio") continue;
    const rows = orders.filter((o) => passes(o, m.where));
    out[m.id] = m.agg === "count" ? rows.length : m.agg === "sum" ? rows.reduce((s, o) => s + Number(o[m.column]), 0) : new Set(rows.map((o) => String(o[m.column]))).size;
  }
  return out;
}

export function buildMeasureFacts(orders: OrderFact[], measures: MeasureDef[]): MeasureFact[] {
  const buckets = new Map<string, OrderFact[]>();
  for (const o of orders) {
    const k = `${weekStart(o.orderDate)}|${o.country ?? "Unknown"}|${o.segment}`;
    const list = buckets.get(k);
    if (list) list.push(o);
    else buckets.set(k, [o]);
  }
  return [...buckets.entries()]
    .map(([k, rows]) => {
      const [w, country, segment] = k.split("|");
      const values = measureOrders(rows, measures);
      for (const key of Object.keys(values)) values[key] = Math.round(values[key] * 100) / 100;
      return { weekStart: w, country, segment, values };
    })
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.country.localeCompare(b.country) || a.segment.localeCompare(b.segment));
}

/** Adds base measures. Distinct counts add up across countries and segments within one week (a customer has one of each), not across weeks. */
export function addValues(c: Counts, f: MeasureFact): Counts {
  const out = { ...c };
  for (const [k, v] of Object.entries(f.values)) out[k] = (out[k] ?? 0) + v;
  return out;
}

export function measureValue(id: string, c: Counts, measures: MeasureDef[], depth = 0): number {
  const m = measures.find((x) => x.id === id);
  if (!m || depth > 8) return 0;
  if (m.agg !== "ratio") return c[id] ?? 0;
  const den = measureValue(m.den, c, measures, depth + 1);
  return den ? measureValue(m.num, c, measures, depth + 1) / den : 0;
}

/** DuckDB aggregate for a measure over rows of order_facts. */
export function measureSql(id: string, measures: MeasureDef[], depth = 0): string {
  const m = measures.find((x) => x.id === id);
  if (!m || depth > 8) throw new Error(`Unknown measure ${id}`);
  if (m.agg === "ratio") {
    const den = measureSql(m.den, measures, depth + 1);
    return `CASE WHEN ${den} = 0 THEN 0 ELSE (${measureSql(m.num, measures, depth + 1)})::DOUBLE / ${den} END`;
  }
  const filter = m.where.length ? ` FILTER (WHERE ${m.where.map((f) => `${toSnake(f)} = 1`).join(" AND ")})` : "";
  if (m.agg === "count") return `count(*)${filter}`;
  if (m.agg === "sum") return `coalesce(sum(${toSnake(m.column)})${filter}, 0)`;
  return `count(DISTINCT ${toSnake(m.column)})${filter}`;
}

/** Structural problems in a measure list: unknown columns or flags, missing ratio parts, cycles. */
export function validateMeasures(measures: MeasureDef[]): string[] {
  const issues: string[] = [];
  const ids = new Set(measures.map((m) => m.id));
  if (ids.size !== measures.length) issues.push("duplicate measure id");
  for (const m of measures) {
    if (m.agg === "ratio") {
      for (const part of [m.num, m.den]) if (!ids.has(part)) issues.push(`measure ${m.id} names missing measure ${part}`);
      try {
        measureSql(m.id, measures);
      } catch {
        issues.push(`measure ${m.id} is circular`);
      }
      continue;
    }
    for (const f of m.where) if (!(ORDER_FLAGS as readonly string[]).includes(f)) issues.push(`measure ${m.id} filters on unknown flag ${f}`);
    if (m.agg !== "count" && !(MEASURE_COLUMNS as readonly string[]).includes(m.column)) issues.push(`measure ${m.id} reads unknown column ${m.column}`);
  }
  return issues;
}
