/**
 * Compiles a validated plan to one DuckDB SELECT over the role's views (ADR 0014).
 *
 * This is the only place that turns ontology ids into SQL identifiers. Identifiers come from
 * property bindings and the mart column maps, never from the question; every filter value is a
 * bound parameter. The statement still goes through the console's role guard before it runs,
 * so a compiler bug cannot become a read outside the role's schema.
 */
import type { Condition, OntMetric, OntProperty, Ontology, Role } from "../ontology/types";
import { ORDER_FACT_COLUMNS, PROFILE_COLUMNS } from "../warehouse/agent-columns";
import { toSnake } from "../warehouse/layers";
import type { Plan } from "./types";
import { propertyGrain } from "./validate";
import { columnType, isRows, rowsColumn, rowsMoment, rowsProblem, rowView, valueKey } from "../ontology/rows";

export interface CompiledQuery {
  sql: string;
  params: Record<string, string | number | boolean>;
}

const ORDER_COLS = new Set(Object.keys(ORDER_FACT_COLUMNS).map(toSnake));
const CUSTOMER_COLS = new Set(Object.keys(PROFILE_COLUMNS).map(toSnake));

/** The SQL column of a property: f.<col> on order facts, c.<col> on the customer view. */
export function columnOf(p: OntProperty): string {
  if (propertyGrain(p) === "order") {
    const col = toSnake(p.binding.slice("order.".length));
    if (!ORDER_COLS.has(col)) throw new Error(`No order facts column for ${p.id}`);
    return `f.${col}`;
  }
  if (isRows(p)) {
    const wrong = rowsProblem(p);
    if (wrong) throw new Error(`${wrong}.`);
    return `c.${rowsColumn(p)}`;
  }
  const col = toSnake(p.binding);
  if (!CUSTOMER_COLS.has(col)) throw new Error(`No customer column for ${p.id}`);
  return `c.${col}`;
}

/** Bound parameters: values never become SQL text. */
export class Params {
  values: Record<string, string | number | boolean> = {};
  private n = 0;
  add(v: string | number | boolean): string {
    const k = `p${++this.n}`;
    this.values[k] = v;
    return `$${k}`;
  }
}

/**
 * The customers a query reads: the role's customer view, plus one column for each property that is
 * worked out from rows (ADR 0053). Rows are brought down to one per customer before the join, so the
 * join never repeats a customer. View and column names come from the shipped views only.
 * A customer without rows counts 0, and has no sum, average or latest value.
 */
export function customersFrom(role: Role, props: (OntProperty | undefined)[], params: Params): string {
  const used = [...new Map(props.filter((p): p is OntProperty => !!p && isRows(p)).map((p) => [p.id, p])).values()];
  if (!used.length) return `${role}.customers`;
  if (new Set(used.map(valueKey)).size < used.length) throw new Error("Two properties have ids that differ only in underscores. Rename one.");
  const joins = used.map((p, i) => {
    const column = columnOf(p).slice(2); // also checks the property
    const r = p.rows!;
    const view = rowView(r.view)!;
    const where = [`${view.key} IS NOT NULL`];
    // orders leave out cancelled ones unless the property names a status, as everywhere (ADR 0013)
    if (r.view === "order_facts" && r.where?.column !== "status") where.push("status <> 'cancelled'");
    if (r.where) where.push(`${r.where.column} = ${params.add(r.where.value)}`);
    // the latest row that has a value; rows of the same moment are ordered by the value, so the answer is stable
    const at = rowsMoment(r.view);
    const text = ["DATE", "TIMESTAMP"].includes(columnType(r.view, r.column ?? ""));
    const value = r.calc === "count" ? "count(*)" : r.calc === "sum" ? `CAST(sum(${r.column}) AS DOUBLE)` : r.calc === "avg" ? `avg(${r.column})` : `arg_max(${text ? `CAST(${r.column} AS VARCHAR)` : r.column}, row(${at}, CAST(${r.column} AS VARCHAR)))`;
    return { select: `${r.calc === "count" ? `coalesce(r${i}.v, 0)` : `r${i}.v`} AS ${column}`, join: `LEFT JOIN (SELECT ${view.key} AS id, ${value} AS v FROM ${role}.${view.id} WHERE ${where.join(" AND ")} GROUP BY 1) r${i} ON r${i}.id = b.id` };
  });
  return `(SELECT b.*, ${joins.map((j) => j.select).join(", ")} FROM ${role}.customers b ${joins.map((j) => j.join).join(" ")})`;
}

