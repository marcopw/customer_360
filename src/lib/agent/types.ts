import type { Condition, ElementRef, Role } from "../ontology/types";

export interface Plan {
  intent: "aggregate" | "group" | "top_group" | "rank" | "top_per_group" | "pareto" | "list" | "lookup";
  metric?: string;
  segments: string[];
  filters: Condition[];
  groupBy?: string;
  rank?: { property: string; order: "asc" | "desc"; limit: number; ranking?: string };
  entity?: string;
  fields: string[];
  /** Operator: keep only the top (or bottom) percent of customers by a numeric property, overall or within each group. */
  share?: { property: string; order: "asc" | "desc"; percent?: number; count?: number; perGroup: boolean };
  /** Operator: compare groups with each other and the overall value (spread), or a filtered value with the value for all customers (share_of_total). */
  compare?: "spread" | "share_of_total";
  /** Operator: the fewest customers whose combined measure reaches a percent of the total (a Pareto question). */
  pareto?: { property: string; percent: number };
  purpose: "analysis" | "activation";
}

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
  groups?: { key: string; value: number; diff?: number }[];
  /** Overall value and the gap between highest and lowest group (compare operator). */
  comparison?: { overall: number; highest: string; lowest: string; gap: number };
  /** Value of the selection against the value for all customers (share_of_total). */
  shareOfTotal?: { value: number; total: number; share: number };
  /** Result of a Pareto question. */
  pareto?: { customers: number; ofCustomers: number; customerShare: number; value: number; total: number; percent: number };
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
  confidence: number;
  engine: EngineId;
  /** Model that wrote the answer, for language-model engines. */
  model?: string;
  /** Why a language-model request was answered by the deterministic engine instead. */
  notice?: string;
  role: Role;
  latencyMs?: number;
}

/** The physical row the executor reads. Mirrors ProfileLite. */
export type DataRow = Record<string, string | number | boolean | null | string[]>;
