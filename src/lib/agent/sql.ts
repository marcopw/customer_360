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
  if (opts.period && plan.period) where.push(`f.order_date BETWEEN CAST(${params.add(plan.period.from)} AS DATE) AND CAST(${params.add(plan.period.to)} AS DATE)`);
  for (const { p, c } of opts.conditions) where.push(conditionSql(p, c, params));
  const keys = opts.groupBy.map((g, i) => `coalesce(CAST(${columnOf(g)} AS VARCHAR), 'Unknown') AS g${i}`);
  const select = [...keys, `${metricSql(m, o)} AS value`, "count(DISTINCT f.profile_id) AS n", "count(*) AS orders"];
  const usesCustomer = [...opts.conditions.map(({ p }) => p), ...opts.groupBy].some((p) => propertyGrain(p) === "customer");
  const from = `${role}.order_facts f${usesCustomer ? ` JOIN ${role}.customers c ON c.id = f.profile_id` : ""}`;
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