/** The properties a metric computes on. */
export const metricProps = (m: OntMetric | undefined, o: Ontology): (OntProperty | undefined)[] =>
  (!m || m.calc.kind === "count" ? [] : m.calc.kind === "ratio" ? [m.calc.numerator, m.calc.denominator] : [m.calc.property]).map((id) => o.properties.find((p) => p.id === id));

const NUMERIC_OPS = new Set(["=", "!=", ">", ">=", "<", "<="]);

export function conditionSql(p: OntProperty, c: Condition, params: Params): string {
  const col = columnOf(p);
  if (c.op === "contains") return `list_contains(${col}, ${params.add(String(c.value))})`;
  if (p.datatype === "number") {
    if (!NUMERIC_OPS.has(c.op)) throw new Error(`Operator ${c.op} on a number`);
    return `${col} ${c.op === "!=" ? "<>" : c.op} ${params.add(Number(c.value))}`;
  }
  if (p.datatype === "boolean") return `${col} ${c.op === "!=" ? "IS DISTINCT FROM" : "="} ${params.add(c.value === true || String(c.value).toLowerCase() === "true")}`;
  // text and enum values compare without case, like the in-memory filter
  return c.op === "!=" ? `lower(${col}) IS DISTINCT FROM lower(${params.add(String(c.value))})` : `lower(${col}) = lower(${params.add(String(c.value))})`;
}

export function metricSql(m: OntMetric, o: Ontology): string {
  const col = (id: string) => columnOf(o.properties.find((p) => p.id === id)!);
  switch (m.calc.kind) {
    case "count":
      return m.calc.grain === "order" ? "count(*)" : "count(DISTINCT c.id)";
    case "sum":
      return `coalesce(sum(${col(m.calc.property)}), 0)`;
    case "avg":
      return `avg(${col(m.calc.property)})`;
    case "median":
      // DuckDB's median on numbers interpolates: the mean of the two middle values for an even count
      return `median(${col(m.calc.property)})`;
    case "ratio":
      return `sum(${col(m.calc.numerator)}) / nullif(sum(${col(m.calc.denominator)}), 0)`;
  }
}

export interface OrderQueryOptions {
  /** Conditions from segments, filters and policies, with their properties. */
  conditions: { p: OntProperty; c: Condition }[];
  /** Grouping properties (none for one number). */
  groupBy: OntProperty[];
  /** Apply the plan's period. */
  period: boolean;
  /** A different date window than the plan's period (the baseline of a period change). */
  window?: { from: string; to: string };
}

/**
 * An order-grain query: the metric over the role's order facts, joined to the role's customer
 * view only when a customer attribute is used. Cancelled orders are left out unless a condition
 * names an order status. Every row carries the number of distinct customers behind it (n), so
 * the minimum group size policy applies to order breakdowns too.
 */
