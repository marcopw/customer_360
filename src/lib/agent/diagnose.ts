/**
 * Why answers and the refute operator. Candidate causes come only from the event calendar.
 * A cause is named only after the data-quality, placebo and comparison checks pass.
 */
import type { Role } from "../ontology/types";
import { previousPeriod } from "./calendar";
import { compileHoldout, compileCalendar, compileFeedGaps, compilePeriodNode } from "./refute-sql";
import type { AgentAnswer, AgentDb, Plan, TraceStep } from "./types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import type { StrategyModel } from "../strategy/types";
import { activeDataset, kindNodes } from "../dataset/config";
import { isAdditive } from "../strategy/measure";
import { eur, num, pct } from "../money";

export type Grade = "Observed" | "Associated" | "Supported" | "Tested";

/** Country codes, names, and which nodes each event kind can move come from the dataset config. */
const countryOf = (code: string) => activeDataset().countries.find((c) => c.code === code)?.name;
const countries = () => activeDataset().countries.map((c) => c.name);
/** Volume nodes (counts and sums) can lose rows to a feed gap; ratios mostly cannot. */
const isVolume = (nodeId: string, model: StrategyModel) => isAdditive(nodeId, model);
/** A period move smaller than this is normal variation. */
export const MOVE_SHARE = 0.1;

const day = (v: unknown) => String(v ?? "").slice(0, 10);
const rel = (now: number, was: number) => (was === 0 ? (now === 0 ? 0 : 1) : (now - was) / Math.abs(was));
const monthEnd = (from: string) => {
  const d = new Date(`${from}T00:00:00Z`);
  return from.endsWith("-01") && new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};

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

