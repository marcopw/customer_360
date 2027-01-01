/**
 * Reads the syntax tree of a model's SQL and decides whether it may run (ADR 0043).
 *
 * The tree comes from DuckDB's own parser, so what is checked is what runs. Placeholders are
 * parsed as marker tables and functions (see placeholders.ts), which makes "is the ontology's
 * definition used, and where" a question about the tree, not about text. The walk only accepts the
 * node types it knows: anything else is refused, so a new SQL feature is never let through unseen.
 *
 * While walking, every output column gets an origin: the customer key, a column of a view, a count
 * of customers, and so on. Origins decide which joins are allowed, whether rows would be counted
 * twice, and which counts can serve as the base of a percentage or as a group size.
 */
import type { Ontology, OntMetric, OntView } from "../../ontology/types";
import { viewsOf } from "../../ontology/views";
import { columnId, MARK, type Placeholder } from "./placeholders";

export class SqlRefused extends Error {}
const refuse = (message: string): never => {
  throw new SqlRefused(message);
};

type Node = Record<string, unknown>;

export interface Origin {
  kind: "key" | "column" | "date" | "customers" | "count" | "measure" | "average" | "rate" | "position" | "other";
  /** Which column it is, so two sides of a join can be compared. */
  id?: string;
  unit?: "eur" | "pct";
  /** A count of only part of the rows (FILTER, CASE): fine to divide, not a group size. */
  partial?: boolean;
}

export interface Usage {
  id: string;
  /** Reached only through NOT, or inside an OR, where the definition may not narrow anything. */
  negated: boolean;
  optional: boolean;
}

export interface MetricPlace {
  view: string;
  alias: string;
}

export interface Analysis {
  columns: { name: string; origin: Origin }[];
  /** one = a single total; customers = one row per customer; groups = anything else. */
  grain: "one" | "customers" | "groups";
  /** No customer can appear on two rows. */
  perCustomer: boolean;
  segments: Usage[];
  rankings: string[];
  metrics: Map<number, MetricPlace>;
  views: Set<string>;
  /** view.column for every column read. */
  read: Set<string>;
  /** Text values and dates written in the SQL. */
  literals: string[];
  /** Columns the model sums or averages itself instead of using a metric. */
  ownSums: Set<string>;
  /** Why a join already threw out the customers that the base of this percentage should hold, if it did. */
  shrunkBase: (part: Origin, base: Origin) => string | undefined;
}

interface Column {
  name: string;
  origin: Origin;
}
interface Source {
  alias: string;
  view?: OntView;
  columns: Column[];
  /** Origin ids that identify one row, or undefined when rows can repeat. */
  uniqueOn?: string[];
  single: boolean;
  derived: boolean;
}
interface Select {
  columns: Column[];
  uniqueOn?: string[];
  single: boolean;
  grain: Analysis["grain"];
}
interface Scope {
  sources: Source[];
  aliases: Map<string, Origin>;
  outer?: Scope;
  /** Equalities between a column of this query and one of the query around it. */
  links: [Origin, Origin][];
  usedOuter: boolean;
  /** Columns fixed to one value by an AND condition (n = 1), as [alias, column]. */
  pins: [string | undefined, string][];
  /** view.column read in this very query, its join conditions included. */
  here: Set<string>;
  /** The optional side of an outer join: a customer without a row there stays. */
  nullable: Set<Source>;
  /** The right side of a SEMI or ANTI join: a filter, like IN. */
  aside: Set<Source>;
}
/** One count(DISTINCT customer): whose key it counts, and what else its own condition looks at. */
interface Counted {
  scope: Scope;
  source?: Source;
  all: boolean;
  tests: Set<Source>;
}
interface Ctx {
  negated: boolean;
  optional: boolean;
}

const PERSONAL = new Set(["name", "email", "phone", "postcode", "age", "full_name", "first_name", "last_name", "email_address", "phone_number", "address", "street", "dob", "date_of_birth", "household_id", "subscriber_id", "requester_id", "anonymous_id", "user_id"]);
/** Aggregates that count or add rows, so a repeated row changes the result. */
const ADDS_UP = new Set(["count", "count_star", "sum", "avg", "mean", "median", "quantile_cont", "stddev", "stddev_samp", "mode"]);
const AGGREGATES = new Set([...ADDS_UP, "min", "max", "any_value", "bool_or", "bool_and", "arg_min", "arg_max", "first", "last"]);
const AVERAGES = new Set(["avg", "mean"]);
const SCALARS = new Set(
  "abs round floor ceil ceiling trunc greatest least nullif coalesce lower upper trim list_contains contains starts_with concat date_diff datediff date_trunc date_part datepart date_add date_sub year month quarter week day dayofweek isodow dayname monthname strftime make_date to_days to_weeks to_months to_years if ifnull length".split(" "),
);
const WINDOWS = new Set([...AGGREGATES, "row_number", "rank", "dense_rank", "lag", "lead", "first_value", "last_value", "ntile"]);
const OPERATORS = new Set(["+", "-", "*", "/", "//", "%", "||", "~~", "!~~", "~~*", "!~~*"]);
const DATE_PARTS = new Set(["date_trunc", "date_add", "date_sub", "strftime", "make_date", "year", "month", "quarter", "week", "date_part"]);
/** order_facts columns that say which orders are meant. */
const ORDER_CHOICE = ["is_placed", "is_fulfilled", "is_returned", "status", "net_eur"];
/** 1/0 columns: their average is a percentage without a base. */
const FLAG = /^is_/;

const KEY: Origin = { kind: "key", id: "key" };
const OTHER: Origin = { kind: "other" };
const MONEY = new Set(["net_eur", "revenue", "clv"]);