export function compileOrderQuery(plan: Plan, o: Ontology, role: Role, opts: OrderQueryOptions): CompiledQuery {
  const m = o.metrics.find((x) => x.id === plan.metric);
  if (!m) throw new Error("An order query needs a metric");
  const params = new Params();
  const where: string[] = [];
  if (!opts.conditions.some(({ p }) => p.id === "order_status")) where.push("f.status <> 'cancelled'");
  const win = opts.window ?? (opts.period ? plan.period : undefined);
  if (win) where.push(`f.order_date BETWEEN CAST(${params.add(win.from)} AS DATE) AND CAST(${params.add(win.to)} AS DATE)`);
  for (const { p, c } of opts.conditions) where.push(conditionSql(p, c, params));
  const keys = opts.groupBy.map((g, i) => `coalesce(CAST(${columnOf(g)} AS VARCHAR), 'Unknown') AS g${i}`);
  const select = [...keys, `${metricSql(m, o)} AS value`, "count(DISTINCT f.profile_id) AS n", "count(*) AS orders"];
  const usesCustomer = [...opts.conditions.map(({ p }) => p), ...opts.groupBy].some((p) => propertyGrain(p) === "customer");
  const from = `${role}.order_facts f${usesCustomer ? ` JOIN ${customersFrom(role, [...opts.conditions.map(({ p }) => p), ...opts.groupBy], params)} c ON c.id = f.profile_id` : ""}`;
  const sql = [
    `SELECT ${select.join(", ")}`,
    `FROM ${from}`,
    where.length ? `WHERE ${where.join(" AND ")}` : "",
    keys.length ? `GROUP BY ${keys.map((_, i) => i + 1).join(", ")}` : "",
    keys.length ? `ORDER BY ${keys.map((_, i) => i + 1).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { sql, params: params.values };
}

// ---------------------------------------------------------------------------------------------
// Customer grain: one row per golden profile in the role's customer view
// ---------------------------------------------------------------------------------------------

/** Who is in scope before the intent runs: conditions, an optional top-share operator, or one customer. */
export interface CustomerScope {
  conditions: { p: OntProperty; c: Condition }[];
  share?: { p: OntProperty; order: "asc" | "desc"; percent?: number; count?: number; group?: OntProperty };
}

export type CustomerQuery =
  | { kind: "aggregate" }
  /** The plan's metric over every customer, ignoring the scope (share of total). */
  | { kind: "total" }
  | { kind: "group"; by: OntProperty[] }
  | { kind: "rank"; by: OntProperty; order: "asc" | "desc"; limit: number }
  | { kind: "top_per_group"; by: OntProperty; order: "asc" | "desc"; limit: number; group: OntProperty }
  | { kind: "list"; limit: number }
  | { kind: "lookup"; id: string }
  | { kind: "pareto"; by: OntProperty; percent: number };

const bare = (col: string) => col.replace(/^[cf]\./, "");
const groupKey = (p: OntProperty, alias = "c") => `coalesce(CAST(${alias}.${bare(columnOf(p))} AS VARCHAR), 'Unknown')`;
const dir = (o: "asc" | "desc") => (o === "asc" ? "ASC" : "DESC");

/** WITH base (conditions) and sel (after the top-share operator, ties broken by id like the ranking). */
function selection(customers: string, scope: CustomerScope, params: Params): string {
  const where = scope.conditions.map(({ p, c }) => conditionSql(p, c, params));
  const base = `base AS (SELECT c.* FROM ${customers} c${where.length ? ` WHERE ${where.join(" AND ")}` : ""})`;
  const s = scope.share;
  if (!s) return `WITH ${base}, sel AS (SELECT * FROM base)`;
  const col = `c.${bare(columnOf(s.p))}`;
  const part = s.group ? `PARTITION BY ${groupKey(s.group)} ` : "";
  const keep = s.count !== undefined ? `least(${params.add(s.count)}, share_size)` : `ceil(share_size * ${params.add(Number(s.percent))} / 100)`;
  return `WITH ${base}, ranked AS (SELECT c.*, row_number() OVER (${part}ORDER BY ${col} ${dir(s.order)}, c.id) AS share_rank, count(*) OVER (${part.trim() ? part : ""}) AS share_size FROM base c WHERE ${col} IS NOT NULL), sel AS (SELECT * EXCLUDE (share_rank, share_size) FROM ranked WHERE share_rank <= ${keep})`;
}

/**
 * A customer-grain query over the role's customer view. Lists and rankings return only the rows
 * they show; aggregates, groups and Pareto questions return only their result.
 */
export function compileCustomerQuery(plan: Plan, o: Ontology, role: Role, scope: CustomerScope, q: CustomerQuery): CompiledQuery {
  const params = new Params();
  const m = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
  const value = () => {
    if (!m) throw new Error("This query needs a metric");
    return `coalesce(${metricSql(m, o)}, 0) AS value`;
  };
  const den = () => (m?.calc.kind === "ratio" ? `, coalesce(sum(${columnOf(o.properties.find((p) => p.id === (m.calc as { denominator: string }).denominator)!)}), 0) AS den` : "");
  const by = "by" in q ? [q.by].flat() : [];
  const fields = (plan.fields ?? []).map((id) => o.properties.find((p) => p.id === id));
  const used = q.kind === "total" ? metricProps(m, o) : [...scope.conditions.map(({ p }) => p), scope.share?.p, scope.share?.group, ...by, "group" in q ? q.group : undefined, ...metricProps(m, o), ...fields];
  const customers = customersFrom(role, used, params);
  let sql: string;
  switch (q.kind) {
    case "total":
      sql = `SELECT ${value()}, count(*) AS n FROM ${customers} c`;
      break;
    case "lookup":
      sql = `SELECT * FROM ${customers} c WHERE c.id = ${params.add(q.id)}`;
      break;
    default: {
      const sel = selection(customers, scope, params);
      if (q.kind === "aggregate") sql = `${sel} SELECT ${value()}, count(*) AS n${den()} FROM sel c`;
      else if (q.kind === "group") {
        const keys = q.by.map((g, i) => `${groupKey(g)} AS g${i}`);
        sql = `${sel} SELECT ${keys.join(", ")}, ${value()}, count(*) AS n FROM sel c GROUP BY ${keys.map((_, i) => i + 1).join(", ")} ORDER BY ${keys.map((_, i) => i + 1).join(", ")}`;
      } else if (q.kind === "rank") {
        const col = `c.${bare(columnOf(q.by))}`;
        sql = `${sel} SELECT * FROM sel c WHERE ${col} IS NOT NULL ORDER BY ${col} ${dir(q.order)}, c.id LIMIT ${Math.max(1, Math.floor(q.limit))}`;
      } else if (q.kind === "top_per_group") {
        const col = bare(columnOf(q.by));
        sql = `${sel}, g AS (SELECT c.*, ${groupKey(q.group)} AS group_key FROM sel c WHERE c.${col} IS NOT NULL), w AS (SELECT *, row_number() OVER (PARTITION BY group_key ORDER BY ${col} ${dir(q.order)}, id) AS group_rank, count(*) OVER (PARTITION BY group_key) AS group_size FROM g) SELECT * FROM w WHERE group_rank <= ${Math.max(1, Math.floor(q.limit))} ORDER BY group_key, group_rank`;
      } else if (q.kind === "list") {
        sql = `${sel} SELECT *, count(*) OVER () AS match_total FROM sel c ORDER BY c.id LIMIT ${Math.max(1, Math.floor(q.limit))}`;
      } else {
        // Pareto: rank positive values high to low, add them up, and read the curve at every whole percent of customers
        const col = `c.${bare(columnOf(q.by))}`;
        const pct = params.add(q.percent);
        sql = `${sel}, v AS (SELECT ${col} AS x FROM sel c WHERE ${col} > 0), r AS (SELECT x, row_number() OVER (ORDER BY x DESC) AS rn, sum(x) OVER (ORDER BY x DESC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cum FROM v), t AS (SELECT (SELECT count(*) FROM sel) AS customers, (SELECT count(*) FROM v) AS positive, (SELECT coalesce(sum(x), 0) FROM v) AS total), hit AS (SELECT min(rn) AS n FROM r, t WHERE r.cum >= t.total * ${pct} / 100 - 1e-9) SELECT s.p AS pct, t.customers, t.positive, t.total, hit.n, coalesce((SELECT cum FROM r WHERE rn = hit.n), 0) AS acc, coalesce((SELECT cum FROM r WHERE rn = least(t.positive, round(s.p / 100 * t.customers))), 0) AS cum_at FROM generate_series(0, 100) AS s(p), t, hit ORDER BY s.p`;
      }
    }
  }
  return { sql, params: params.values };
}

/** The values of row properties for every customer (or one), for screens that filter customers themselves. */
export function compileRowValues(props: OntProperty[], role: Role, customer?: string): CompiledQuery {
  const params = new Params();
  return { sql: `SELECT c.id, ${props.map(columnOf).join(", ")} FROM ${customersFrom(role, props, params)} c${customer ? ` WHERE c.id = ${params.add(customer)}` : ""}`, params: params.values };
}
