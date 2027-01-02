/**
 * One definition for a number that both the ontology and the driver tree use (ADR 0058). The ontology
 * owns it: the tree's measure is derived from the ontology metric, so "revenue" in Ask and "Net revenue"
 * in the tree cannot drift apart.
 */
import type { Ontology, OntMetric } from "../ontology/types";
import type { MeasureColumn, MeasureDef, OrderFlag } from "./measures";

/** Tree measure to ontology metric on the order grain. */
export const SHARED_METRICS: Record<string, string> = { revenue_eur: "order_revenue", orders: "orders", fulfilled_orders: "fulfilled_orders", aov_eur: "order_average_value" };

/** What an ontology order metric computes, in the words of a measure. Null when a measure can't express it. */
function shape(m: OntMetric, o: Ontology, status?: string): string | null {
  const column = (id: string) => o.properties.find((p) => p.id === id)?.binding ?? "?";
  const flag = status === "fulfilled" ? "isFulfilled" : status === "returned" ? "isReturned" : "isPlaced";
  if (m.orderGrain && status === undefined) {
    const at = o.metrics.find((x) => x.id === m.orderGrain!.metric);
    return at ? shape(at, o, m.orderGrain.status ?? "") : null;
  }
  if (m.calc.kind === "count") return m.calc.grain === "order" ? `count ${flag}` : null;
  if (m.calc.kind === "sum") return `sum ${column(m.calc.property)}`;
  if (m.calc.kind === "ratio") return `sum ${column(m.calc.numerator)} / sum ${column(m.calc.denominator)}`;
  return null;
}

/** The measure in the same words. Net revenue is 0 for an order that isn't fulfilled, so its placed filter changes nothing. */
function measureShape(m: MeasureDef, all: MeasureDef[]): string {
  if (m.agg === "ratio") {
    const part = (id: string) => measureShape(all.find((x) => x.id === id)!, all).replace(/^count (\w+)$/, "sum order.$1");
    return `${part(m.num)} / ${part(m.den)}`;
  }
  const where = m.where.filter((f) => !(f === "isPlaced" && (m.where.includes("isFulfilled") || (m.agg === "sum" && m.column === "netEur"))));
  return m.agg === "count" ? `count ${where.join("+")}` : `${m.agg} order.${m.column}${where.length ? ` ${where.join("+")}` : ""}`;
}

export interface SharedDefinition {
  metric: OntMetric;
  same: boolean;
}

/** The ontology metric behind a tree measure, and whether this ontology still defines it the same way. */
export function sharedDefinition(measureId: string, measures: MeasureDef[], o: Ontology): SharedDefinition | null {
  const metric = o.metrics.find((m) => m.id === SHARED_METRICS[measureId]);
  const measure = measures.find((m) => m.id === measureId);
  if (!metric || !measure) return null;
  return { metric, same: shape(metric, o) === measureShape(measure, measures) };
}

/** A tree measure read from the ontology: a sum over an order column. */
export function sumFromOntology(id: string, label: string, o: Ontology): MeasureDef {
  const metric = o.metrics.find((m) => m.id === SHARED_METRICS[id]);
  const binding = metric?.calc.kind === "sum" ? o.properties.find((p) => p.id === (metric.calc as { property: string }).property)?.binding : undefined;
  if (!binding?.startsWith("order.")) throw new Error(`The ontology has no order metric for measure ${id}`);
  return { id, label, unit: "eur", agg: "sum", column: binding.slice(6) as MeasureColumn, where: ["isPlaced"] as OrderFlag[] };
}
