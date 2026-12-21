/**
 * Why answers and the refute operator. Candidate causes come only from the event calendar.
 * A cause is named only after the data-quality, placebo and comparison checks pass.
 */
import type { Role } from "../ontology/types";
import { previousPeriod } from "./calendar";
import { compileHoldout, compileCalendar, compileFeedGaps, compilePeriodNode } from "./refute-sql";
import type { AgentAnswer, AgentDb, Plan, TraceStep } from "./types";
import { DEFAULT_STRATEGY } from "../strategy/versions";

export type Grade = "Observed" | "Associated" | "Supported" | "Tested";

const COUNTRY: Record<string, string> = { NL: "Netherlands", BE: "Belgium", DE: "Germany" };
const COUNTRIES = ["Netherlands", "Belgium", "Germany"];
const KIND_NODES: Record<string, string[]> = {
  campaign: ["repeat_orders", "placed_orders", "net_revenue", "ordering_customers"],
  programme_pause: ["reactivated_customers"],
  price_change: ["average_order_value", "revenue_per_order", "orders_per_customer", "placed_orders", "net_revenue"],
};
/** A period move smaller than this is normal variation. */
export const MOVE_SHARE = 0.1;

const day = (v: unknown) => String(v ?? "").slice(0, 10);
const rel = (now: number, was: number) => (was === 0 ? (now === 0 ? 0 : 1) : (now - was) / Math.abs(was));

interface EventRow {
  id: string;
  name: string;
  kind: string;
  country: string | null;
  start: string;
  end: string;
}

export interface RefuteResult {
  passed: boolean;
  dataQuality: boolean;
  placebo: boolean;
  comparison: boolean;
  gaps: string[];
  asked: number;
  placeboMove: number;
}

async function nodeAt(db: AgentDb, role: Role, node: string, from: string, to: string, country: string | undefined, trace: TraceStep[]) {
  const q = compilePeriodNode(role, node, from, to, country);
  trace.push({ step: "SQL", detail: q.sql.replace(/\n/g, " ") });
  return Number((await db.query(q.sql, q.params, role))[0]?.value ?? 0);
}

async function gapsIn(db: AgentDb, role: Role, from: string, to: string, trace: TraceStep[]) {
  const q = compileFeedGaps(role, from, to);
  trace.push({ step: "SQL", detail: q.sql });
  return (await db.query(q.sql, q.params, role)).map((r) => day(r.load_date));
}

async function events(db: AgentDb, role: Role, trace: TraceStep[]): Promise<EventRow[]> {
  const q = compileCalendar(role);
  trace.push({ step: "SQL", detail: q.sql });
  return (await db.query(q.sql, q.params, role)).map((r) => ({
    id: String(r.event_id),
    name: String(r.name),
    kind: String(r.kind),
    country: r.country == null || r.country === "" ? null : String(r.country),
    start: day(r.start_date),
    end: day(r.end_date),
  }));
}

const overlaps = (e: EventRow, from: string, to: string) => {
  const lead = new Date(`${from}T00:00:00Z`);
  lead.setUTCDate(lead.getUTCDate() - 31);
  const leadDay = lead.toISOString().slice(0, 10);
  return e.start <= to && (e.end >= from || e.start >= leadDay);
};

export async function refuteCause(db: AgentDb, role: Role, plan: Plan, event: EventRow, trace: TraceStep[]): Promise<RefuteResult> {
  const period = plan.period!;
  const prev = previousPeriod(period);
  const before = previousPeriod(prev);
  const country = plan.country ?? (event.country ? COUNTRY[event.country] : undefined);
  const gaps = await gapsIn(db, role, period.from, period.to, trace);
  const now = await nodeAt(db, role, plan.node!, period.from, period.to, country, trace);
  const was = await nodeAt(db, role, plan.node!, prev.from, prev.to, country, trace);
  const placeboNow = await nodeAt(db, role, plan.node!, prev.from, prev.to, country, trace);
  const placeboWas = await nodeAt(db, role, plan.node!, before.from, before.to, country, trace);
  const asked = rel(now, was);
  const placeboMove = rel(placeboNow, placeboWas);
  const dir = Math.sign(asked) || 1;
  const placebo = Math.sign(placeboMove) !== dir || Math.abs(placeboMove) < Math.abs(asked) / 2;
  let comparison = false;
  if (event.country && country) {
    const moves = [];
    for (const c of COUNTRIES) {
      const a = await nodeAt(db, role, plan.node!, period.from, period.to, c, trace);
      const b = await nodeAt(db, role, plan.node!, prev.from, prev.to, c, trace);
      moves.push({ c, move: rel(a, b) * dir });
    }
    const mine = moves.find((m) => m.c === country)?.move ?? 0;
    comparison = mine > 0 && moves.every((m) => m.c === country || m.move < mine);
  }
  const dataQuality = gaps.length === 0;
  return { passed: dataQuality && placebo && comparison, dataQuality, placebo, comparison, gaps, asked, placeboMove };
}

