/**
 * Compiles detect and decompose to one SELECT over the role's order_facts view. Every node's
 * SQL comes from the strategy model: a bound node is its measure's aggregate (measures.ts),
 * a ratio node divides its children after aggregation, a product node multiplies them.
 * There is no per-node SQL (issue #30, slice 2.0a).
 */
import type { Role } from "../ontology/types";
import { isDistinct, measureSql } from "../strategy/measures";
import type { StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import type { CompiledQuery } from "./sql";
import { Params } from "./sql";

/** Aggregate SQL for a node over rows of order_facts. Throws for a node with no binding or formula (a planned node). */
export function nodeSql(nodeId: string, model: StrategyModel = DEFAULT_STRATEGY, depth = 0): string {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (!node || depth > 12) throw new Error(`No value for ${nodeId}`);
  if (node.formula?.op === "ratio") {
    const den = nodeSql(node.formula.children[1], model, depth + 1);
    return `CASE WHEN ${den} = 0 THEN 0 ELSE (${nodeSql(node.formula.children[0], model, depth + 1)})::DOUBLE / ${den} END`;
  }
  if (node.binding) return measureSql(node.binding, model.measures);
  if (node.formula?.op === "product") return node.formula.children.map((c) => `(${nodeSql(c, model, depth + 1)})`).join(" * ");
  if (node.formula?.op === "sum") return node.formula.children.map((c) => `(${nodeSql(c, model, depth + 1)})`).join(" + ");
  throw new Error(`No value for ${nodeId}`);
}

const weekOf = (col: string) => `CAST(date_trunc('week', CAST(${col} AS DATE)) AS DATE)`;
const countryFilter = (country: string | undefined, params: Params) => (country ? `AND coalesce(country, 'Unknown') = ${params.add(country)}` : "");

export function compileDetect(role: Role, nodeId: string, week: string, trailFrom: string, country?: string, model: StrategyModel = DEFAULT_STRATEGY): CompiledQuery {
  const expr = nodeSql(nodeId, model);
  const params = new Params();
  const sql = `WITH valued AS (
      SELECT ${weekOf("order_date")} AS week_start, ${expr} AS value FROM ${role}.order_facts WHERE true ${countryFilter(country, params)} GROUP BY 1
    )
    SELECT (SELECT value FROM valued WHERE week_start = ${params.add(week)}) AS value,
           (SELECT avg(value) FROM valued WHERE week_start >= ${params.add(trailFrom)} AND week_start < ${params.add(week)}) AS mean,
           (SELECT stddev_samp(value) FROM valued WHERE week_start >= ${params.add(trailFrom)} AND week_start < ${params.add(week)}) AS sd,
           (SELECT count(*) FROM valued WHERE week_start >= ${params.add(trailFrom)} AND week_start < ${params.add(week)}) AS n`;
  return { sql, params: params.values };
}

/** Node value over the Monday weeks of the window. Distinct counts are distinct across the whole window. */
export function compileWindow(role: Role, nodeId: string, from: string, to: string, country?: string, model: StrategyModel = DEFAULT_STRATEGY): CompiledQuery {
  const expr = nodeSql(nodeId, model);
  const params = new Params();
  const sql = `SELECT ${expr} AS value FROM ${role}.order_facts
    WHERE ${weekOf("order_date")} >= ${params.add(from)} AND ${weekOf("order_date")} <= ${params.add(to)} ${countryFilter(country, params)}`;
  return { sql, params: params.values };
}

/** Mix and rate effects for the goal node by segment: customers (the model's first distinct measure) times value per customer. */
export function compileMixRate(role: Role, from: string, to: string, prevFrom: string, prevTo: string, country?: string, model: StrategyModel = DEFAULT_STRATEGY): CompiledQuery {
  const params = new Params();
  const value = nodeSql(model.goal.nodeId, model);
  const customers = measureSql(model.measures.find(isDistinct)?.id ?? "customers", model.measures);
  const slice = (a: string, b: string) =>
    `SELECT segment, ${value} AS revenue, ${customers} AS customers FROM ${role}.order_facts
     WHERE ${weekOf("order_date")} >= ${params.add(a)} AND ${weekOf("order_date")} <= ${params.add(b)} ${countryFilter(country, params)} GROUP BY segment`;
  const sql = `WITH cur AS (${slice(from, to)}), prev AS (${slice(prevFrom, prevTo)}),
    segs AS (SELECT segment FROM cur UNION SELECT segment FROM prev),
    tot AS (SELECT (SELECT coalesce(sum(revenue), 0) FROM cur) AS r1, (SELECT coalesce(sum(revenue), 0) FROM prev) AS r0)
    SELECT tot.r1 - tot.r0 AS change,
      sum((coalesce(cur.customers, 0) - coalesce(prev.customers, 0)) * CASE WHEN coalesce(prev.customers, 0) = 0 THEN 0 ELSE prev.revenue / prev.customers END) AS mix,
      sum(coalesce(cur.customers, 0) * ((CASE WHEN coalesce(cur.customers, 0) = 0 THEN 0 ELSE cur.revenue / cur.customers END) - (CASE WHEN coalesce(prev.customers, 0) = 0 THEN 0 ELSE prev.revenue / prev.customers END))) AS rate
    FROM tot JOIN segs ON true LEFT JOIN cur ON cur.segment = segs.segment LEFT JOIN prev ON prev.segment = segs.segment
    GROUP BY tot.r1, tot.r0`;
  return { sql, params: params.values };
}
