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

const weekOf = (col: string) => `CAST(date_trunc('week', CAST(${col} AS DATE)) AS DATE)`;

/** Distinct ordering customers in the Monday weeks of the window. Summing weekly_facts.customers would count customer-weeks. */
const distinctCustomers = (role: Role, from: string, to: string, country: string | undefined, params: Params, segment = false) => {
  const countrySql = country ? `AND coalesce(country, 'Unknown') = ${params.add(country)}` : "";
  return `SELECT ${segment ? "segment, " : ""}count(DISTINCT profile_id) AS customers FROM ${role}.order_facts
    WHERE is_placed = 1 AND ${weekOf("order_date")} >= ${params.add(from)} AND ${weekOf("order_date")} <= ${params.add(to)} ${countrySql}${segment ? " GROUP BY segment" : ""}`;
};

export function compileWindow(role: Role, nodeId: string, from: string, to: string, country?: string): CompiledQuery {
  const expr = NODE_SQL[nodeId];
  if (!expr) throw new Error(`No weekly value for ${nodeId}`);
  const params = new Params();
  const countrySql = country ? `AND country = ${params.add(country)}` : "";
  const customers = nodeId === "ordering_customers" || nodeId === "orders_per_customer" ? `(SELECT customers FROM (${distinctCustomers(role, from, to, country, params)}) d)` : "sum(customers)";
  const sql = `WITH weekly AS (
      SELECT sum(revenue_eur) AS revenue, sum(orders) AS orders, ${customers} AS customers, sum(repeat_orders) AS repeat_orders, sum(fulfilled_orders) AS fulfilled, sum(reactivated_customers) AS reactivated
      FROM ${role}.weekly_facts WHERE week_start >= ${params.add(from)} AND week_start <= ${params.add(to)} ${countrySql}
    ) SELECT ${expr} AS value FROM weekly`;
  return { sql, params: params.values };
}

/** Mix and rate effects for net revenue by segment. Customers are distinct in each period. */
export function compileMixRate(role: Role, from: string, to: string, prevFrom: string, prevTo: string, country?: string): CompiledQuery {
  const params = new Params();
  const countrySql = country ? `AND country = ${params.add(country)}` : "";
  const sql = `WITH cur_rev AS (
      SELECT segment, sum(revenue_eur) AS revenue FROM ${role}.weekly_facts
      WHERE week_start >= ${params.add(from)} AND week_start <= ${params.add(to)} ${countrySql} GROUP BY segment
    ), prev_rev AS (
      SELECT segment, sum(revenue_eur) AS revenue FROM ${role}.weekly_facts
      WHERE week_start >= ${params.add(prevFrom)} AND week_start <= ${params.add(prevTo)} ${countrySql} GROUP BY segment
    ), cur_cust AS (${distinctCustomers(role, from, to, country, params, true)}
    ), prev_cust AS (${distinctCustomers(role, prevFrom, prevTo, country, params, true)}
    ), cur AS (
      SELECT coalesce(cur_rev.segment, cur_cust.segment) AS segment, coalesce(cur_rev.revenue, 0) AS revenue, coalesce(cur_cust.customers, 0) AS customers
      FROM cur_rev FULL JOIN cur_cust ON cur_rev.segment = cur_cust.segment
    ), prev AS (
      SELECT coalesce(prev_rev.segment, prev_cust.segment) AS segment, coalesce(prev_rev.revenue, 0) AS revenue, coalesce(prev_cust.customers, 0) AS customers
      FROM prev_rev FULL JOIN prev_cust ON prev_rev.segment = prev_cust.segment
    ), segs AS (
      SELECT segment FROM cur UNION SELECT segment FROM prev
    ), tot AS (
      SELECT (SELECT sum(revenue) FROM cur) AS r1, (SELECT sum(revenue) FROM prev) AS r0
    )
    SELECT tot.r1 - tot.r0 AS change,
      sum((coalesce(cur.customers, 0) - coalesce(prev.customers, 0)) * CASE WHEN coalesce(prev.customers, 0) = 0 THEN 0 ELSE prev.revenue / prev.customers END) AS mix,
      sum(coalesce(cur.customers, 0) * ((CASE WHEN coalesce(cur.customers, 0) = 0 THEN 0 ELSE cur.revenue / cur.customers END) - (CASE WHEN coalesce(prev.customers, 0) = 0 THEN 0 ELSE prev.revenue / prev.customers END))) AS rate
    FROM tot
    JOIN segs ON true
    LEFT JOIN cur ON cur.segment = segs.segment
    LEFT JOIN prev ON prev.segment = segs.segment
    GROUP BY tot.r1, tot.r0`;
  return { sql, params: params.values };
}

export function nodeSql(nodeId: string): string {
  const expr = NODE_SQL[nodeId];
  if (!expr) throw new Error(`No weekly value for ${nodeId}`);
  return expr;
}
