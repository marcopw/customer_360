/**
 * Properties read from a view with many rows per customer (ADR 0053): tickets, orders, loyalty cards.
 *
 * The property says how those rows become one value per customer (a sum, a count, an average, the
 * latest). So every plan keeps working on one row per customer, and nothing can be counted twice.
 * Only shipped views and columns exist here: an ontology posted by a browser cannot name others.
 */
import { EMAIL_EVENT_COLUMNS, LOYALTY_CARD_COLUMNS, ORDER_FACT_COLUMNS, TICKET_COLUMNS, WEB_EVENT_COLUMNS } from "../warehouse/agent-columns";
import { toCamel } from "../warehouse/layers";
import { ROWS, type OntClass, type OntProperty, type OntRows, type OntView, type OntViewColumn, type RowCalc } from "./types";
import { VIEWS } from "./views";

const TYPES: Record<string, Record<string, string>> = {
  order_facts: ORDER_FACT_COLUMNS,
  email_events: EMAIL_EVENT_COLUMNS,
  support_tickets: TICKET_COLUMNS,
  web_events: WEB_EVENT_COLUMNS,
  loyalty_cards: LOYALTY_CARD_COLUMNS,
};
/** The most precise time of a row, which decides what "latest" means. */
const MOMENT: Record<string, string> = { order_facts: "ordered_at", email_events: "event_at", support_tickets: "opened_at", web_events: "event_at", loyalty_cards: "joined_on" };

export const ROW_CALCS: { id: RowCalc; label: string }[] = [
  { id: "count", label: "number of rows" },
  { id: "sum", label: "sum" },
  { id: "avg", label: "average" },
  { id: "latest", label: "latest value" },
];

/** Views a class can read: every shipped view with its own rows. The customer summary is not one of them. */
export const ROW_VIEWS: OntView[] = VIEWS.filter((v) => v.id in TYPES);
export const rowView = (id: string | undefined): OntView | undefined => ROW_VIEWS.find((v) => v.id === id);

/** The view behind a class: the one it names, or the shipped one of a built-in class. */
export const classView = (c: OntClass | undefined): OntView | undefined => (c ? rowView(c.view ?? ROW_VIEWS.find((v) => v.classId === c.id)?.id) : undefined);

export const columnType = (view: string, column: string): string => TYPES[view]?.[toCamel(column)] ?? "";
const NUMERIC = new Set(["BIGINT", "DOUBLE"]);
/** Order numbers and ticket numbers name one row, so they are no value of a customer. */
const isRowId = (c: string) => c === "profile_id" || c === "order_id" || c === "ticket_id" || c === "event_id";

/** The columns a calculation can take. A count takes none. */
export function columnsFor(view: OntView, calc: RowCalc): OntViewColumn[] {
  if (calc === "count") return [];
  return view.columns.filter((c) => !isRowId(c.id) && (calc === "latest" || NUMERIC.has(columnType(view.id, c.id))));
}
/** Columns with a fixed list of values, which can narrow the rows ("only solved tickets"). */
export const narrowingColumns = (view: OntView): OntViewColumn[] => view.columns.filter((c) => c.values?.length);

/** The data type a property gets from its calculation and column. */
export function rowsDatatype(r: OntRows): OntProperty["datatype"] {
  if (r.calc !== "latest") return "number";
  const column = rowView(r.view)?.columns.find((c) => c.id === r.column);
  return column?.values ? "enum" : NUMERIC.has(columnType(r.view, r.column ?? "")) ? "number" : "string";
}

export const isRows = (p: Pick<OntProperty, "binding">): boolean => p.binding === ROWS;
/** Money columns, shown in euro. */
export const isMoney = (p: OntProperty): boolean => isRows(p) && /_eur$/.test(p.rows?.column ?? "") && p.rows?.calc !== "count";

/** SQL name of the value, and the key it comes back under. */
export const rowsColumn = (p: Pick<OntProperty, "id">): string => `rows_${p.id}`;
export const valueKey = (p: OntProperty): string => (isRows(p) ? toCamel(rowsColumn(p)) : p.binding);

/** Why a property can't read rows the way it says, or null. Checked in the studio and again before any SQL is written. */
export function rowsProblem(p: OntProperty): string | null {
  const r = p.rows;
  if (!r) return `"${p.label}" reads rows, but does not say from which view`;
  const view = rowView(r.view);
  if (!view) return `"${p.label}" reads "${r.view}", which is not one of the views a class can use (${ROW_VIEWS.map((v) => v.id).join(", ")})`;
  if (!/^[a-z0-9_]{1,80}$/.test(p.id)) return `"${p.label}" needs an id of lower case letters, digits and underscores`;
  if (!ROW_CALCS.some((c) => c.id === r.calc)) return `"${p.label}" needs a calculation: ${ROW_CALCS.map((c) => c.id).join(", ")}`;
  if (r.calc === "count" ? r.column !== undefined : !columnsFor(view, r.calc).some((c) => c.id === r.column))
    return r.calc === "count" ? `"${p.label}" counts rows, so it takes no column` : `"${p.label}" can't take the ${ROW_CALCS.find((c) => c.id === r.calc)!.label} of "${r.column ?? ""}" in ${view.label}`;
  if (r.where && !narrowingColumns(view).some((c) => c.id === r.where!.column && c.values!.includes(r.where!.value))) return `"${p.label}" keeps only rows where ${r.where.column} is "${r.where.value}", which ${view.label} does not have`;
  if (p.datatype !== rowsDatatype(r) && !(p.datatype === "string" && rowsDatatype(r) === "enum")) return `"${p.label}" is a ${rowsDatatype(r)}, not a ${p.datatype}`;
  return null;
}

/** "average of csat over support tickets where status is solved" */
export function rowsWords(r: OntRows): string {
  const name = rowView(r.view)?.label.toLowerCase() ?? r.view;
  const calc = { count: `number of ${name}`, sum: `sum of ${r.column} over ${name}`, avg: `average of ${r.column} over ${name}`, latest: `${r.column} of the latest of ${name}` }[r.calc] ?? r.calc;
  return `${calc}${r.where ? ` where ${r.where.column} is ${r.where.value}` : ""}`;
}

export const rowsMoment = (view: string): string => MOMENT[view];
