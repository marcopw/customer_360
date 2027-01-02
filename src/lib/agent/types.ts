import type { RecallKind } from "./recall";
import type { Condition, ElementRef, Role } from "../ontology/types";

export interface Plan {
  intent: "aggregate" | "group" | "top_group" | "rank" | "top_per_group" | "pareto" | "list" | "lookup" | "detect" | "decompose" | "diagnose" | "refute" | "headroom" | "simulate" | "options" | "test_design" | "measure" | "goal";
  metric?: string;
  segments: string[];
  filters: Condition[];
  /** One groupable property, or an ordered pair of them (two-way breakdown; group intent only). */
  groupBy?: string | string[];
  /** Named comparison: keep only these values of the (single) grouping, in this order ("compare champions and lapsed"). */
  only?: string[];
  /** `ranking` names an ontology ranking: its property, order and conditions then come from the ontology (ADR 0041). */
  rank?: { property: string; order: "asc" | "desc"; limit: number; ranking?: string };
  entity?: string;
  fields: string[];
  /** Operator: keep only the top (or bottom) percent of customers by a numeric property, overall or within each group. */
  share?: { property: string; order: "asc" | "desc"; percent?: number; count?: number; perGroup: boolean; ranking?: string };
  /** Operator: compare groups with each other and the overall value (spread), or a filtered value with the value for all customers (share_of_total). */
  compare?: "spread" | "share_of_total" | "period_change";
  /** share_of_total only: the group the percentage is of ("percentage of champions ..."). Absent: all customers. */
  base?: { segments: string[]; filters: Condition[] };
  /** Operator: the fewest customers whose combined measure reaches a percent of the total (a Pareto question). */
  pareto?: { property: string; percent: number };
  /** top_group only: the group with the lowest value instead of the highest (ADR 0047). */
  lowest?: boolean;
  /** Order date window (inclusive, YYYY-MM-DD) from the calendar module, for order-grain metrics only. */
  period?: { from: string; to: string; label: string };
  purpose: "analysis" | "activation";
  /** Strategy-tree node for detect and decompose. */
  node?: string;
  /** Country full name on weekly facts, when the question names one. */
  country?: string;
  /** Decompose into tree children, or into mix versus rate by segment. */
  decomposeBy?: "children" | "segment";
  /** Event-calendar id a refute plan tests. */
  cause?: string;
  /** Headroom: the second country of a named pair, compared both ways. */
  benchmarkCountry?: string;
  /** Simulate: strategy lever id and its size, in the lever's unit (percent, or contacts per customer per month). */
  lever?: string;
  size?: number;
}

/** The grouping properties of a plan, as a list (empty when it has none). */
export const groupKeys = (p: Pick<Plan, "groupBy">): string[] => (p.groupBy === undefined ? [] : Array.isArray(p.groupBy) ? p.groupBy : [p.groupBy]);
/** Separator between the two keys of a two-way group ("Noord-Holland · Netherlands"). */
export const KEY_SEP = " · ";

export type EngineId = "deterministic" | "claude" | "mistral";

export interface TraceStep {
  step: string;
  detail: string;
}