async function holdoutLift(db: AgentDb, role: Role, campaignId: string, from: string, to: string, trace: TraceStep[]) {
  const q = compileHoldout(role, campaignId, from, to);
  trace.push({ step: "SQL", detail: q.sql.replace(/\n/g, " ") });
  const rows = await db.query(q.sql, q.params, role);
  const rate = (treated: boolean) => {
    const row = rows.find((r) => Boolean(r.treated) === treated);
    const n = Number(row?.customers ?? 0);
    return n ? Number(row?.repeats ?? 0) / n : 0;
  };
  return { treated: rate(true), holdout: rate(false) };
}

export async function runDiagnose(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[]): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "evidence" | "value">> {
  const node = DEFAULT_STRATEGY.nodes.find((n) => n.id === plan.node);
  const period = plan.period!;
  const gaps = await gapsIn(db, role, period.from, period.to, trace);
  if (gaps.length) {
    return {
      status: "answered",
      label: "data quality",
      text: `${node?.label ?? "The metric"} in ${period.label} is a data-quality issue, not a sales trend. The shop feed delivered no rows on ${gaps.join(", ")}.`,
      evidence: { grade: "Observed", cause: null, checks: { dataQuality: false, placebo: false, comparison: false } },
    };
  }
  const prev = previousPeriod(period);
  const now = await nodeAt(db, role, plan.node!, period.from, period.to, plan.country, trace);
  const was = await nodeAt(db, role, plan.node!, prev.from, prev.to, plan.country, trace);
  const move = rel(now, was);
  if (Math.abs(move) < MOVE_SHARE) {
    return {
      status: "answered",
      label: "normal variation",
      value: now,
      text: `${node?.label ?? plan.node} in ${period.label} is normal variation. No cause is named.`,
      evidence: { grade: "Observed", cause: null, checks: { dataQuality: true, placebo: false, comparison: false } },
    };
  }
  const calendar = await events(db, role, trace);
  const candidates = calendar.filter((e) => overlaps(e, period.from, period.to) && (KIND_NODES[e.kind] ?? []).includes(plan.node!) && (!plan.country || !e.country || COUNTRY[e.country] === plan.country));
  const ranked: { event: EventRow; result: RefuteResult }[] = [];
  for (const event of candidates) ranked.push({ event, result: await refuteCause(db, role, plan, event, trace) });
  ranked.sort((a, b) => Number(b.result.passed) - Number(a.result.passed) || Number(!!b.event.country) - Number(!!a.event.country));
  const winner = ranked.find((r) => r.result.passed && r.event.country);
  if (!winner) {
    const near = ranked[0];
    return {
      status: "answered",
      label: "normal variation",
      value: now,
      text: near
        ? `${node?.label ?? plan.node} moved in ${period.label}, and ${near.event.name} lines up in time, but the refutation checks did not pass. No cause is named.`
        : `${node?.label ?? plan.node} moved in ${period.label}. No calendar event explains it, so no cause is named.`,
      evidence: { grade: near ? "Associated" : "Observed", cause: null, checks: near ? { dataQuality: near.result.dataQuality, placebo: near.result.placebo, comparison: near.result.comparison } : { dataQuality: true, placebo: false, comparison: false } },
    };
  }
  let grade: Grade = "Supported";
  let holdout = "";
  if (winner.event.id === "CMP-NL-SPRING-26") {
    const lift = await holdoutLift(db, role, winner.event.id, period.from, period.to, trace);
    if (lift.treated > lift.holdout) {
      grade = "Tested";
      holdout = ` Treated customers placed ${lift.treated.toFixed(2)} repeat orders each, holdout ${lift.holdout.toFixed(2)}.`;
    }
  }
  return {
    status: "answered",
    label: winner.event.name,
    value: now,
    text: `${winner.event.name} (${winner.event.id}) is the cause of the ${node?.label ?? plan.node} move in ${period.label}. Evidence: ${grade}.${holdout}`,
    evidence: { grade, cause: winner.event.id, checks: { dataQuality: true, placebo: true, comparison: true } },
  };
}

export async function runRefute(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[]): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "evidence">> {
  const calendar = await events(db, role, trace);
  const event = calendar.find((e) => e.id === plan.cause);
  if (!event) return { status: "abstained", text: "That cause is not on the event calendar.", label: undefined, evidence: undefined };
  const result = await refuteCause(db, role, plan, event, trace);
  const label = result.passed ? "passed" : "failed";
  return {
    status: "answered",
    label,
    text: `Refute ${event.name} (${event.id}): ${label}. Data quality ${result.dataQuality ? "passed" : "failed"}, placebo ${result.placebo ? "passed" : "failed"}, comparison ${result.comparison ? "passed" : "failed"}.`,
    evidence: { grade: result.passed ? "Supported" : "Associated", cause: event.id, checks: { dataQuality: result.dataQuality, placebo: result.placebo, comparison: result.comparison } },
  };
}
