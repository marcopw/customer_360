/**
 * The strategy model sits next to the ontology. It says how revenue breaks down and which
 * levers may move it. Defaults live in code; the types are plain data so phase 2 can keep
 * edits in browser storage, the same way ontology versions are kept today.
 */
import type { Role } from "../ontology/types";

export const STRATEGY_COUNTRIES = ["NL", "BE", "DE"] as const;
export type StrategyCountry = (typeof STRATEGY_COUNTRIES)[number];

export type TreeOp = "product" | "sum";

export interface TreeNode {
  id: string;
  label: string;
  description: string;
  unit: "eur" | "count" | "ratio";
  grain: "week_country_segment";
  /** Column on marts.weekly_facts, or null when the node is computed from its children. */
  binding: string | null;
  formula: { op: TreeOp; children: string[] } | null;
  /** A diagnostic driver of another node. Drivers are not part of that node's identity formula. */
  driverOf: string | null;
  normalRange: { method: "trailing_weeks"; weeks: number };
  owner: string;
}

export interface LeverConstraint {
  consentRequired: boolean;
  maxContactsPerMonth: number;
  /** Cap on a price or discount change, in percent. Zero means the lever does not change price. */
  priceChangeCapPct: number;
}

export interface Lever {
  id: string;
  label: string;
  actionType: "email_campaign" | "price_change" | "programme";
  nodeId: string;
  costModel: string;
  owner: string;
  scope: {
    countries: StrategyCountry[];
    constraintsByCountry: Partial<Record<StrategyCountry, LeverConstraint>>;
    roles: { propose: Role[]; approve: Role[] };
  };
}

export interface Goal {
  id: string;
  label: string;
  nodeId: string;
  target: string;
  date: string;
  owner: string;
}

export interface StrategyModel {
  id: string;
  version: string;
  label: string;
  description: string;
  author: string;
  createdAt: string;
  parent: string | null;
  goal: Goal;
  nodes: TreeNode[];
  levers: Lever[];
}
