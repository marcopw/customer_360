/**
 * Placeholders for defined terms in a model's SQL (ADR 0043): {{segment:high_value}},
 * {{ranking:least_valuable}} and {{metric:order_revenue}}. The model writes where a definition goes;
 * the server writes what it is, from the ontology. The same text is turned into two queries: one
 * with markers, for the checks, and one with the definitions, to run.
 */
import type { Ontology, OntMetric, OntProperty, Role } from "../../ontology/types";
import { PLANNED, ROWS } from "../../ontology/types";
import { viewsOf } from "../../ontology/views";
import { toSnake } from "../../warehouse/layers";
import { columnOf, conditionSql, customersFrom, metricProps, metricSql, Params } from "../sql";
import { rowsColumn } from "../../ontology/rows";
import { propertyGrain } from "../validate";
import type { MetricPlace } from "./analyze";

export const MARK = "__def_";
const PLACEHOLDER = /\{\{\s*(\w+)\s*:\s*([\w-]+)\s*\}\}/g;

export interface Placeholder {
  kind: "segment" | "ranking" | "metric";
  id: string;
}

/** The view column a property reads, as view.column. */
export const columnId = ({ binding, id }: Pick<OntProperty, "binding" | "id">) => (binding === ROWS ? `customers.${rowsColumn({ id })}` : binding.startsWith("order.") ? `order_facts.${toSnake(binding.slice(6))}` : `customers.${toSnake(binding)}`);

const KINDS = ["segment", "ranking", "metric"];

/** The query with each placeholder as a marker the parser accepts, or what is wrong with a placeholder. */
export function mark(sql: string, o: Ontology): { sql: string; placeholders: Placeholder[] } | { problem: string } {
  if (sql.toLowerCase().includes(MARK)) return { problem: "Use placeholders such as {{segment:high_value}} for defined terms." };
  const placeholders: Placeholder[] = [];
  let problem: string | undefined;
  const marked = sql.replace(PLACEHOLDER, (text, kind: string, id: string) => {
    const known = kind === "segment" ? o.segments : kind === "ranking" ? o.rankings : kind === "metric" ? o.metrics : [];
    if (!KINDS.includes(kind)) problem ??= `${text} is not a placeholder. Use segment, ranking or metric.`;
    else if (!known.some((x) => x.id === id)) problem ??= `The ontology has no ${kind} "${id}". Use an id from the catalogue.`;
    const n = placeholders.push({ kind: kind as Placeholder["kind"], id }) - 1;
    return kind === "segment" ? `(SELECT id FROM ${MARK}segment_${n})` : kind === "ranking" ? `(SELECT profile_id, position FROM ${MARK}ranking_${n})` : `${MARK}metric_${n}()`;
  });
  if (!problem && /\{\{|\}\}/.test(marked)) problem = "A placeholder is written as {{segment:id}}, {{ranking:id}} or {{metric:id}}.";
  return problem ? { problem } : { sql: marked, placeholders };
}

const propertyOf = (id: string, o: Ontology): OntProperty => {
  const p = o.properties.find((x) => x.id === id);
  if (!p) throw new Error(`"${id}" is not a property in this ontology version.`);
  if (p.binding === PLANNED) throw new Error(`"${p.label}" is planned: no data source delivers it yet.`);
  if (p.pii !== "none") throw new Error(`"${p.label}" is personal data, so a definition that uses it can't be used here.`);
  return p;
};
const onAlias = (sql: string, alias: string) => sql.replace(/\b[cf]\.(?=[a-z_])/g, `${alias}.`);

function customersWhere(conditions: { property: string; op: string; value: string | number | boolean }[], o: Ontology, params: Params): string {
  const parts = conditions.map((c) => {
    const p = propertyOf(c.property, o);
    if (propertyGrain(p) === "order") throw new Error(`"${p.label}" belongs to an order, so it can't define a group of customers.`);
    return conditionSql(p, c as Parameters<typeof conditionSql>[1], params);
  });
  return parts.length ? ` WHERE ${parts.join(" AND ")}` : "";
}