function viewColumns(v: OntView): Column[] {
  return v.columns.map((c) => ({
    name: c.id,
    origin: c.id === v.key ? KEY : c.id === v.date || c.id === "order_month" || c.id.endsWith("_at") ? { kind: "date", id: `${v.id}.${c.id}` } : { kind: "column", id: `${v.id}.${c.id}`, ...(MONEY.has(c.id) ? { unit: "eur" as const } : c.id === "churn_risk" ? { unit: "pct" as const } : {}) },
  }));
}

const CONTROL_KEYS = new Set(["type", "modifiers", "cte_map", "select_list", "from_table", "where_clause", "group_expressions", "group_sets", "aggregate_handling", "having", "qualify"]);

export function analyze(ast: { statements?: unknown[] }, o: Ontology, placeholders: Placeholder[]): Analysis {
  const views = new Map(viewsOf(o).map((v) => [v.id, v]));
  const out: Pick<Analysis, "segments" | "rankings" | "metrics" | "views" | "read" | "literals" | "ownSums"> = { ownSums: new Set(), segments: [], rankings: [], metrics: new Map(), views: new Set(), read: new Set(), literals: [] };
  if ((ast.statements?.length ?? 0) !== 1) refuse("Send one SELECT statement.");

  // what the ontology already computes, by calculation and column, so it is not calculated by hand
  const metricOf = new Map<string, OntMetric>();
  for (const m of o.metrics) {
    if (m.calc.kind === "count" || m.calc.kind === "ratio") continue;
    const property = m.calc.property;
    const p = o.properties.find((x) => x.id === property);
    if (!p) continue;
    const id = columnId(p);
    if (!metricOf.has(`${m.calc.kind} ${id}`)) metricOf.set(`${m.calc.kind} ${id}`, m);
  }

  type Ctes = Map<string, { node: Node; ctes: Ctes; done: Map<string, Select> }>;
  const unread = new Set<string>();
  const counted = new WeakMap<Origin, Counted>();
  /** Per query: the sources every customer must have a row in to be counted at all. */
  const required = new Map<Scope, Set<Source>>();

  const pathOf = (n: Node): string[] => (n.qualified_name as { path?: string[] } | undefined)?.path ?? [];

  // ---- queries ----
  function query(n: Node, outerCtes: Ctes, outer: Scope | undefined, ctx: Ctx): { result: Select; scope?: Scope } {
    const ctes: Ctes = new Map(outerCtes);
    for (const { key, value } of ((n.cte_map as { map?: { key: string; value: Node }[] })?.map ?? [])) {
      const name = key.toLowerCase();
      if (views.has(name) || name.startsWith(MARK)) refuse(`"${key}" is the name of a view. Give your own subquery another name.`);
      if (value.aliases || value.key_targets) refuse("Name the columns inside the subquery, not after its name.");
      const node = value.query_node as Node | undefined;
      if (!node) return refuse("That WITH form is not supported.");
      ctes.set(name, { node, ctes: new Map(ctes), done: new Map() });
      unread.add(name);
    }
    if (n.type === "SET_OPERATION_NODE") {
      const kids = ((n.children as Node[] | undefined) ?? [n.left as Node, n.right as Node]).filter(Boolean).map((k) => query(k, ctes, outer, ctx).result);
      if (kids.some((k) => k.columns.length !== kids[0].columns.length)) refuse("Both sides of a UNION need the same columns.");
      return { result: { columns: kids[0].columns.map((c, i) => ({ name: c.name, origin: kids.every((k) => JSON.stringify(k.columns[i].origin) === JSON.stringify(c.origin)) ? c.origin : OTHER })), single: false, grain: "groups" } };
    }
    if (n.type !== "SELECT_NODE") return refuse("Only plain SELECT queries can be checked. Rewrite it without recursion, PIVOT or VALUES.");
    for (const k of Object.keys(n)) if (!CONTROL_KEYS.has(k)) refuse(`The clause ${k.replace(/_/g, " ")} can't be checked, so it is not allowed.`);
    return select(n, ctes, outer, ctx);
  }

  function select(n: Node, ctes: Ctes, outer: Scope | undefined, ctx: Ctx): { result: Select; scope: Scope } {
    const scope: Scope = { sources: [], aliases: new Map(), outer, links: [], usedOuter: false, here: new Set(), nullable: new Set(), aside: new Set(), pins: pinned(n.where_clause as Node | undefined) };
    const many = new Set<Source>();
    if (n.from_table && (n.from_table as Node).type !== "EMPTY") scope.sources = from(n.from_table as Node, ctes, scope, many, ctx);
    const here = scope.here;

    // ---- expressions ----
    const lookup = (names: string[], s: Scope | undefined): { origin: Origin; source?: Source } | undefined => {
      if (!s) return undefined;
      const name = names[names.length - 1].toLowerCase();
      const alias = names.length === 2 ? names[0].toLowerCase() : undefined;
      const hits = s.sources.filter((x) => !alias || x.alias === alias).flatMap((x) => x.columns.filter((c) => c.name.toLowerCase() === name).map((c) => ({ origin: c.origin, source: x })));
      if (hits.length) return hits[0];
      if (!alias && s.aliases.has(name)) return { origin: s.aliases.get(name)! };
      return undefined;
    };
    const column = (e: Node): { origin: Origin; source?: Source; outer: boolean } => {
      const names = (e.column_names as string[]) ?? [];
      if (names.length > 2) refuse(`Write ${names.join(".")} as alias.column.`);
      const own = lookup(names, scope);
      const found = own ?? lookup(names, scope.outer);
      if (!found) {
        const last = names[names.length - 1].toLowerCase();
        if (PERSONAL.has(last)) refuse(`${last} is personal data and is not available here, for any role.`);
        if (["current_date", "current_timestamp", "today", "now"].includes(last)) refuse("The data has a fixed last day. Write that date instead of today's.");
        return refuse(`There is no column ${names.join(".")}. Use only the columns listed for each view.`);
      }
      if (!own) scope.usedOuter = true;
      if (found.source?.view) {
        const id = `${found.source.view.id}.${names[names.length - 1].toLowerCase()}`;
        out.read.add(id);
        here.add(id);
      }
      return { ...found, outer: !own };
    };
    const args = (e: Node) => ((e.arguments as { expression: Node }[] | undefined) ?? []).map((a) => a.expression);
    /** Sources an expression reads, not looking inside subqueries. */
    const reads = (e: unknown, into = new Set<Source>()): Set<Source> => {
      if (Array.isArray(e)) e.forEach((x) => reads(x, into));
      else if (e && typeof e === "object") {
        const x = e as Node;
        if (x.class === "SUBQUERY") return into;
        if (x.class === "COLUMN_REF") {
          const s = lookup(x.column_names as string[], scope)?.source;
          if (s) into.add(s);
        }
        Object.values(x).forEach((v) => reads(v, into));
      }
      return into;
    };
    const oneRowPerCustomer = () => scope.sources.length > 0 && many.size === 0 && scope.sources.some((s) => s.uniqueOn?.join() === "key");

    const aggregate = (e: Node, name: string): Origin => {
      const a = args(e);
      const partial = !!e.filter;
      const inner = a.map((x) => expr(x, plainCtx));
      if (e.filter) expr(e.filter as Node, plainCtx);
      if (AVERAGES.has(name) && a[0]) {
        const flag = a[0].class === "CASE" || (a[0].class === "CAST" && ["COMPARISON", "CONJUNCTION", "OPERATOR", "SUBQUERY"].includes(String((a[0].child as Node).class))) || (a[0].class === "COLUMN_REF" && FLAG.test(String((a[0].column_names as string[]).at(-1))));
        if (flag) refuse("The average of a 1/0 value is a percentage without its base group. Return both counts and name the percentage in ratios.");
      }
      if (ADDS_UP.has(name) && !name.startsWith("count")) for (const x of inner) if (x.id) out.ownSums.add(x.id);
      const distinct = e.distinct === true;
      if (!partial && !distinct && inner[0]?.id && a[0].class === "COLUMN_REF") {
        const kind = name === "sum" ? "sum" : AVERAGES.has(name) ? "avg" : name === "median" ? "median" : undefined;
        const same = kind && metricOf.get(`${kind} ${inner[0].id}`);
        if (same) refuse(`That is the metric "${same.label}". Use {{metric:${same.id}}} for it, in a SELECT that reads the view directly.`);
      }
      if (name === "count" && distinct) {
        if (inner[0]?.kind !== "key") return { kind: "count" };
        const all = !partial && a[0].class === "COLUMN_REF";
        const origin: Origin = { kind: "customers", ...(all ? {} : { partial: true }) };
        counted.set(origin, { scope, all, source: a[0].class === "COLUMN_REF" ? column(a[0]).source : undefined, tests: reads([e.filter, all ? undefined : a[0]]) });
        return origin;
      }
      if (ADDS_UP.has(name) && !distinct && many.size) {
        const used = reads(a);
        if (many.size > 1) refuse(`This joins two lists that each have several rows per customer (${[...many].map((s) => s.alias).join(" and ")}), so ${name.replace("count_star", "count(*)")} would count rows more than once. Use IN (SELECT ...) or EXISTS for one of them, or count(DISTINCT ...).`);
        if ([...used].some((s) => !many.has(s))) refuse(`${name} over ${[...used].filter((s) => !many.has(s)).map((s) => s.alias).join(", ")} would repeat its rows once for each row of ${[...many][0].alias}. Compute it before the join, or filter with IN (SELECT ...).`);
      }
      if (name === "count_star") return oneRowPerCustomer() ? { kind: "customers", ...(partial ? { partial } : {}) } : { kind: "count" };
      if (name === "count") return oneRowPerCustomer() ? { kind: "customers", partial: true } : { kind: "count" };
      if (name === "sum") {
        if (a[0]?.class === "CASE" && oneRowPerCustomer() && caseIsFlag(a[0])) return { kind: "customers", partial: true };
        return inner[0]?.kind === "count" || (a[0]?.class === "CASE" && caseIsFlag(a[0])) || (a[0]?.class === "COLUMN_REF" && FLAG.test(String((a[0].column_names as string[]).at(-1)))) ? { kind: "count" } : { kind: "measure", id: inner[0]?.id, unit: inner[0]?.unit };
      }
      if (["min", "max", "any_value", "first", "last"].includes(name)) return inner[0]?.kind === "date" ? { kind: "date" } : inner[0]?.kind === "key" ? OTHER : { kind: "other", unit: inner[0]?.unit };
      return { kind: "average", unit: inner[0]?.unit };
    };

    const metric = (index: number, e: Node): Origin => {
      const m = o.metrics.find((x) => x.id === placeholders[index].id) as OntMetric;
      if (e.filter || args(e).length || e.distinct) refuse(`{{metric:${m.id}}} is complete as it is. Put its condition in WHERE, not in FILTER.`);
      const place = placeMetric(m, scope.sources, many, o);
      if (typeof place === "string") return refuse(place);
      out.metrics.set(index, place);
      for (const c of ORDER_CHOICE) if (place.view === "order_facts") here.add(`order_facts.${c}`);
      if (m.calc.kind === "count" && !m.calc.grain) return { kind: "customers" };
      if (m.unit === "count") return { kind: "count" };
      return m.unit === "pct" ? { kind: "rate", unit: "pct" } : m.calc.kind === "sum" ? { kind: "measure", id: m.id, unit: m.unit === "eur" ? "eur" : undefined } : { kind: "average", unit: m.unit === "eur" ? "eur" : undefined };
    };

    const plainCtx: Ctx = { negated: false, optional: false };
    function expr(e: Node, c: Ctx): Origin {
      switch (e.class) {
        case "COLUMN_REF":
          return column(e).origin;
        case "CONSTANT": {
          const lit = e.literal as { kind?: string; text?: string } | undefined;
          if (lit?.kind === "STRING" && lit.text !== undefined) out.literals.push(lit.text);
          return OTHER;
        }
        case "CAST": {
          const type = String((e.type_expr as Node | undefined)?.type_name ?? "").toUpperCase();
          const inner = expr(e.child as Node, c);
          return inner.kind === "date" || !["DATE", "TIMESTAMP"].includes(type) ? inner : { kind: "date" };
        }
        case "FUNCTION": {
          const name = String(e.function_name).toLowerCase();
          if (pathOf(e).length > 1) refuse("Functions can't be named with a schema.");
          if (name.startsWith(`${MARK}metric_`)) return metric(Number(name.slice(`${MARK}metric_`.length)), e);
          if (AGGREGATES.has(name)) return aggregate(e, name);
          const a = args(e);
          if (e.is_operator === true) {
            if (!OPERATORS.has(name)) refuse(`The operator ${name} is not allowed.`);
            if ((name === "/" || name === "//") && a[1] && a[1].class !== "CONSTANT") refuse("Don't divide in the SQL. Return the two values as columns and name them in ratios, so the answer shows what the percentage is of.");
            const parts = a.map((x) => expr(x, c));
            return parts.find((p) => p.kind === "date") ?? { kind: "other", unit: parts.find((p) => p.unit === "eur")?.unit };
          }
          if (!SCALARS.has(name)) refuse(["now", "today", "current_date", "get_current_timestamp"].includes(name) ? "The data has a fixed last day. Write that date instead of today's." : `The function ${name} is not on the allowed list.`);
          const parts = a.map((x) => expr(x, c));
          if (DATE_PARTS.has(name)) return parts.some((p) => p.kind === "date") ? { kind: "date" } : OTHER;
          if (["round", "abs", "coalesce", "floor", "ceil"].includes(name)) return { ...(parts[0] ?? OTHER), id: undefined };
          return OTHER;
        }
        case "WINDOW": {
          const name = String(e.function_name ?? "").toLowerCase();
          if (!WINDOWS.has(name)) refuse(`The window function ${name} is not on the allowed list.`);
          if (ADDS_UP.has(name) && many.size) refuse("A running total over joined rows can count a row more than once. Compute it before the join.");
          const by = (e.partitions as Node[] | undefined) ?? [];
          for (const k of ["arguments", "partitions", "orders", "filter_expr", "filter"]) for (const x of [e[k] ?? []].flat() as Node[]) expr((x.expression as Node) ?? x, plainCtx);
          for (const k of ["start_expr", "end_expr", "offset_expr", "default_expr"]) if (e[k]) expr(e[k] as Node, plainCtx);
          // row_number() per customer numbers each customer's rows: (customer, number) is one row
          if (name === "row_number" && by.length === 1 && by[0].class === "COLUMN_REF" && column(by[0]).origin.kind === "key") return { kind: "position", id: "n per customer" };
          return OTHER;
        }
        case "CASE": {
          const outs: { origin: Origin; node: Node }[] = [];
          for (const ck of e.case_checks as { when_expr: Node; then_expr: Node }[]) {
            expr(ck.when_expr, plainCtx);
            outs.push({ origin: expr(ck.then_expr, plainCtx), node: ck.then_expr });
          }
          if (e.else_expr) outs.push({ origin: expr(e.else_expr as Node, plainCtx), node: e.else_expr as Node });
          const real = outs.filter((x) => !isNull(x.node));
          return real.length && real.every((x) => x.origin.kind === "key") ? KEY : { kind: "other", unit: real.find((x) => x.origin.unit)?.origin.unit };
        }
        case "COMPARISON": {
          const [l, r] = [e.left as Node, e.right as Node];
          const [a, b] = [expr(l, c), expr(r, c)];
          if (e.type === "COMPARE_EQUAL" && l.class === "COLUMN_REF" && r.class === "COLUMN_REF" && c.optional === ctx.optional && c.negated === ctx.negated && column(l).outer !== column(r).outer) scope.links.push([a, b]);
          return OTHER;
        }
        case "BETWEEN":
          for (const k of ["input", "lower", "upper"]) expr(e[k] as Node, c);
          return OTHER;
        case "CONJUNCTION":
          for (const x of e.children as Node[]) expr(x, e.type === "CONJUNCTION_OR" ? { ...c, optional: true } : c);
          return OTHER;
        case "OPERATOR": {
          const type = String(e.type);
          if (!["OPERATOR_NOT", "OPERATOR_IS_NULL", "OPERATOR_IS_NOT_NULL", "OPERATOR_COALESCE", "OPERATOR_NULLIF", "COMPARE_IN", "COMPARE_NOT_IN"].includes(type)) refuse(`The operator ${type.replace("OPERATOR_", "").toLowerCase()} is not allowed.`);
          const parts = ((e.children as Node[]) ?? []).map((x) => expr(x, type === "OPERATOR_NOT" ? { ...c, negated: !c.negated } : c));
          return type === "OPERATOR_COALESCE" ? { ...parts[0], id: parts[0].kind === "key" ? "key" : undefined } : OTHER;
        }
        case "SUBQUERY":
          return subquery(e, c);
        default:
          return refuse(`This part of the SQL can't be checked (${String(e.class).toLowerCase()}), so it is not allowed.`);
      }
    }

    function subquery(e: Node, c: Ctx): Origin {
      const node = (e.subquery as Node).node as Node;
      const { result, scope: inner } = query(node, ctes, scope, c);
      if (inner?.usedOuter && !inner.links.some(([a, b]) => a.kind === "key" && b.kind === "key")) refuse("A subquery that looks at the row around it must match the customer: add profile_id = the outer customer key.");
      if (e.subquery_type === "EXISTS" || e.subquery_type === "NOT_EXISTS") {
        if (!inner?.usedOuter) refuse("EXISTS without a match on the customer is true for everybody. Match profile_id with the outer customer key.");
        return OTHER;
      }
      if (e.subquery_type === "ANY") {
        const left = expr(e.child as Node, c);
        const right = result.columns[0]?.origin ?? OTHER;
        if (left.kind === "key" || right.kind === "key") {
          if (left.kind !== right.kind) refuse("IN compares a customer key with something that is not one.");
        } else if (!left.id || left.id !== right.id) refuse("IN (SELECT ...) must compare the customer key, or the same column on both sides.");
        return OTHER;
      }
      if (e.subquery_type !== "SCALAR") refuse("That kind of subquery can't be checked. Use IN, EXISTS or a single value.");
      return result.columns[0]?.origin ?? OTHER;
    }

    if (n.where_clause) expr(n.where_clause as Node, ctx);
    // a condition in WHERE on the optional side of a LEFT JOIN drops the customers without a row there after all
    const demanded = (e: Node | undefined): Source[] => {
      if (!e) return [];
      if (e.type === "CONJUNCTION_AND") return (e.children as Node[]).flatMap(demanded);
      if (e.class === "SUBQUERY") return e.subquery_type === "ANY" ? [...reads(e.child)] : [];
      const plain = e.class === "BETWEEN" || e.type === "OPERATOR_IS_NOT_NULL" || e.type === "COMPARE_IN" || (e.class === "COMPARISON" && !String(e.type).includes("DISTINCT"));
      return plain && !/"(?:OPERATOR_COALESCE|OPERATOR_IS_NULL|CASE_EXPR)"|"function_name":"(?:coalesce|ifnull)"/.test(JSON.stringify(e)) ? [...reads(e)] : [];
    };
    const wanted = new Set(demanded(n.where_clause as Node | undefined));
    required.set(scope, new Set(scope.sources.filter((s) => !s.single && !scope.aside.has(s) && (!scope.nullable.has(s) || wanted.has(s)))));

    // ---- output columns, with aliases usable in GROUP BY, HAVING and ORDER BY ----
    const list = n.select_list as Node[];
    const columns: Column[] = [];
    for (const [i, e] of list.entries()) {
      if (e.class === "STAR") {
        if (Object.keys(e).some((k) => !["class", "type", "relation_name", "query_location", "query_location_length"].includes(k))) refuse("Name the columns instead of using a star with changes.");
        const rel = e.relation_name ? String(e.relation_name).toLowerCase() : undefined;
        for (const s of scope.sources.filter((x) => !rel || x.alias === rel)) {
          columns.push(...s.columns);
          if (s.view) for (const c of s.columns) out.read.add(`${s.view.id}.${c.name}`);
        }
        continue;
      }
      const origin = expr(e, plainCtx);
      const name = String(e.alias ?? (e.class === "COLUMN_REF" ? (e.column_names as string[]).at(-1) : `column_${i + 1}`));
      columns.push({ name, origin });
      if (e.alias) scope.aliases.set(name.toLowerCase(), origin);
    }
    const groups = ((n.group_expressions as Node[] | undefined) ?? []).map((g) => {
      if (g.class === "CONSTANT") return columns[Number((g.literal as { text?: string })?.text) - 1]?.origin ?? OTHER;
      return expr(g, plainCtx);
    });
    if (n.having) expr(n.having as Node, plainCtx);
    if (n.qualify) expr(n.qualify as Node, plainCtx);
    let distinct = false;
    for (const mod of (n.modifiers as Node[] | undefined) ?? []) {
      if (mod.type === "DISTINCT_MODIFIER") {
        if (mod.distinct_on_targets) refuse("Use GROUP BY or row_number() instead of DISTINCT ON.");
        distinct = true;
      } else if (mod.type === "ORDER_MODIFIER") for (const x of mod.orders as { expression: Node }[]) expr(x.expression, plainCtx);
      else if (mod.type !== "LIMIT_MODIFIER") refuse("That way of limiting rows is not allowed. Use LIMIT.");
    }

    const usesOrders = scope.sources.some((s) => s.view?.id === "order_facts");
    if (usesOrders && !ORDER_CHOICE.some((c) => here.has(`order_facts.${c}`))) refuse("Say which orders count: add is_placed = 1 for purchases (cancelled orders are not purchases), or filter on status.");

    // ---- what one row of the result is ----
    const aggregates = groups.length > 0 || n.aggregate_handling === "FORCE_AGGREGATES" || [...list, n.having].some((e) => hasAggregate(e));
    let result: Select;
    if (n.aggregate_handling === "FORCE_AGGREGATES" && !groups.length) return refuse("Name the columns in GROUP BY.");
    if (aggregates && !groups.length) result = { columns, single: true, grain: "one", uniqueOn: [] };
    else if (groups.length) {
      const ids = groups.map((g) => g.id);
      result = { columns, single: false, uniqueOn: ids.every(Boolean) ? (ids as string[]) : undefined, grain: columns.some((c) => c.origin.kind === "key") ? "customers" : "groups" };
    } else {
      const single = scope.sources.length === 0 || scope.sources.every((s) => s.single);
      const hasKey = columns.some((c) => c.origin.kind === "key");
      const numbered = columns.find((c) => c.origin.id === "n per customer");
      const q = n.qualify as Node | undefined;
      const first = q?.type === "COMPARE_EQUAL" && (q.right as Node).class === "CONSTANT" && ((q.left as Node).class === "WINDOW" || (q.left as Node).class === "COLUMN_REF") && expr(q.left as Node, plainCtx).id === "n per customer";
      const plainUnique = scope.sources.length === 1 || many.size === 0 ? scope.sources[0]?.uniqueOn?.filter((id) => !scope.sources[0].columns.some((c) => c.origin.id === id && id !== "key" && scope.pins.some(([a, name]) => (!a || a === scope.sources[0].alias) && name === c.name.toLowerCase()))) : undefined;
      const uniqueOn = first ? ["key"] : plainUnique ? plainUnique : numbered ? ["key", "n per customer"] : distinct ? (columns.every((c) => c.origin.id) ? columns.map((c) => c.origin.id!) : undefined) : undefined;
      result = { columns, single, uniqueOn: uniqueOn?.every((id) => columns.some((c) => c.origin.id === id)) ? uniqueOn : undefined, grain: single ? "one" : hasKey ? "customers" : "groups" };
    }
    return { result, scope };
  }

  // ---- FROM ----
  function from(t: Node, ctes: Ctes, scope: Scope, many: Set<Source>, ctx: Ctx): Source[] {
    if (t.sample) refuse("Sampling is not allowed: the answer would change every time.");
    if (t.column_name_alias) refuse("Rename columns in the SELECT, not after the table name.");
    const alias = String(t.alias ?? t.table_name ?? "").toLowerCase();
    if (t.type === "BASE_TABLE") {
      const path = pathOf(t);
      const name = String(t.table_name).toLowerCase();
      if (path.length > 1 || t.schema_name || t.catalog_name) refuse(`Name views without a schema: ${name}, not ${path.join(".")}.`);
      if (name.startsWith(MARK)) return [marker(name, alias, ctx)];
      const cte = ctes.get(name);
      if (cte) {
        unread.delete(name);
        // read once for each way it is used, so a definition inside it counts as negated or optional there
        const way = JSON.stringify(ctx);
        const done = cte.done.get(way) ?? query(cte.node, cte.ctes, undefined, ctx).result;
        cte.done.set(way, done);
        return [{ alias, columns: done.columns, uniqueOn: done.uniqueOn, single: done.single, derived: true }];
      }
      const v = views.get(name);
      if (!v) return refuse(`There is no view ${name}. The views are ${[...views.keys()].join(", ")}.`);
      out.views.add(v.id);
      return [{ alias, view: v, columns: viewColumns(v), uniqueOn: v.id === "customers" ? ["key"] : undefined, single: false, derived: false }];
    }
    if (t.type === "SUBQUERY") {
      const r = query((t.subquery as Node).node as Node, ctes, undefined, ctx).result;
      return [{ alias, columns: r.columns, uniqueOn: r.uniqueOn, single: r.single, derived: true }];
    }
    if (t.type !== "JOIN") return refuse("Read from the listed views only: table functions and VALUES are not allowed.");
    // the optional side of an outer join narrows nothing, so a definition there does not count
    const outerJoin = String(t.join_type);
    const loose = { ...ctx, optional: true };
    const left = from(t.left as Node, ctes, scope, many, ["RIGHT", "OUTER", "FULL"].includes(outerJoin) ? loose : ctx);
    const right = from(t.right as Node, ctes, scope, many, outerJoin === "ANTI" ? { ...ctx, negated: !ctx.negated } : ["LEFT", "OUTER", "FULL"].includes(outerJoin) ? loose : ctx);
    if (!["INNER", "LEFT", "RIGHT", "OUTER", "FULL", "SEMI", "ANTI"].includes(String(t.join_type))) refuse(`A ${String(t.join_type).toLowerCase()} join is not allowed.`);
    if (["LEFT", "OUTER", "FULL"].includes(outerJoin)) right.forEach((s) => scope.nullable.add(s));
    if (["RIGHT", "OUTER", "FULL"].includes(outerJoin)) left.forEach((s) => scope.nullable.add(s));
    if (["SEMI", "ANTI"].includes(outerJoin)) right.forEach((s) => scope.aside.add(s));
    const both = [...left, ...right];
    const duplicate = both.find((s, i) => both.findIndex((x) => x.alias === s.alias) !== i);
    if (duplicate) refuse(`Two tables share the name ${duplicate.alias}. Give each its own alias.`);
    scope.pins.push(...pinned(t.condition as Node | undefined));
    const trivial = left.every((s) => s.single) || right.every((s) => s.single);
    const pairs = joinPairs(t, left, right);
    if (!pairs.length) {
      if (trivial && (t.ref_type === "CROSS" || t.ref_type === "REGULAR")) return finish();
      return refuse(`Join ${right.map((s) => s.alias).join(", ")} on the customer: the ontology connects ${right.map((s) => s.view?.label ?? s.alias).join(", ")} through the customer key (${both.filter((s) => s.columns.some((c) => c.origin.kind === "key")).map((s) => `${s.alias}.${s.columns.find((c) => c.origin.kind === "key")!.name}`).join(" = ")}).`);
    }
    if (t.ref_type !== "REGULAR") refuse("Use JOIN ... ON with the customer key.");
    if (!pairs.some(([a, b]) => joinable(a, b))) refuse(`This join does not follow the ontology. Views connect through the customer key only; your own subqueries can also join on the same column.`);
    for (const [side, i] of [[left, 0], [right, 1]] as const) {
      for (const s of side) {
        const fixed = s.columns.filter((c) => scope.pins.some(([a, name]) => (!a || a === s.alias) && name === c.name.toLowerCase())).map((c) => c.origin.id);
        const on = new Set(pairs.filter((p) => p[i].source === s && joinable(p[0], p[1])).map((p) => p[i].origin.id));
        if (on.size && !(s.uniqueOn && s.uniqueOn.every((id) => on.has(id) || fixed.includes(id)))) many.add(s);
      }
    }
    return finish();

    /** The ON condition is an expression too: check it with both sides in scope. */
    function finish(): Source[] {
      if (t.condition) checkCondition(t.condition as Node, both, scope.here);
      return both;
    }
  }

  type End = { origin: Origin; source: Source };
  const joinable = (a: End, b: End) => {
    if (a.origin.kind === "key" && b.origin.kind === "key") return true;
    if (!a.source.derived && !b.source.derived) return false;
    return (!!a.origin.id && a.origin.id === b.origin.id) || (a.origin.kind === "date" && b.origin.kind === "date" && a.source.derived && b.source.derived);
  };

  function joinPairs(t: Node, left: Source[], right: Source[]): [End, End][] {
    const end = (names: string[], side: Source[]): End | undefined => {
      const alias = names.length === 2 ? names[0].toLowerCase() : undefined;
      const name = names.at(-1)!.toLowerCase();
      for (const s of side) if (!alias || s.alias === alias) for (const c of s.columns) if (c.name.toLowerCase() === name) return { origin: c.origin, source: s };
      return undefined;
    };
    const pairs: [End, End][] = [];
    for (const u of (t.using_columns as string[] | undefined) ?? []) {
      const [a, b] = [end([u], left), end([u], right)];
      if (a && b) pairs.push([a, b]);
    }
    const visit = (e: Node | undefined) => {
      if (!e) return;
      if (e.class === "CONJUNCTION" && e.type === "CONJUNCTION_AND") return (e.children as Node[]).forEach(visit);
      const [l, r] = [e.left as Node | undefined, e.right as Node | undefined];
      if (e.type !== "COMPARE_EQUAL" || l?.class !== "COLUMN_REF" || r?.class !== "COLUMN_REF") return;
      const [ln, rn] = [l.column_names as string[], r.column_names as string[]];
      const straight = [end(ln, left), end(rn, right)] as const;
      const swapped = [end(rn, left), end(ln, right)] as const;
      const [a, b] = straight[0] && straight[1] ? straight : swapped;
      if (a && b) pairs.push([a, b]);
    };
    visit(t.condition as Node | undefined);
    return pairs;
  }

  function checkCondition(condition: Node, sources: Source[], here: Set<string>) {
    const names = new Map(sources.map((s) => [s.alias, s]));
    const walk = (e: unknown): void => {
      if (Array.isArray(e)) return e.forEach(walk);
      if (!e || typeof e !== "object") return;
      const x = e as Node;
      if (x.class === "SUBQUERY") refuse("Put a subquery in WHERE, not in a join condition.");
      if (x.class === "FUNCTION" && !(x.is_operator === true && OPERATORS.has(String(x.function_name)) && !["/", "//"].includes(String(x.function_name))) && !SCALARS.has(String(x.function_name).toLowerCase())) refuse(`${String(x.function_name)} is not allowed in a join condition.`);
      if (x.class !== undefined && !["COLUMN_REF", "CONSTANT", "FUNCTION", "CAST", "COMPARISON", "BETWEEN", "CONJUNCTION", "OPERATOR", "CASE", "TYPE"].includes(String(x.class))) refuse("This join condition can't be checked.");
      if (x.class === "COLUMN_REF") {
        const n = x.column_names as string[];
        const name = n.at(-1)!.toLowerCase();
        const hit = n.length === 2 ? [names.get(n[0].toLowerCase())].filter((s): s is Source => !!s && s.columns.some((c) => c.name.toLowerCase() === name)) : sources.filter((s) => s.columns.some((c) => c.name.toLowerCase() === name));
        if (!hit.length) refuse(PERSONAL.has(name) ? `${name} is personal data and is not available here, for any role.` : `There is no column ${n.join(".")} in this join.`);
        if (hit[0].view) {
          out.read.add(`${hit[0].view.id}.${name}`);
          here.add(`${hit[0].view.id}.${name}`);
        }
      }
      if (x.class === "CONSTANT") {
        const lit = x.literal as { kind?: string; text?: string } | undefined;
        if (lit?.kind === "STRING" && lit.text !== undefined) out.literals.push(lit.text);
      }
      Object.values(x).forEach(walk);
    };
    walk(condition);
  }

  /** {{segment:x}} and {{ranking:x}} as the tables they stand for. */
  function marker(name: string, alias: string, ctx: Ctx): Source {
    const m = new RegExp(`^${MARK}(segment|ranking)_(\\d+)$`).exec(name);
    const p = m && placeholders[Number(m[2])];
    if (!p) return refuse(`There is no view ${name}.`);
    if (p.kind === "segment") {
      out.segments.push({ id: p.id, ...ctx });
      return { alias, columns: [{ name: "id", origin: KEY }], uniqueOn: ["key"], single: false, derived: true };
    }
    out.rankings.push(p.id);
    return { alias, columns: [{ name: "profile_id", origin: KEY }, { name: "position", origin: { kind: "position", id: "position" } }], uniqueOn: ["key"], single: false, derived: true };
  }

  /**
   * "Of everyone who opened an email, how many ordered?" With an inner join only the ones who ordered are left to count,
   * and the answer is always 100%. The same happens in part when the base holds only customers with any order at all.
   */
  const shrunkBase = (part: Origin, base: Origin): string | undefined => {
    const [p, b] = [counted.get(part), counted.get(base)];
    if (!p || !b?.all || !b.source || p.scope !== b.scope || p === b) return undefined;
    const must = required.get(b.scope)!;
    const dated = (s: Source | undefined) => !!s?.view && s.view.id !== "customers";
    const lost = p.all ? (p.source && p.source !== b.source && must.has(p.source) ? p.source : undefined) : dated(b.source) ? [...p.tests].find((s) => s !== b.source && dated(s) && must.has(s)) : undefined;
    return lost && `The join keeps only customers with a matching row in ${lost.alias}, so the base leaves out everyone without one${p.all ? " and the percentage is always 100%" : ""}. Start from ${b.source.alias}, LEFT JOIN ${lost.alias}, and put every condition on ${lost.alias} in ON, not in WHERE. If the base should hold only customers who have one, use IN (SELECT ...) for that.`;
  };

  const { result } = query((ast.statements![0] as Node).node as Node, new Map(), undefined, { negated: false, optional: false });
  if (unread.size) refuse(`The subquery ${[...unread][0]} is never used. Remove it, or use it in the answer.`);
  return { ...out, shrunkBase, columns: result.columns, grain: result.grain, perCustomer: result.uniqueOn?.join() === "key" };
}

