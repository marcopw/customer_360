import type { Condition, ElementRef, Role } from "../ontology/types";

export interface Plan {
  intent: "aggregate" | "group" | "top_group" | "rank" | "list" | "lookup";
  metric?: string;
  segments: string[];
  filters: Condition[];
  groupBy?: string;
  rank?: { property: string; order: "asc" | "desc"; limit: number; ranking?: string };
  entity?: string;
  fields: string[];
  purpose: "analysis" | "activation";
}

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
  groups?: { key: string; value: number }[];
  table?: { columns: string[]; rows: (string | number | null)[][] };
  policies: string[];
  citations: ElementRef[];
  plan?: Plan;
  trace: TraceStep[];
  unknownTerms?: string[];
  confidence: number;
  engine: "deterministic" | "claude";
  role: Role;
  latencyMs?: number;
}

/** The physical row the executor reads. Mirrors ProfileLite. */
export type DataRow = Record<string, string | number | boolean | null | string[]>;
