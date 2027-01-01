/**
 * The ontology is the contract between business language and data. The agent can only
 * answer through it: words are linked to these elements, plans are validated against them,
 * and policies here decide what may be shown. Editing it changes what the agent can do.
 */

export type PiiClass = "none" | "pii" | "sensitive";
export type Op = "=" | "!=" | ">" | ">=" | "<" | "<=" | "contains";

/** Physical columns the executor can read on a golden customer profile. */
export const BINDINGS = [
  "id", "name", "email", "phone", "postcode", "city", "region", "country", "segment", "orders", "fulfilledOrders", "returns", "revenue", "aov", "clv",
  "churnRisk", "churnBand", "recencyDays", "topCategory", "categories", "emailConsent", "loyaltyTier", "loyaltyPoints", "tickets",
  "avgCsat", "emailSent", "emailOpens", "records", "householdSize", "sessions30d", "age", "nbaRule",
] as const;
/**
 * Columns of the order facts mart (one row per order). A property bound to one of these is on
 * the order grain: only order metrics can use it, and the plan runs over orders, not customers.
 */
export const ORDER_BINDINGS = ["order.channel", "order.storeName", "order.category", "order.status", "order.orderDate", "order.orderMonth", "order.netEur", "order.isFulfilled", "order.isReturned", "order.isPlaced"] as const;
/** The value is worked out per customer from the rows of a view: see OntProperty.rows (ADR 0053). */
export const ROWS = "rows" as const;
export type Binding = (typeof BINDINGS)[number] | (typeof ORDER_BINDINGS)[number] | typeof ROWS;
export const ALL_BINDINGS: readonly string[] = [...BINDINGS, ...ORDER_BINDINGS, ROWS];
/** The grain a binding is read on. */
export const bindingGrain = (b: string): "customer" | "order" => (b.startsWith("order.") ? "order" : "customer");
/**
 * A concept the business has defined but the warehouse does not deliver yet. It can be
 * linked from questions, but the agent abstains and says the data is planned.
 */
export const PLANNED = "planned" as const;

export interface OntClass {
  id: string;
  label: string;
  synonyms: string[];
  description: string;
  owner: string;
  sourceTables: string[];
  /** The view whose rows are this class (one row per ticket, per card). Built-in classes have theirs in views.ts. */
  view?: string;
}

/** How the rows of a view become one value per customer. */
export type RowCalc = "count" | "sum" | "avg" | "latest";
export interface OntRows {
  view: string;
  calc: RowCalc;
  /** The column to add up, average or take the latest of. A count has none. */
  column?: string;
  /** Only rows with this value count ("solved" tickets). */
  where?: { column: string; value: string };
}

export interface OntProperty {
  id: string;
  classId: string;
  label: string;
  synonyms: string[];
  description: string;
  binding: Binding | typeof PLANNED;
  /** With binding "rows": which rows, and how they become one value per customer. */
  rows?: OntRows;
  datatype: "string" | "number" | "boolean" | "enum" | "list" | "date";
  pii: PiiClass;
  filterable: boolean;
  groupable: boolean;
  /** Allowed values the agent may link from text (for enum-like properties). */
  values?: string[];
  /** The allowed values have a natural order (as listed), so charts keep that order instead of sorting by value. */
  ordered?: boolean;
  valueSynonyms?: Record<string, string[]>;
}

export interface OntRelation {
  id: string;
  from: string;
  to: string;
  label: string;
  synonyms: string[];
  cardinality: "1:1" | "1:n" | "n:1" | "n:n";
}

export type MetricCalc =
  /** Counts customers, or orders when grain is "order" (non-cancelled unless the plan filters on order status). */
  | { kind: "count"; grain?: "order" }
  | { kind: "sum"; property: string }
  | { kind: "avg"; property: string }
  /** Middle value after sorting (mean of the two middle values for an even count). Not additive. */
  | { kind: "median"; property: string }
  | { kind: "ratio"; numerator: string; denominator: string };

export interface OntMetric {
  id: string;
  label: string;
  synonyms: string[];
  description: string;
  calc: MetricCalc;
  unit: "eur" | "count" | "pct" | "score" | "number";
  /**
   * The same measure on the order grain, used when a question names a period, channel, store,
   * order category or order status ("revenue last month" is order revenue in that window).
   */
  orderGrain?: { metric: string; status?: "fulfilled" | "returned" };
  /** The same measure over a dated view: rows that match `count`, divided by rows that match `per` when given ("opens divided by sends"). */
  viewGrain?: { view: string; count?: { column: string; value: string }; per?: { column: string; value: string } };
}

export interface Condition {
  property: string;
  op: Op;
  value: string | number | boolean;
}

export interface OntSegment {
  id: string;
  label: string;
  synonyms: string[];
  definition: string;
  conditions: Condition[];
  /** Set on a campaign audience: the next best action rule that decides who gets this campaign (ADR 0034). */
  campaign?: string;
}

export interface OntRanking {
  id: string;
  label: string;
  synonyms: string[];
  description: string;
  property: string;
  order: "desc" | "asc";
  defaultLimit: number;
  /** Who may be ranked, all must hold ("only customers who have ordered"). Absent: every customer. */
  conditions?: Condition[];
}

/** A column of a dated view, described for people and for the model that writes checked SQL. */
export interface OntViewColumn {
  id: string;
  description: string;
  values?: string[];
}

/**
 * A view of dated rows (one per order, email event, ticket or web event) and how it connects to the
 * customer: through a relation of the ontology, on one key (ADR 0042). Joins may only follow these.
 */
export interface OntView {
  id: string;
  classId: string;
  label: string;
  description: string;
  /** The relation that links it to Customer. Absent on the customer view itself. */
  relation?: string;
  /** The column that holds the golden profile id. */
  key: string;
  /** Column with the date of the row. */
  date?: string;
  columns: OntViewColumn[];
}

export type Role = "analyst" | "marketer" | "steward";

export interface OntPolicy {
  id: string;
  label: string;
  description: string;
  kind: "mask_pii" | "consent_for_activation" | "min_group_size";
  roles: Role[];
  params?: Record<string, number | string>;
}

export interface Ontology {
  id: string;
  version: string;
  label: string;
  description: string;
  author: string;
  createdAt: string;
  parent: string | null;
  classes: OntClass[];
  properties: OntProperty[];
  relations: OntRelation[];
  metrics: OntMetric[];
  segments: OntSegment[];
  rankings: OntRanking[];
  policies: OntPolicy[];
  /** Dated views for checked SQL. Ontologies saved before ADR 0042 have none and use the shipped ones (see viewsOf). */
  views?: OntView[];
}

export type ElementKind = "class" | "property" | "relation" | "metric" | "segment" | "ranking" | "policy";

export interface ElementRef {
  kind: ElementKind;
  id: string;
  label: string;
}
