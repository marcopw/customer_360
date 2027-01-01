/**
 * Which of a model's tool runs is the answer, and whether a retry quietly asked an easier question.
 *
 * A model may call run_plan more than once in one request: to fix a rejected plan, or to fetch a
 * supporting number (the total behind a percentage). The coverage check only compares a result
 * with its own plan, so two things must be checked across runs:
 *
 * 1. The headline is never a plan that is strictly looser than another answered plan. A bare
 *    "customers in Noord-Holland" count fetched as a denominator must not replace "the top 20% of
 *    customers in Noord-Holland" as the answer just because it ran last.
 * 2. A retry may fix a rejected plan, but may not drop a part of it. Fixing a filter value or a
 *    wrong intent is fine; leaving out the comparison, the operator or a filter is answering a
 *    different question, which the agent refuses, as the coverage check does for one plan.
 */
import { type AgentAnswer, groupKeys, type Plan } from "../types";

export interface PlanRun {
  plan: Plan;
  res: AgentAnswer;
}

/**
 * The parts of a plan that narrow or shape the question, as stable keys. Filters count by property
 * (so correcting a value is not dropping the filter); output fields are presentation, not question.
 */
export function planParts(p: Plan, known: (id: string) => boolean = () => true): Map<string, string> {
  const parts = new Map<string, string>();
  // an id the ontology doesn't have was never a real part, so replacing it is a fix, not a drop
  for (const s of p.segments ?? []) if (known(s)) parts.set(`segment:${s}`, `the segment ${s}`);
  for (const f of p.filters ?? []) if (known(f.property)) parts.set(`filter:${f.property}`, `the filter on ${f.property}`);
  // each grouping is its own part: a retry that drops the second grouping of a two-way breakdown drops a part
  for (const g of groupKeys(p)) if (known(g)) parts.set(`groupBy:${g}`, `the grouping by ${g}`);
  if (p.only?.length) parts.set("only", `the named groups ${p.only.join(", ")}`);
  if (p.period) parts.set("period", `the period ${p.period.label}`);
  if (p.share) parts.set("share", "the top/bottom operator");
  if (p.compare) parts.set("compare", "the comparison");
  if (p.lowest) parts.set("lowest", "the lowest group");
  if (p.base) parts.set("base", "the base group of the percentage");
  if (p.pareto) parts.set("pareto", "the Pareto operator");
  if (p.rank) parts.set("rank", "the ranking");
  if (p.entity) parts.set("entity", "the customer");
  return parts;
}

/** Parts of an earlier plan that a later plan leaves out, in words. */
export function droppedParts(earlier: Plan, later: Plan, known?: (id: string) => boolean): string[] {
  const after = planParts(later);
  return [...planParts(earlier, known)].filter(([k]) => !after.has(k)).map(([, words]) => words);
}

/** a asks a strictly easier version of b: same intent and metric, a subset of its parts. */
export function isLooser(a: Plan, b: Plan): boolean {
  if (a.intent !== b.intent || (a.metric ?? "") !== (b.metric ?? "")) return false;
  const pa = planParts(a);
  const pb = planParts(b);
  return pa.size < pb.size && [...pa.keys()].every((k) => pb.has(k));
}

/**
 * The answered run to show: the latest one that no other answered run makes stricter.
 * Returns undefined when nothing was answered.
 */
export function pickHeadline(runs: PlanRun[]): PlanRun | undefined {
  const answered = runs.filter((r) => r.res.status === "answered");
  for (let i = answered.length - 1; i >= 0; i--) {
    const r = answered[i];
    if (!answered.some((o) => o !== r && isLooser(r.plan, o.plan))) return r;
  }
  return undefined;
}

/**
 * Parts of a rejected earlier plan that the headline leaves out. Only rejected plans count: an
 * answered earlier plan is either the headline or looser than it.
 */
export function loosenedAfterRejection(runs: PlanRun[], headline: PlanRun, known?: (id: string) => boolean): string[] {
  const out = new Set<string>();
  for (const r of runs) {
    if (r === headline) break;
    if (r.res.status === "answered") continue;
    for (const d of droppedParts(r.plan, headline.plan, known)) out.add(d);
  }
  return [...out];
}
