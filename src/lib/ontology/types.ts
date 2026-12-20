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
  "churnRisk", "churnBand", "recencyDays", "topCategory", "categories", "emailConsent", "loyaltyTier", "tickets",
  "avgCsat", "emailSent", "emailOpens", "records", "householdSize", "sessions30d", "age",
] as const;
export type Binding = (typeof BINDINGS)[number];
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
}

export interface OntProperty {
  id: string;
  classId: string;
  label: string;
  synonyms: string[];
  description: string;
  binding: Binding | typeof PLANNED;
  datatype: "string" | "number" | "boolean" | "enum" | "list";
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
  | { kind: "count" }
  | { kind: "sum"; property: string }
  | { kind: "avg"; property: string }
  | { kind: "ratio"; numerator: string; denominator: string };

export interface OntMetric {
  id: string;
  label: string;
  synonyms: string[];
  description: string;
  calc: MetricCalc;
  unit: "eur" | "count" | "pct" | "score" | "number";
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
}

export interface OntRanking {
  id: string;
  label: string;
  synonyms: string[];
  description: string;
  property: string;
  order: "desc" | "asc";
  defaultLimit: number;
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
}

export type ElementKind = "class" | "property" | "relation" | "metric" | "segment" | "ranking" | "policy";

export interface ElementRef {
  kind: ElementKind;
  id: string;
  label: string;
}
