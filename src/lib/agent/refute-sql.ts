/**
 * SQL for refute and diagnose. Role views only; values are bound parameters.
 */
import type { Role } from "../ontology/types";
import type { CompiledQuery } from "./sql";
import { Params } from "./sql";

export function compileFeedGaps(role: Role, from: string, to: string): CompiledQuery {
  const params = new Params();
  return {
    sql: `SELECT load_date, rows FROM ${role}.source_daily_volume WHERE load_date >= ${params.add(from)} AND load_date <= ${params.add(to)} AND rows = 0 ORDER BY load_date`,
    params: params.values,
  };
}

export function compileCalendar(role: Role): CompiledQuery {
  return { sql: `SELECT event_id, name, kind, country, start_date, end_date FROM ${role}.event_calendar ORDER BY start_date, event_id`, params: {} };
}

/** Node value on order dates in the window. Why answers use calendar dates, not Monday weeks. */
export function compilePeriodNode(role: Role, nodeId: string, from: string, to: string, country?: string): CompiledQuery {
  const params = new Params();
  const countrySql = country ? `AND coalesce(country, 'Unknown') = ${params.add(country)}` : "";
  const fromP = params.add(from);
  const toP = params.add(to);
  const placed = `${role}.order_facts WHERE is_placed = 1 ${countrySql}`;
  const sql =
    nodeId === "placed_orders"
      ? `SELECT count(*) AS value FROM ${placed} AND order_date >= ${fromP} AND order_date <= ${toP}`
      : nodeId === "net_revenue"
        ? `SELECT coalesce(sum(net_eur), 0) AS value FROM ${placed} AND order_date >= ${fromP} AND order_date <= ${toP}`
        : nodeId === "ordering_customers"
          ? `SELECT count(DISTINCT profile_id) AS value FROM ${placed} AND order_date >= ${fromP} AND order_date <= ${toP}`
          : nodeId === "repeat_orders"
            ? `WITH ordered AS (SELECT profile_id, country, order_date, row_number() OVER (PARTITION BY profile_id ORDER BY order_date, order_id) AS n FROM ${role}.order_facts WHERE is_placed = 1)
               SELECT count(*) AS value FROM ordered WHERE n > 1 AND order_date >= ${fromP} AND order_date <= ${toP} ${countrySql}`
            : nodeId === "reactivated_customers"
              ? `WITH ordered AS (SELECT profile_id, country, order_date, lag(order_date) OVER (PARTITION BY profile_id ORDER BY order_date, order_id) AS prev FROM ${role}.order_facts WHERE is_placed = 1)
                 SELECT count(*) AS value FROM ordered WHERE order_date >= ${fromP} AND order_date <= ${toP} AND prev IS NOT NULL AND date_diff('day', prev, order_date) >= 180 ${countrySql}`
              : nodeId === "average_order_value"
                ? `SELECT CASE WHEN count(*) FILTER (WHERE is_fulfilled = 1) = 0 THEN 0 ELSE sum(net_eur) FILTER (WHERE is_fulfilled = 1) / count(*) FILTER (WHERE is_fulfilled = 1) END AS value FROM ${placed} AND order_date >= ${fromP} AND order_date <= ${toP}`
                : nodeId === "orders_per_customer"
                  ? `SELECT CASE WHEN count(DISTINCT profile_id) = 0 THEN 0 ELSE count(*)::DOUBLE / count(DISTINCT profile_id) END AS value FROM ${placed} AND order_date >= ${fromP} AND order_date <= ${toP}`
                  : nodeId === "revenue_per_order"
                    ? `SELECT CASE WHEN count(*) = 0 THEN 0 ELSE sum(net_eur) / count(*) END AS value FROM ${placed} AND order_date >= ${fromP} AND order_date <= ${toP}`
                    : null;
  if (!sql) throw new Error(`No period value for ${nodeId}`);
  return { sql, params: params.values };
}

/** Repeat orders per exposed customer in the window, treated and holdout apart. */
export function compileHoldout(role: Role, campaignId: string, from: string, to: string): CompiledQuery {
  const params = new Params();
  const sql = `WITH ordered AS (
      SELECT profile_id, order_date, row_number() OVER (PARTITION BY profile_id ORDER BY order_date, order_id) AS n
      FROM ${role}.order_facts WHERE is_placed = 1
    )
    SELECT e.treated AS treated, count(*) AS customers, avg(repeats) AS mean, coalesce(var_samp(repeats), 0) AS variance
    FROM (
      SELECT e.profile_id, e.treated, count(*) FILTER (WHERE o.n > 1 AND o.order_date >= ${params.add(from)} AND o.order_date <= ${params.add(to)}) AS repeats
      FROM ${role}.campaign_exposures e
      LEFT JOIN ordered o ON o.profile_id = e.profile_id
      WHERE e.campaign_id = ${params.add(campaignId)}
      GROUP BY e.profile_id, e.treated
    ) e
    GROUP BY e.treated`;
  return { sql, params: params.values };
}
