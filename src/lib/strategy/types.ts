/**
 * The strategy model sits next to the ontology. It says how revenue breaks down and which
 * levers may move it. Defaults live in code; the types are plain data so phase 2 can keep
 * edits in browser storage, the same way ontology versions are kept today.
 */
import { countryCodes } from "../dataset/config";
import type { Role } from "../ontology/types";
import type { MeasureDef } from "./measures";

/** Country codes of the active dataset (src/lib/dataset/config.ts). */
export const STRATEGY_COUNTRIES: readonly string[] = countryCodes();
export type StrategyCountry = string;

export type TreeOp = "product" | "sum" | "ratio";

export interface TreeNode {
  id: string;
  label: string;
  description: string;
  unit: "eur" | "count" | "ratio";
  grain: "week_country_segment";
  /** Id of a measure in the model's measure list, or null when the node is computed from its children. */
  binding: string | null;
  formula: { op: TreeOp; children: string[] } | null;
  /** Ratio nodes are derived after counts are aggregated. Children are [numerator, denominator]. */
  /** A diagnostic driver of another node. Drivers are not part of that node's identity formula. */
  driverOf: string | null;
  /** Other words the business uses for this box ("revenue" for net revenue). The planner matches the longest phrase first. */
  aliases?: string[];
  normalRange: { method: "trailing_weeks"; weeks: number };
  owner: string;
}

export interface LeverConstraint {
  consentRequired: boolean;
  maxContactsPerMonth: number;
  /** Cap on a price or discount change, in percent. Zero means the lever does not change price. */
  priceChangeCapPct: number;
}

/** How a lever is sized, and the size of the past use its evidence comes from. */
export interface LeverSizing {
  /** "pct": a price change in percent, capped by priceChangeCapPct. "contacts_per_month": contacts per customer per month, capped by maxContactsPerMonth. */
  unit: "pct" | "contacts_per_month";
  /** Size of the past use in the event calendar (the company knows what it did, for example a 15% price change). Effects scale linearly from it. */
  testedSize: number;
}

/** Where a figure comes from, like a benchmark: a figure without a source and a date is refused. */
export interface FigureSource {
  name: string;
  date: string;
}

/**
 * What one use of a lever costs, in euros (issue #41, slice 3.1). A contact lever pays per contact
 * plus a fixed cost per month it runs; a price lever has only its fixed cost, because its margin
 * effect is already in the simulated revenue. A lever without a cost can be shown and simulated,
 * but never recommended.
 */
export interface LeverCost {
  perContactEur: number;
  fixedEurPerMonth: number;
  source: FigureSource;
}

/** Turns revenue into contribution, so a revenue gain can be set against a cost. */
export interface Economics {
  grossMarginPct: number;
  source: FigureSource;
}

export interface Lever {
  id: string;
  label: string;
  actionType: "email_campaign" | "price_change" | "programme";
  nodeId: string;
  /** Other nodes the lever is expected to move, direction only. */
  sideEffects: { nodeId: string; direction: "up" | "down" }[];
  costModel: string;
  owner: string;
  /** Event-calendar ids of past uses of this lever: they set its status per country and its last evidence. */
  eventIds?: string[];
  /** Needed to simulate the lever. Without it the lever can be shown but not simulated. */
  sizing?: LeverSizing;
  /** Needed to recommend the lever in an options memo. */
  cost?: LeverCost;
  scope: {
    countries: StrategyCountry[];
    constraintsByCountry: Partial<Record<StrategyCountry, LeverConstraint>>;
    /** simulate: who may estimate the lever without proposing it. Left out (older drafts), it is whoever may propose. */
    roles: { propose: Role[]; approve: Role[]; simulate?: Role[] };
  };
}

/** Everyone who may run a simulation: those who may propose the lever, plus those with only the right to simulate. */
export const simulateRoles = (l: Lever): Role[] => [...new Set([...(l.scope.roles.simulate ?? []), ...l.scope.roles.propose])];

export interface GoalTarget {
  kind: "relative";
  value: number;
  baseline: "same_weeks_prior_year";
}

export interface Goal {
  id: string;
  label: string;
  nodeId: string;
  target: GoalTarget;
  /** First day of the goal period. Models saved before ADR 0055 have none. */
  startDate?: string;
  /** Last day of the goal period. */
  date: string;
  owner: string;
}

/** "+10%", or "+7,5%" when the target is not a whole percent. */
export const goalPctLabel = (v: number) => `+${(Math.round(v * 1000) / 10).toLocaleString("nl-NL")}%`;

export interface StrategyModel {
  id: string;
  version: string;
  label: string;
  description: string;
  author: string;
  createdAt: string;
  parent: string | null;
  goal: Goal;
  /** What each binding means on the order grain. Evaluated in TypeScript and compiled to SQL. */
  measures: MeasureDef[];
  nodes: TreeNode[];
  levers: Lever[];
  /** Needed for options memos: without it no option can be valued against its cost. */
  economics?: Economics;
}
