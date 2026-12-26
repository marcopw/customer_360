/**
 * SQL for refute and diagnose. Role views only; values are bound parameters.
 */
import type { Role } from "../ontology/types";
import type { CompiledQuery } from "./sql";
import { Params } from "./sql";
import { nodeSql } from "./strategy-sql";
import type { StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";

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

/** Node value on order dates in the window. Why answers use calendar dates, not Monday weeks. The SQL comes from the strategy model. */
export function compilePeriodNode(role: Role, nodeId: string, from: string, to: string, country?: string, model: StrategyModel = DEFAULT_STRATEGY): CompiledQuery {
  const params = new Params();
  const countrySql = country ? `AND coalesce(country, 'Unknown') = ${params.add(country)}` : "";
  const sql = `SELECT ${nodeSql(nodeId, model)} AS value FROM ${role}.order_facts WHERE order_date >= ${params.add(from)} AND order_date <= ${params.add(to)} ${countrySql}`;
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