async function nodeAt(db: AgentDb, role: Role, node: string, from: string, to: string, country: string | undefined, trace: TraceStep[], model: StrategyModel) {
  const q = compilePeriodNode(role, node, from, to, country, model);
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

/** A cause is a change: it starts in the period or up to 31 days before it, or it ends in the period. */
const isChange = (e: EventRow, from: string, to: string) => {
  const lead = new Date(`${from}T00:00:00Z`);
  lead.setUTCDate(lead.getUTCDate() - 31);
  const leadDay = lead.toISOString().slice(0, 10);
  const starts = e.start >= leadDay && e.start <= to;
  const ends = e.end >= from && e.end <= to && e.start < from;
  return starts || ends;
};

async function windowGaps(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[]) {
  const period = plan.period!;
  const prev = previousPeriod(period);
  const before = previousPeriod(prev);
  const asked = await gapsIn(db, role, period.from, period.to, trace);
  const prior = await gapsIn(db, role, prev.from, prev.to, trace);
  const placebo = await gapsIn(db, role, before.from, before.to, trace);
  return { asked, prior, placebo, prev, before };
}

export async function refuteCause(db: AgentDb, role: Role, plan: Plan, event: EventRow, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<RefuteResult> {
  const period = plan.period!;
  const { asked: askedGaps, prior, placebo: placeboGaps, prev, before } = await windowGaps(db, role, plan, trace);
  const gaps = [...askedGaps, ...prior, ...placeboGaps];
  // Measure the scope the question asked for. An unscoped question is not rewritten to the event's country.
  const country = plan.country;
  const now = await nodeAt(db, role, plan.node!, period.from, period.to, country, trace, model);
  const was = await nodeAt(db, role, plan.node!, prev.from, prev.to, country, trace, model);
  const placeboWas = await nodeAt(db, role, plan.node!, before.from, before.to, country, trace, model);
  const asked = rel(now, was);
  const placeboMove = rel(was, placeboWas);
  const dir = Math.sign(asked) || 1;
  const placebo = Math.sign(placeboMove) !== dir || Math.abs(placeboMove) < Math.abs(asked) / 2;
  let comparison = false;
  const eventCountry = event.country ? countryOf(event.country) : undefined;
  if (eventCountry && (!plan.country || plan.country === eventCountry)) {
    const moves = [];
    for (const c of countries()) {
      const a = await nodeAt(db, role, plan.node!, period.from, period.to, c, trace, model);
      const b = await nodeAt(db, role, plan.node!, prev.from, prev.to, c, trace, model);
      moves.push({ c, change: a - b, move: rel(a, b) * dir });
    }
    const mine = moves.find((m) => m.c === eventCountry);
    const total = moves.reduce((s, m) => s + m.change, 0);
    const largest = moves.every((m) => m.c === eventCountry || m.move < (mine?.move ?? 0));
    const carries = plan.country ? true : !!mine && Math.sign(total) === dir && Math.abs(mine.change) > Math.abs(total) / 2 && Math.sign(mine.change) === dir;
    comparison = !!mine && mine.move > 0 && largest && carries;
  }
  // A one-month volume baseline that contains a feed gap is not usable. A longer window still runs.
  const baselineGap = isVolume(plan.node!, model) && prior.length > 0 && monthEnd(prev.from) === prev.to;
  const dataQuality = askedGaps.length === 0 && placeboGaps.length === 0 && !baselineGap;
  return { passed: dataQuality && placebo && comparison, dataQuality, placebo, comparison, gaps, asked, placeboMove };
}

async function holdoutTest(db: AgentDb, role: Role, campaignId: string, from: string, to: string, trace: TraceStep[]) {
  const q = compileHoldout(role, campaignId, from, to);
  trace.push({ step: "SQL", detail: q.sql.replace(/\n/g, " ") });
  const rows = await db.query(q.sql, q.params, role);
  const side = (treated: boolean) => rows.find((r) => Boolean(r.treated) === treated);
  const t = side(true);
  const h = side(false);
  const n1 = Number(t?.customers ?? 0);
  const n0 = Number(h?.customers ?? 0);
  if (n1 < 2 || n0 < 2) return null;
  const diff = Number(t?.mean ?? 0) - Number(h?.mean ?? 0);
  const se = Math.sqrt(Number(t?.variance ?? 0) / n1 + Number(h?.variance ?? 0) / n0);
  const low = diff - 1.96 * se;
  return { diff, low, treated: Number(t?.mean ?? 0), holdout: Number(h?.mean ?? 0), tested: low > 0 };
}

async function exposuresExist(db: AgentDb, role: Role, campaignId: string, trace: TraceStep[]) {
  const sql = `SELECT count(*) AS n FROM ${role}.campaign_exposures WHERE campaign_id = $id`;
  trace.push({ step: "SQL", detail: sql });
  return Number((await db.query(sql, { id: campaignId }, role))[0]?.n ?? 0) > 0;
}

/** The first check a candidate cause failed, in plain words. */
function failedCheck(event: EventRow, r: RefuteResult, nodeId: string, model: StrategyModel): string {
  const label = model.nodes.find((n) => n.id === nodeId)?.label.toLowerCase() ?? nodeId;
  if (!r.dataQuality) return "the shop feed missed days in the periods compared, so the numbers cannot carry a cause";
  if (!r.placebo) return `${label} was already moving the same way in the period before it started`;
  if (!event.country) return "it went to every country, so there is no country without it to show the difference";
  return `${countryOf(event.country) ?? event.country} did not move more than the countries it did not reach`;
}

const shiftYear = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4) === "-02-29" ? "-02-28" : d.slice(4)}`;
const moved = (label: string) => (/^(last|this|next)\b/.test(label) ? label : `in ${label}`);

export async function runDiagnose(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "evidence" | "value" | "keyFindings">> {
  const node = model.nodes.find((n) => n.id === plan.node);
  const period = plan.period!;
  const gaps = await windowGaps(db, role, plan, trace);
  if (gaps.asked.length) {
    return {
      status: "answered",
      label: "data quality",
      text: `${node?.label ?? "The metric"} ${moved(period.label)} is a data-quality issue, not a sales trend. The shop feed delivered no rows on ${gaps.asked.join(", ")}.`,
      evidence: { grade: "Observed", cause: null, checks: { dataQuality: false, placebo: false, comparison: false } },
    };
  }
  const volumeBaselineGap = isVolume(plan.node!, model) && gaps.prior.length > 0 && monthEnd(gaps.prev.from) === gaps.prev.to;
  if (volumeBaselineGap) {
    return {
      status: "answered",
      label: "data quality",
      text: `${node?.label ?? plan.node} ${moved(period.label)} is compared with a period whose shop feed delivered no rows on ${gaps.prior.join(", ")}. That gap can look like a rise, so no cause is named.`,
      evidence: { grade: "Observed", cause: null, checks: { dataQuality: false, placebo: false, comparison: false } },
    };
  }
  const now = await nodeAt(db, role, plan.node!, period.from, period.to, plan.country, trace, model);
  const was = await nodeAt(db, role, plan.node!, gaps.prev.from, gaps.prev.to, plan.country, trace, model);
  const move = rel(now, was);
  // How big the move was, and which formula parts carried it: the explanation starts with the numbers.
  const show = (v: number) => (node?.unit === "eur" ? eur(v, Math.abs(v) < 1000 ? 2 : 0) : num(v, node?.unit === "ratio" ? 2 : 0));
  const signed = (r: number) => `${r >= 0 ? "+" : "−"}${pct(Math.abs(r))}`;
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const where = plan.country ? ` in ${plan.country}` : "";
  const dir = move >= 0 ? "up" : "down";
  let size = `${node?.label ?? plan.node}${where} ${moved(period.label)} (${day(period.from)} to ${day(period.to)}) was ${show(now)}, ${dir} ${pct(Math.abs(move))} on ${show(was)} in ${/quarter/.test(gaps.prev.label ?? "") ? gaps.prev.label : "the period before"} (${day(gaps.prev.from)} to ${day(gaps.prev.to)}).`;
  if (node?.formula?.op === "product" && Math.abs(move) >= MOVE_SHARE) {
    const parts: string[] = [];
    for (const child of node.formula.children) {
      const c = model.nodes.find((n) => n.id === child);
      const a = await nodeAt(db, role, child, period.from, period.to, plan.country, trace, model);
      const b = await nodeAt(db, role, child, gaps.prev.from, gaps.prev.to, plan.country, trace, model);
      parts.push(`${(c?.label ?? child).toLowerCase()} (${signed(rel(a, b))})`);
    }
    size += ` It came from ${parts.join(" and ")}.`;
  }
  if (Math.abs(move) < MOVE_SHARE) {
    return {
      status: "answered",
      label: "normal variation",
      value: now,
      text: `${size} That is normal variation. No cause is named.`,
      evidence: { grade: "Observed", cause: null, checks: { dataQuality: true, placebo: false, comparison: false } },
    };
  }
  const calendar = await events(db, role, trace);
  const candidates = calendar.filter((e) => isChange(e, period.from, period.to) && kindNodes(e.kind).includes(plan.node!) && (!plan.country || !e.country || countryOf(e.country) === plan.country));
  const ranked: { event: EventRow; result: RefuteResult }[] = [];
  for (const event of candidates) ranked.push({ event, result: await refuteCause(db, role, plan, event, trace, model) });
  const checksPassed = (r: RefuteResult) => Number(r.dataQuality) + Number(r.placebo) + Number(r.comparison);
  ranked.sort((a, b) => Number(b.result.passed) - Number(a.result.passed) || checksPassed(b.result) - checksPassed(a.result) || Number(!!b.event.country) - Number(!!a.event.country));
  const winner = ranked.find((r) => r.result.passed && r.event.country);
  if (!winner) {
    const near = ranked[0];
    // A real move with no cause that survives the checks. The same period a year earlier shows whether it is
    // the usual season, which the event calendar cannot know.
    const lastYear = await nodeAt(db, role, plan.node!, shiftYear(period.from), shiftYear(period.to), plan.country, trace, model);
    const lastYearPrev = await nodeAt(db, role, plan.node!, shiftYear(gaps.prev.from), shiftYear(gaps.prev.to), plan.country, trace, model);
    const lyMove = lastYear > 0 && lastYearPrev > 0 ? rel(lastYear, lastYearPrev) : null;
    // Mostly the season: last year moved the same way, and against last year the level barely moved.
    const seasonal = lyMove !== null && Math.sign(lyMove) === Math.sign(move) && Math.abs(rel(now, lastYear)) < Math.abs(move) / 2;
    const season =
      lyMove === null
        ? ""
        : ` ${seasonal ? "That is mostly the season: a" : "A"} year earlier the same months moved ${signed(lyMove)}, and against the same period last year it is ${signed(rel(now, lastYear))}.`;
    const nextStep = plan.country
      ? ` To dig further, ask how ${plan.country} compares with the other countries.`
      : ` To dig further, ask why it moved in one country, such as ${countries()[0]}.`;
    const keyFindings = [{ what: `the move: ${dir} ${pct(Math.abs(move))}`, figures: [pct(Math.abs(move))] }];
    if (lyMove !== null) keyFindings.push({ what: seasonal ? `the season: a year earlier the same months moved ${signed(lyMove)}` : `a year earlier the same months moved ${signed(lyMove)}`, figures: [pct(Math.abs(lyMove))] });
    return {
      status: "answered",
      label: "no cause named",
      keyFindings,
      value: now,
      text: near
        ? `${size}${season} ${near.event.name} (${day(near.event.start)}) lines up in time, but it is not named as the cause: ${failedCheck(near.event, near.result, plan.node!, model)}.${nextStep}`
        : `${size}${season} No event on the calendar lines up with it, so no cause is named.${nextStep}`,
      evidence: { grade: near ? "Associated" : "Observed", cause: null, checks: near ? { dataQuality: near.result.dataQuality, placebo: near.result.placebo, comparison: near.result.comparison } : { dataQuality: true, placebo: false, comparison: false } },
    };
  }
  let grade: Grade = "Supported";
  let holdout = "";
  if (await exposuresExist(db, role, winner.event.id, trace)) {
    const test = await holdoutTest(db, role, winner.event.id, period.from, period.to, trace);
    if (test?.tested) {
      grade = "Tested";
      holdout = ` Treated customers placed ${test.treated.toFixed(2)} repeat orders each, holdout ${test.holdout.toFixed(2)}. The 95% interval on the difference starts at ${test.low.toFixed(2)}.`;
    }
  }
  let share = "";
  if (!plan.country && winner.event.country) {
    const c = countryOf(winner.event.country);
    const cNow = await nodeAt(db, role, plan.node!, period.from, period.to, c, trace, model);
    const cWas = await nodeAt(db, role, plan.node!, gaps.prev.from, gaps.prev.to, c, trace, model);
    const word = now >= was ? "rise" : "fall";
    share = ` The ${word} is mostly in ${c} (${(cNow - cWas).toFixed(0)} of ${(now - was).toFixed(0)}).`;
  }
  return {
    status: "answered",
    label: winner.event.name,
    keyFindings: [{ what: `the move: ${dir} ${pct(Math.abs(move))}`, figures: [pct(Math.abs(move))] }],
    value: now,
    text: `${winner.event.name} (${winner.event.id}, ${day(winner.event.start)}) is the cause of the ${node?.label ?? plan.node} move ${moved(period.label)}. Evidence: ${grade}. ${size}${share}${holdout} It passed all three checks: the data was complete, the period before did not already move this way, and ${countryOf(winner.event.country!) ?? "its country"} moved more than the countries it did not reach.`,
    evidence: { grade, cause: winner.event.id, checks: { dataQuality: winner.result.dataQuality, placebo: winner.result.placebo, comparison: winner.result.comparison } },
  };
}

export async function runRefute(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "evidence">> {
  const calendar = await events(db, role, trace);
  const event = calendar.find((e) => e.id === plan.cause);
  if (!event) return { status: "abstained", text: "That cause is not on the event calendar.", label: undefined, evidence: undefined };
  if (plan.country && event.country && countryOf(event.country) !== plan.country) {
    return { status: "answered", label: "does not apply", text: `${event.name} (${event.id}) does not apply to ${plan.country}.`, evidence: { grade: "Observed", cause: null, checks: { dataQuality: false, placebo: false, comparison: false } } };
  }
  const result = await refuteCause(db, role, plan, event, trace, model);
  const label = result.passed ? "passed" : "failed";
  return {
    status: "answered",
    label,
    text: `Refute ${event.name} (${event.id}): ${label}. Data quality ${result.dataQuality ? "passed" : "failed"}, placebo ${result.placebo ? "passed" : "failed"}, comparison ${result.comparison ? "passed" : "failed"}.`,
    evidence: { grade: result.passed ? "Supported" : "Associated", cause: event.id, checks: { dataQuality: result.dataQuality, placebo: result.placebo, comparison: result.comparison } },
  };
}