const isNull = (e: Node) => e.class === "CONSTANT" && (e.literal as { kind?: string } | undefined)?.kind === "NULL";
/** CASE WHEN ... THEN 1 [ELSE 0] END: a count written as a sum. */
/** Columns an AND condition sets equal to a constant. */
function pinned(e: Node | undefined): [string | undefined, string][] {
  if (!e) return [];
  if (e.class === "CONJUNCTION" && e.type === "CONJUNCTION_AND") return (e.children as Node[]).flatMap(pinned);
  if (e.type !== "COMPARE_EQUAL") return [];
  const [l, r] = [e.left as Node, e.right as Node];
  const col = l.class === "COLUMN_REF" && r.class === "CONSTANT" ? l : r.class === "COLUMN_REF" && l.class === "CONSTANT" ? r : undefined;
  if (!col) return [];
  const names = (col.column_names as string[]).map((x) => x.toLowerCase());
  return [[names.length > 1 ? names.at(-2) : undefined, names.at(-1)!]];
}
const caseIsFlag = (e: Node) => (e.case_checks as { then_expr: Node }[]).every((c) => (c.then_expr.literal as { text?: string } | undefined)?.text === "1") && (!e.else_expr || isNull(e.else_expr as Node) || ((e.else_expr as Node).literal as { text?: string } | undefined)?.text === "0");