export interface AgentAnswer {
  status: "answered" | "abstained" | "refused";
  text: string;
  value?: number;
  unit?: string;
  label?: string;
  ids?: string[];
  /** One entry per group: key, value, customers in the group (n) and a display label when it differs from the key. */
  groups?: { key: string; value: number; diff?: number; n?: number; label?: string; /** Both keys of a two-way group. */ keys?: string[] }[];
  /** Groups hidden by the minimum group size policy. */
  hiddenGroups?: number;
  /** Overall value and the gap between highest and lowest group (compare operator). */
  comparison?: { overall: number; highest: string; lowest: string; gap: number };
  /** Named comparison of exactly two groups: both values and the first minus the second. */
  pair?: { first: string; second: string; firstValue: number; secondValue: number; difference: number };
  /** The metric in the plan's period and in the period before it (period_change). Percent is null when the baseline is 0. */
  periodChange?: { current: number; previous: number; change: number; percent: number | null; window: { from: string; to: string; label: string }; previousWindow: { from: string; to: string; label: string } };
  /** Value of the selection against the value for its base group (share_of_total): `of` names the group, absent for all customers. */
  shareOfTotal?: { value: number; total: number; share: number; of?: string };
  /** Result of a Pareto question. */
  pareto?: {
    customers: number;
    ofCustomers: number;
    customerShare: number;
    value: number;
    total: number;
    percent: number;
    /** Concentration curve at every whole percent of customers (ranked high to low): x = share of customers, y = cumulative share of the total. */
    curve?: { x: number; y: number }[];
  };
  /** Top customers within each group (top_per_group). */
  perGroup?: { key: string; ids: string[] }[];
  /** Personal values shown in this answer. Server-side only: used to keep them from language models, then removed. */
  personal?: string[];
  /** For a follow-up: the previous answer's plan in words, which this answer could build on. */
  followUpOf?: string;
  /** Why the plan was not run: contract problems or parts the executor could not apply. */
  planProblems?: string[];
  table?: { columns: string[]; rows: (string | number | null)[][] };
  policies: string[];
  citations: ElementRef[];
  plan?: Plan;
  /** The plan in plain words, built only from the parts the executor actually applied. */
  executed?: string;
  trace: TraceStep[];
  unknownTerms?: string[];
  /** Words the ontology does know, but the fixed plan had no place for: a limit of the plan, not of the ontology. */
  unplannedTerms?: string[];
  confidence: number;
  engine: EngineId;
  /** Model that wrote the answer, for language-model engines. */
  model?: string;
  /** Why a language-model request was answered by the deterministic engine instead. */
  notice?: string;
  /** When a language model retold a strategy answer: the operators' own words (ADR 0031). */
  fixedText?: string;
  /** Options memo lines (intent options), ranked, the first recommended unless its verdict is "dont". */
  options?: OptionLine[];
  /** A designed test (intent test_design). */
  testPlan?: TestPlan;
  /** A campaign read against its random holdout (intent measure, slice 4.2). */
  measure?: CampaignMeasure;
  /** The what-next critic (slice 3.4): the rules it ran and what it found. */
  critic?: { rules: string[]; findings: string[] };
  /** Findings a retelling must keep (ADR 0031): each is shown, and at least one of its figures must appear. */
  keyFindings?: { what: string; figures: string[] }[];
  /** What the language model wrote when its wording is not the answer (the number check rejected it, or the query's own words are shown). Shown on request. */
  modelText?: string;
  /** The text of this answer is the language model's own. Absent when the server wrote it. */
  modelWrote?: boolean;
  /** The language model read the question as one about the earlier answer. The browser shows that answer (ADR 0045). */
  recall?: RecallKind;
  role: Role;
  latencyMs?: number;
  /** The chart chosen from the executed plan (see chart-spec.ts). Absent means no chart; the trace says why. */
  chart?: ChartSpec;
  /** The answer came from checked SQL, not from a fixed plan (ADR 0043): the query and everything it rests on. */
  checkedSql?: CheckedSql;
  /** Evidence grade on a why or refute answer. Absent on descriptive answers. */
  evidence?: { grade: "Observed" | "Associated" | "Supported" | "Tested"; cause: string | null; checks: { dataQuality: boolean; placebo: boolean; comparison: boolean } };
}

/** What a checked SQL answer rests on, shown with it (ADR 0043). */
export interface CheckedSql {
  /** The SQL as the model wrote it, with placeholders for defined terms. */
  sql: string;
  /** How the model read the question, in its words. */
  reading: string;
  /** Each placeholder and what the ontology says it means. */
  definitions: { term: string; label: string; meaning: string }[];
  /** Choices the model made that the question and the ontology leave open. */
  choices: string[];
  /** Percentages and averages the server computed from two counts or sums, with the group they are of. Totals only. */
  ratios: { label: string; numerator: number; base: number; baseLabel: string; value: number; as: "percent" | "per_one"; reading: "main" | "other" }[];
  /** Dates written in the SQL. */
  dates: string[];
  /** The other way to read the question, when there is one. */
  otherReading?: string;
  /** Groups hidden by the minimum group size policy. */
  hiddenRows: number;
}

/** Chart kinds the Ask page can draw. Each serves one kind of analysis; see docs/adr/0011. */
export type ChartKind = "ranked_bars" | "ordered_bars" | "deviation_dots" | "concentration_curve" | "part_of_whole";

/** Why an answer has no chart. Logged as a trace step and asserted in tests. */
export type SuppressReason =
  | "not_answered"
  | "table_is_answer"
  | "single_value"
  | "too_few_points"
  | "no_variation"
  | "not_additive"
  | "kind_rule_failed"
  | "two_groupings"
  | "period_comparison"
  | "no_chart_kind";

