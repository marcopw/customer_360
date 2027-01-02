/**
 * Decision log and campaign plans (issue #41, slice 3.5). Plain functions over a storage interface,
 * like the studio drafts: a person picks an option from the memo, types why, and gets a campaign plan
 * (audience per country, random holdout, success metric, review date, expected range). Only a role
 * the lever lets propose may log it, and only a role it lets approve may approve it. Plan and approve
 * only: nothing is sent. The log stays in this browser, with JSON export and import.
 */
import type { CampaignMeasure, OptionLine, TestPlan } from "../agent/types";
import type { Role } from "../ontology/types";
import type { KeyValue } from "./drafts";
import type { StrategyModel } from "./types";

export const DECISIONS_KEY = "c360.decisions.v1";
/** Holdout when the evidence is Tested and no test was designed: still measure the roll-out. */
export const DEFAULT_HOLDOUT_PCT = 10;
const MAX_DECISIONS = 200;

export interface CampaignPlan {
  leverId: string;
  label: string;
  size: string;
  /** Customers per country: reached and held out at random. */
  audience: { country: string; reached: number; heldOut: number }[];
  holdoutPct: number;
  metric: string;
  start: string;
  review: string;
  /** Net value over the horizon, euros. */
  expected: { low: number; point: number; high: number };
  /** The change per customer the test expects and can tell, in the metric's unit. */
  test?: { expected: number; detectable: number; unit: "count" | "eur" };
}

export interface Decision {
  id: string;
  createdAt: string;
  country: string;
  proposedBy: Role;
  option: { leverId: string; label: string; verdict: OptionLine["verdict"]; grade?: string };
  alternatives: { leverId: string; label: string; verdict: OptionLine["verdict"]; netPoint?: number; reason: string }[];
  reason: string;
  evidence: { grade?: string; confounded: string[] };
  prediction: { low: number; point: number; high: number };
  plan: CampaignPlan;
  modelVersion: string;
  status: "proposed" | "approved" | "rejected";
  decidedBy?: Role;
  decidedAt?: string;
}

export interface DecisionLog {
  decisions: Decision[];
}

export function loadLog(kv: KeyValue): DecisionLog {
  try {
    const s = JSON.parse(kv.getItem(DECISIONS_KEY) ?? "null") as DecisionLog | null;
    if (s && Array.isArray(s.decisions)) return { decisions: s.decisions.filter((d) => decisionIssues(d).length === 0) };
  } catch {
    // unreadable storage starts empty
  }
  return { decisions: [] };
}

const persist = (kv: KeyValue, log: DecisionLog) => {
  kv.setItem(DECISIONS_KEY, JSON.stringify(log));
  return log;
};

/** The campaign plan for an option: from its test design when there is one, else the default holdout on its reach. */
export function campaignPlan(line: OptionLine, country: string, design: TestPlan | null, asOf: string): CampaignPlan | null {
  if (line.verdict === "dont" || !line.net) return null;
  const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const base = { leverId: line.leverId, label: line.label, size: line.size ?? "", expected: { ...line.net } };
  if (design?.feasible) {
    const audience = (design.audience ?? [{ country, n: design.treated + design.holdout }]).map((a) => {
      const heldOut = Math.round((a.n * design.holdoutPct) / 100);
      return { country: a.country, reached: a.n - heldOut, heldOut };
    });
    return { ...base, audience, holdoutPct: design.holdoutPct, metric: design.metric, start: design.start, review: design.review, test: { expected: design.expected, detectable: design.detectable, unit: design.unit } };
  }
  if (line.verdict === "test_first") return null; // a test needs its design
  const n = line.reach ?? 0;
  const heldOut = Math.round((n * DEFAULT_HOLDOUT_PCT) / 100);
  return { ...base, audience: [{ country, reached: n - heldOut, heldOut }], holdoutPct: DEFAULT_HOLDOUT_PCT, metric: "net revenue per customer", start: addDays(asOf, 1), review: addDays(asOf, 91) };
}

/** Whose options to show: the role's own, or for a role that may propose nothing, those of the first role that may. */
export function proposerFor(model: StrategyModel, role: Role): Role {
  const proposers = model.levers.flatMap((l) => l.scope.roles.propose);
  return proposers.includes(role) ? role : (proposers[0] ?? role);
}

/** Why this role may not log or decide on this lever, or null. */
export function roleProblem(model: StrategyModel, leverId: string, role: Role, action: "propose" | "approve"): string | null {
  const lever = model.levers.find((l) => l.id === leverId);
  if (!lever) return "That lever is not in the strategy model.";
  const allowed = lever.scope.roles[action];
  return allowed.includes(role) ? null : `Only a ${allowed.join(" or ")} may ${action} a ${lever.label.toLowerCase()}; you are signed in as ${role}.`;
}

export function decisionIssues(d: unknown): string[] {
  const x = d as Partial<Decision> | null;
  if (!x || typeof x !== "object") return ["not a decision"];
  const issues: string[] = [];
  if (typeof x.id !== "string") issues.push("needs an id");
  if (typeof x.reason !== "string" || x.reason.trim().length < 3) issues.push("needs a reason");
  if (!x.option || typeof x.option.leverId !== "string") issues.push("needs an option");
  if (!x.plan || !Array.isArray(x.plan.audience)) issues.push("needs a campaign plan");
  if (!["proposed", "approved", "rejected"].includes(String(x.status))) issues.push("needs a status");
  return issues;
}