function metricOn(m: OntMetric, place: MetricPlace, o: Ontology, params: Params): string {
  const a = place.alias;
  if (m.calc.kind === "count" && !m.calc.grain) {
    const key = viewsOf(o).find((v) => v.id === place.view)!.key;
    return `count(DISTINCT ${a}.${key})`;
  }
  if (place.view === "order_facts") {
    const order = m.orderGrain ? o.metrics.find((x) => x.id === m.orderGrain!.metric) : m;
    if (!order) throw new Error(`"${m.label}" has no definition over orders.`);
    const status = m.orderGrain?.status;
    // counting orders leaves out cancelled ones unless the definition names a status (ADR 0013)
    if (order.calc.kind === "count") return `count(*) FILTER (WHERE ${status ? `${a}.status = ${params.add(status)}` : `${a}.status <> 'cancelled'`})`;
    for (const id of order.calc.kind === "ratio" ? [order.calc.numerator, order.calc.denominator] : [order.calc.property]) propertyOf(id, o);
    return onAlias(metricSql(order, o), a);
  }
  if (place.view !== "customers") {
    const g = m.viewGrain!;
    const view = viewsOf(o).find((v) => v.id === g.view)!;
    const rows = (c?: { column: string; value: string }) => {
      if (!c) return "count(*)";
      if (!view.columns.some((x) => x.id === c.column)) throw new Error(`"${m.label}" counts on a column ${view.label} does not have.`);
      return `count(*) FILTER (WHERE ${a}.${c.column} = ${params.add(String(c.value))})`;
    };
    return g.per ? `(CAST(${rows(g.count)} AS DOUBLE) / nullif(${rows(g.per)}, 0))` : rows(g.count);
  }
  for (const id of m.calc.kind === "count" ? [] : m.calc.kind === "ratio" ? [m.calc.numerator, m.calc.denominator] : [m.calc.property]) propertyOf(id, o);
  return onAlias(metricSql(m, o), a);
}

/**
 * The query that runs. The views are put in front as subqueries with only the listed columns, so a
 * personal column does not exist for the model's SQL, whatever the checks miss. The model's own
 * text sits inside parentheses that DuckDB has already parsed as one complete SELECT.
 */
export function expand(sql: string, placeholders: Placeholder[], places: Map<number, MetricPlace>, o: Ontology, role: Role, maxRows: number): { sql: string; params: Params["values"] } {
  const params = new Params();
  let n = -1;
  const body = sql.replace(PLACEHOLDER, () => {
    const p = placeholders[++n];
    const ofConditions = (cs: { property: string }[]) => cs.map((c) => propertyOf(c.property, o));
    if (p.kind === "segment") {
      const { conditions } = o.segments.find((s) => s.id === p.id)!;
      return `(SELECT c.id FROM ${customersFrom(role, ofConditions(conditions), params)} c${customersWhere(conditions, o, params)})`;
    }
    if (p.kind === "ranking") {
      const r = o.rankings.find((x) => x.id === p.id)!;
      const col = columnOf(propertyOf(r.property, o));
      if (!col.startsWith("c.")) throw new Error(`"${r.label}" ranks on an order property, so it can't rank customers.`);
      const where = customersWhere(r.conditions ?? [], o, params);
      return `(SELECT c.id AS profile_id, row_number() OVER (ORDER BY ${col} ${r.order === "asc" ? "ASC" : "DESC"}, c.id) AS position FROM ${customersFrom(role, [propertyOf(r.property, o), ...ofConditions(r.conditions ?? [])], params)} c${where}${where ? " AND" : " WHERE"} ${col} IS NOT NULL)`;
    }
    return metricOn(o.metrics.find((m) => m.id === p.id)!, places.get(n)!, o, params);
  });
  // a metric over rows needs its per-customer value on the customers view
  const ofRows = placeholders.flatMap((p, i) => (p.kind === "metric" && places.get(i)?.view === "customers" ? metricProps(o.metrics.find((m) => m.id === p.id), o) : [])).filter((p): p is OntProperty => p?.binding === ROWS);
  const views = viewsOf(o).map((v) => {
    const extra = v.id === "customers" ? [...new Set(ofRows.map(rowsColumn))] : [];
    return `${v.id} AS (SELECT ${[...v.columns.map((c) => c.id), ...extra].join(", ")} FROM ${extra.length ? customersFrom(role, ofRows, params) : `${role}.${v.id}`})`;
  });
  return { sql: `WITH ${views.join(",\n")}\nSELECT * FROM (\n${body}\n) AS answer LIMIT ${maxRows}`, params: params.values };
}