/**
 * A chart derived deterministically from the validated, executed plan. Every number in it is
 * copied from the answer's own fields, so the chart cannot show anything the answer does not.
 */
export interface ChartSpec {
  specVersion: 1;
  kind: ChartKind;
  /** Built from the executed plan in words, never free text. */
  title: string;
  unit?: string;
  /** Name of the measure, for axes and tooltips. */
  measure: string;
  rows: { key: string; label: string; value: number; n?: number; muted?: boolean }[];
  /** A reference value drawn as a line: the overall value for a comparison. */
  reference?: { label: string; value: number };
  /** Keys drawn in the accent colour. */
  highlight?: string[];
  /** value_desc = sorted high to low; ontology = the property's natural order. */
  order?: "value_desc" | "ontology";
  /** Concentration curve points (0..1 on both axes) and the answered point. */
  points?: { x: number; y: number }[];
  marker?: { x: number; y: number };
  /** Truncation and policy notes shown under the chart. */
  notes: string[];
  /** One sentence for screen readers. */
  summary: string;
}

/** The physical row the executor reads. Mirrors ProfileLite. */
export type DataRow = Record<string, string | number | boolean | null | string[]>;

/** Where a plan reads from: the agent database, or (tests and tools) customer rows loaded into an in-memory one. */
export type AgentSource = AgentDb | DataRow[];
export const sourceCtx = (s: AgentSource): { db?: AgentDb; rows?: DataRow[] } => (Array.isArray(s) ? { rows: s } : { db: s });

/**
 * Read-only access to the agent's role views in DuckDB. Every statement is checked against the
 * role's schemas before it runs (the same guard as the SQL console), with a timeout and a row cap.
 */
export interface AgentDb {
  query(sql: string, params: Record<string, string | number | boolean>, role: import("../ontology/types").Role): Promise<Record<string, unknown>[]>;
}

/** One lever in an options memo (ADR 0032). Money is euros over the decision horizon. */
export interface OptionLine {
  leverId: string;
  label: string;
  size?: string;
  /** The size simulated: contacts per customer per month, or a price change in percent. */
  sizeValue?: number;
  verdict: "roll_out" | "test_first" | "dont";
  reason: string;
  grade?: "Associated" | "Tested";
  revenue?: { low: number; point: number; high: number };
  cost?: number;
  net?: { low: number; point: number; high: number };
  reach?: number;
  confounded?: string[];
  test?: { feasible: boolean; holdoutPct: number; treated: number; holdout: number; countries: string[]; months: number; metric: string; detectable: number; expected: number; unit: "count" | "eur"; alone?: { detectable: number; expected: number } };
}

/** A campaign read against its random holdout (issue #56, slice 4.2). Uplift is in repeat orders per customer. */
export interface CampaignMeasure {
  status: "answered";
  campaignId: string;
  name: string;
  country: string | null;
  /** " in the Netherlands", or "" for every country. */
  where: string;
  from: string;
  to: string;
  /** The read window is cut at the as-of date. */
  running: boolean;
  /** The last day of the full read window: when a running campaign can be reviewed. */
  review: string;
  metric: string;
  treated: number;
  heldOut: number;
  treatedMean: number;
  holdoutMean: number;
  diff: number;
  low: number;
  high: number;
  /** The same customers over as many days before the send: the naive reading. */
  before: { treated: number; holdout: number };
  perOrderEur: number;
  /** Extra margin, from the uplift's interval. Null without a gross margin. */
  euros: { low: number; point: number; high: number } | null;
  costEur: number | null;
  /** Return on margin: (margin - cost) / cost. */
  roi: { low: number; point: number; high: number } | null;
  lever: string | null;
  grade: "Tested" | "Associated";
  verdict: "worked" | "no_effect" | "inconclusive" | "hurt";
}

/** A randomised test of a lever (slice 3.3). Expected and detectable are changes in the metric per customer over the test. */
export interface TestPlan {
  status: "answered";
  unit: "count" | "eur";
  feasible: boolean;
  lever: string;
  label: string;
  countries: string[];
  metric: string;
  months: number;
  holdoutPct: number;
  treated: number;
  holdout: number;
  expected: number;
  detectable: number;
  start: string;
  review: string;
  reason: string;
  /** Customers the lever reaches per country in the test, before the holdout. */
  audience?: { country: string; n: number }[];
  /** The country alone: the best design's detectable change against the expected one, when it could not tell. */
  alone?: { detectable: number; expected: number };
}
