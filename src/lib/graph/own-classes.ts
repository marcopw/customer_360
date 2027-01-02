/**
 * Classes made in the ontology studio, drawn in the graph from their definition (ADR 0054).
 *
 * The shipped classes each have a node with its own figures in build.ts. Every other class is drawn
 * the same way for all: one node per customer that has data for it, with its properties as facts.
 * Used in the browser too, so it only reads values that are already on the customer row.
 */
import { CATEGORIES } from "../data/reference";
import { eur, fixed } from "../money";
import { relationPath } from "../ontology/path";
import { classView, isMoney, isRows, rowsProblem, valueKey } from "../ontology/rows";
import { PLANNED, type OntClass, type OntProperty, type Ontology } from "../ontology/types";

/** Classes that build.ts draws itself. */
const SHIPPED = new Set(["customer", "household", "order", "product_category", "support_ticket", "email_engagement", "loyalty_membership", "web_session", "source_record"]);
/** Columns that identify a person. Never a fact, whatever a posted ontology calls them. */
const PERSONAL = new Set(["name", "email", "phone", "postcode", "age"]);
export const OWN_CLASS = "own_class";

type Row = Record<string, unknown>;

/** The number of rows a customer has in the view of a class, as a property the SQL compiler can work out. */
export const rowCount = (c: OntClass): OntProperty | null => {
  const view = classView(c);
  if (!view) return null;
  const p: OntProperty = { id: `n__${c.id}`, classId: c.id, label: view.label, synonyms: [], description: "", binding: "rows", rows: { view: view.id, calc: "count" }, datatype: "number", pii: "none", filterable: false, groupable: false };
  return rowsProblem(p) ? null : p;
};

/** Properties of a class that can be shown: bound, per customer, and not personal. */
export const factProps = (o: Ontology, classId: string): OntProperty[] =>
  o.properties.filter((p) => p.classId === classId && p.pii === "none" && p.binding !== PLANNED && !p.binding.startsWith("order.") && !PERSONAL.has(p.binding) && (!isRows(p) || !rowsProblem(p)));

export interface OwnClass {
  c: OntClass;
  /** The class it hangs off, on the shortest path from Customer, and the relation between the two. */
  parent: string;
  relation: { id: string; label: string };
  count: OntProperty | null;
  props: OntProperty[];
}

/** The visitor's classes that are connected to Customer and have data to show. */
export function ownClasses(o: Ontology): OwnClass[] {
  return o.classes.flatMap((c) => {
    if (SHIPPED.has(c.id)) return [];
    const last = relationPath(o, "customer", c.id)?.at(-1);
    const r = o.relations.find((x) => x.id === last);
    const count = rowCount(c);
    const props = factProps(o, c.id);
    if (!r || (!count && !props.length)) return [];
    return [{ c, parent: r.from === c.id ? r.to : r.from, relation: { id: r.id, label: r.label }, count, props }];
  });
}

const given = (v: unknown) => v !== null && v !== undefined && v !== "";
/** How many rows a customer has for the class. A class without a view counts as one when any property has a value. */
export const ownCount = (x: OwnClass, row: Row): number => (x.count ? Number(row[valueKey(x.count)] ?? 0) : x.props.some((p) => given(row[valueKey(p)])) ? 1 : 0);

export function factText(p: OntProperty, v: unknown): string {
  if (!given(v)) return "–";
  const category = p.binding === "topCategory" || p.binding === "categories" || p.rows?.column === "category";
  const word = (x: unknown) => (category ? (CATEGORIES.find((c) => c.id === x)?.label ?? String(x)) : String(x));
  if (Array.isArray(v)) return v.map(word).join(", ") || "–";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return isMoney(p) || ["revenue", "aov", "clv"].includes(p.binding) ? eur(v) : p.binding === "churnRisk" ? `${Math.round(v * 100)}%` : fixed(v, Number.isInteger(v) ? 0 : 1);
  return word(v);
}

export const factsOf = (props: OntProperty[], row: Row): [string, string][] => props.map((p) => [p.label, factText(p, row[valueKey(p)])]);

/** Properties the visitor added to a shipped class. Its own node shows the shipped ones already. */
export const addedProps = (o: Ontology, classId: string): OntProperty[] => factProps(o, classId).filter(isRows);