/** Whether an expression aggregates, not looking inside subqueries. */
function hasAggregate(e: unknown): boolean {
  if (Array.isArray(e)) return e.some(hasAggregate);
  if (!e || typeof e !== "object") return false;
  const x = e as Node;
  if (x.class === "SUBQUERY") return false;
  if (x.class === "WINDOW") return ["arguments", "partitions", "orders"].some((k) => hasAggregate(x[k]));
  if (x.class === "FUNCTION" && (AGGREGATES.has(String(x.function_name).toLowerCase()) || String(x.function_name).startsWith(`${MARK}metric_`))) return true;
  return Object.values(x).some(hasAggregate);
}

/** Which table of the query a metric is computed on, or why it can't be. */
function placeMetric(m: OntMetric, sources: Source[], many: Set<Source>, o: Ontology): MetricPlace | string {
  const find = (id: string) => sources.find((s) => s.view?.id === id);
  const calc = m.calc;
  const bindings = (calc.kind === "count" ? [] : calc.kind === "ratio" ? [calc.numerator, calc.denominator] : [calc.property]).map((id) => o.properties.find((p) => p.id === id)?.binding ?? "");
  const onOrders = calc.kind === "count" ? calc.grain === "order" : bindings.some((b) => b.startsWith("order."));
  const others = (s: Source) => [...many].filter((x) => x !== s);
  if (calc.kind === "count" && !calc.grain) {
    const s = sources.find((x) => x.view);
    return s ? { view: s.view!.id, alias: s.alias } : `{{metric:${m.id}}} needs one of the listed views in the same SELECT.`;
  }
  const orders = find("order_facts");
  if (orders && (onOrders || m.orderGrain)) return others(orders).length ? `{{metric:${m.id}}} would add up some orders more than once in this join. Filter with IN (SELECT ...) instead.` : { view: "order_facts", alias: orders.alias };
  const dated = m.viewGrain && find(m.viewGrain.view);
  if (dated) return others(dated).length ? `{{metric:${m.id}}} would count some rows more than once in this join. Filter with IN (SELECT ...) instead.` : { view: dated.view!.id, alias: dated.alias };
  const customers = find("customers");
  if (customers && !onOrders) return many.size ? `{{metric:${m.id}}} would count some customers more than once in this join. Filter customers with IN (SELECT ...) instead.` : { view: "customers", alias: customers.alias };
  const where = onOrders ? "order_facts" : [m.viewGrain?.view, "customers", m.orderGrain ? "order_facts" : undefined].filter(Boolean).join(" or ");
  return `{{metric:${m.id}}} is computed on ${where}. Put it in a SELECT that reads that view directly.`;
}
