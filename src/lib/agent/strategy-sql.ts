/**
 * Compiles detect and decompose to one SELECT over the role's weekly_facts view.
 * Counts are summed in SQL; ratio nodes are divided after that sum.
 */
import type { Role } from "../ontology/types";
import type { CompiledQuery } from "./sql";
import { Params } from "./sql";

const NODE_SQL: Record<string, string> = {
  net_revenue: "revenue",
  placed_orders: "orders",
  ordering_customers: "customers",
  orders_per_customer: "CASE WHEN customers = 0 THEN 0 ELSE orders::DOUBLE / customers END",
  revenue_per_order: "CASE WHEN orders = 0 THEN 0 ELSE revenue / orders END",
  repeat_orders: "repeat_orders",
  reactivated_customers: "reactivated",
  average_order_value: "CASE WHEN fulfilled = 0 THEN 0 ELSE revenue / fulfilled END",
};

const weekly = (role: Role, country: string | undefined, params: Params) => {
  const where = country ? `WHERE country = ${params.add(country)}` : "";
  return `SELECT week_start, sum(revenue_eur) AS revenue, sum(orders) AS orders, sum(customers) AS customers, sum(repeat_orders) AS repeat_orders, sum(fulfilled_orders) AS fulfilled, sum(reactivated_customers) AS reactivated FROM ${role}.weekly_facts ${where} GROUP BY week_start`;
};

export function compileDetect(role: Role, nodeId: string, week: string, trailFrom: string, country?: string): CompiledQuery {
  const expr = NODE_SQL[nodeId];
  if (!expr) throw new Error(`No weekly value for ${nodeId}`);
  const params = new Params();
  const sql = `WITH weekly AS (${weekly(role, country, params)}), valued AS (SELECT week_start, ${expr} AS value FROM weekly)
    SELECT (SELECT value FROM valued WHERE week_start = ${params.add(week)}) AS value,
           (SELECT avg(value) FROM valued WHERE week_start >= ${params.add(trailFrom)} AND week_start < ${params.add(week)}) AS mean,
           (SELECT stddev_samp(value) FROM valued WHERE week_start >= ${params.add(trailFrom)} AND week_start < ${params.add(week)}) AS sd,
           (SELECT count(*) FROM valued WHERE week_start >= ${params.add(trailFrom)} AND week_start < ${params.add(week)}) AS n`;
  return { sql, params: params.values };
}

export function compileWindow(role: Role, nodeId: string, from: string, to: string, country?: string): CompiledQuery {
  const expr = NODE_SQL[nodeId];
  if (!expr) throw new Error(`No weekly value for ${nodeId}`);
  const params = new Params();
  const countrySql = country ? `AND country = ${params.add(country)}` : "";
  const sql = `WITH weekly AS (
      SELECT sum(revenue_eur) AS revenue, sum(orders) AS orders, sum(customers) AS customers, sum(repeat_orders) AS repeat_orders, sum(fulfilled_orders) AS fulfilled, sum(reactivated_customers) AS reactivated
      FROM ${role}.weekly_facts WHERE week_start >= ${params.add(from)} AND week_start <= ${params.add(to)} ${countrySql}
    ) SELECT ${expr} AS value FROM weekly`;
  return { sql, params: params.values };
}

/** Mix and rate effects for net revenue by segment, from summed counts. */
export function compileMixRate(role: Role, from: string, to: string, prevFrom: string, prevTo: string, country?: string): CompiledQuery {
  const params = new Params();
  const countrySql = country ? `AND country = ${params.add(country)}` : "";
  const sql = `WITH cur AS (
      SELECT segment, sum(revenue_eur) AS revenue, sum(customers) AS customers FROM ${role}.weekly_facts
      WHERE week_start >= ${params.add(from)} AND week_start <= ${params.add(to)} ${countrySql} GROUP BY segment
    ), prev AS (
      SELECT segment, sum(revenue_eur) AS revenue, sum(customers) AS customers FROM ${role}.weekly_facts
      WHERE week_start >= ${params.add(prevFrom)} AND week_start <= ${params.add(prevTo)} ${countrySql} GROUP BY segment
    ), tot AS (
      SELECT (SELECT sum(customers) FROM cur) AS c1, (SELECT sum(customers) FROM prev) AS c0,
             (SELECT sum(revenue) FROM cur) AS r1, (SELECT sum(revenue) FROM prev) AS r0
    )
    SELECT tot.r1 - tot.r0 AS change,
      sum(((coalesce(cur.customers, 0) / tot.c1) - (coalesce(prev.customers, 0) / tot.c0)) * CASE WHEN coalesce(prev.customers, 0) = 0 THEN 0 ELSE prev.revenue / prev.customers END * tot.c1) AS mix,
      sum((coalesce(cur.customers, 0) / tot.c1) * ((CASE WHEN coalesce(cur.customers, 0) = 0 THEN 0 ELSE cur.revenue / cur.customers END) - (CASE WHEN coalesce(prev.customers, 0) = 0 THEN 0 ELSE prev.revenue / prev.customers END)) * tot.c1) AS rate
    FROM tot
    LEFT JOIN cur ON true
    LEFT JOIN prev ON prev.segment = cur.segment
    GROUP BY tot.r1, tot.r0, tot.c1, tot.c0`;
  return { sql, params: params.values };
}

export function nodeSql(nodeId: string): string {
  const expr = NODE_SQL[nodeId];
  if (!expr) throw new Error(`No weekly value for ${nodeId}`);
  return expr;
}