export function logDecision(
  kv: KeyValue,
  log: DecisionLog,
  input: { model: StrategyModel; role: Role; country: string; line: OptionLine; others: OptionLine[]; reason: string; plan: CampaignPlan; now?: Date },
): { log: DecisionLog; error?: string } {
  const problem = roleProblem(input.model, input.line.leverId, input.role, "propose");
  if (problem) return { log, error: problem };
  if (input.reason.trim().length < 3) return { log, error: "Type the reason for this choice." };
  const now = (input.now ?? new Date()).toISOString();
  const d: Decision = {
    id: `D-${now.replace(/\D/g, "").slice(0, 14)}-${input.line.leverId}`,
    createdAt: now,
    country: input.country,
    proposedBy: input.role,
    option: { leverId: input.line.leverId, label: input.line.label, verdict: input.line.verdict, grade: input.line.grade },
    alternatives: input.others.filter((o) => o.leverId !== input.line.leverId).map((o) => ({ leverId: o.leverId, label: o.label, verdict: o.verdict, netPoint: o.net?.point, reason: o.reason })),
    reason: input.reason.trim(),
    evidence: { grade: input.line.grade, confounded: input.line.confounded ?? [] },
    prediction: { ...input.line.net! },
    plan: input.plan,
    modelVersion: `${input.model.id} v${input.model.version}`,
    status: "proposed",
  };
  return { log: persist(kv, { decisions: [d, ...log.decisions].slice(0, MAX_DECISIONS) }) };
}

export function decide(kv: KeyValue, log: DecisionLog, model: StrategyModel, id: string, role: Role, verdict: "approved" | "rejected", now = new Date()): { log: DecisionLog; error?: string } {
  const d = log.decisions.find((x) => x.id === id);
  if (!d) return { log, error: "No such decision." };
  if (d.status !== "proposed") return { log, error: `This decision is already ${d.status}.` };
  const problem = roleProblem(model, d.option.leverId, role, "approve");
  if (problem) return { log, error: problem };
  return { log: persist(kv, { decisions: log.decisions.map((x) => (x.id === id ? { ...x, status: verdict, decidedBy: role, decidedAt: now.toISOString() } : x)) }) };
}

export const exportLog = (log: DecisionLog) => JSON.stringify({ kind: "c360.decisions", version: 1, decisions: log.decisions }, null, 2);

export function importLog(kv: KeyValue, log: DecisionLog, json: string): { log: DecisionLog; error?: string; added: number } {
  try {
    const x = JSON.parse(json) as { kind?: string; decisions?: unknown[] };
    if (x.kind !== "c360.decisions" || !Array.isArray(x.decisions)) return { log, error: "Not a decision log export.", added: 0 };
    const valid = x.decisions.filter((d) => decisionIssues(d).length === 0) as Decision[];
    const known = new Set(log.decisions.map((d) => d.id));
    const fresh = valid.filter((d) => !known.has(d.id));
    return { log: persist(kv, { decisions: [...fresh, ...log.decisions].slice(0, MAX_DECISIONS) }), added: fresh.length, ...(valid.length < x.decisions.length ? { error: `${x.decisions.length - valid.length} entries were not valid and were left out.` } : {}) };
  } catch {
    return { log, error: "That is not valid JSON.", added: 0 };
  }
}

/**
 * Prediction against outcome (issue #56, slice 4.4). A decision's outcome is a campaign of the same
 * lever, in the same country, sent on or after the plan's start and measured against its holdout.
 * - "outcome": the review date has passed and such a campaign was measured.
 * - "due": the review date has passed but nothing was measured yet.
 * - "earlier": not reviewable yet, but this lever was measured here before: what the library knows.
 * - null: nothing to show.
 */
export type DecisionOutcome =
  | { state: "outcome"; measure: CampaignMeasure; net: { low: number; point: number; high: number } | null; inRange: boolean | null }
  | { state: "due" }
  | { state: "earlier"; measure: CampaignMeasure }
  | null;

export function decisionOutcome(d: Decision, measures: CampaignMeasure[], today: string): DecisionOutcome {
  // The event calendar names a campaign's country the way the decision does ("Germany").
  const here = measures.filter((m) => m.lever === d.option.leverId && m.country === d.country && !m.running);
  if (d.plan.review <= today) {
    const m = here.filter((x) => x.from >= d.plan.start).sort((a, b) => b.from.localeCompare(a.from))[0];
    if (!m) return d.status === "approved" ? { state: "due" } : null;
    const net = m.euros && m.costEur !== null ? { low: m.euros.low - m.costEur, point: m.euros.point - m.costEur, high: m.euros.high - m.costEur } : null;
    return { state: "outcome", measure: m, net, inRange: net ? net.point >= d.prediction.low && net.point <= d.prediction.high : null };
  }
  const before = here.filter((x) => x.from < d.plan.start).sort((a, b) => b.from.localeCompare(a.from))[0];
  return before ? { state: "earlier", measure: before } : null;
}
