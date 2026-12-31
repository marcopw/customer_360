/**
 * Simulate operator (issue #30, slice 2.3). Runs a lever of a given size through the driver tree:
 * the lever's own node, its side effects and its limits per country and role. The effect per unit
 * comes from the lever's past uses in the event calendar:
 * - a campaign with a random holdout gives extra repeat orders per exposed customer, with a 95% interval
 *   (grade Tested when the interval is above zero, else Associated);
 * - any other past use gives a difference-in-differences: the event country against the other countries,
 *   against the same weeks a year earlier (grade Associated, range half to one and a half times the point).
 * The answer is a range in euros on the base period, marked as an estimate.
 */
import { activeDataset, countryCode } from "../dataset/config";
import type { Role } from "../ontology/types";
import { isAdditive } from "../strategy/measure";
import { type Lever, simulateRoles, type StrategyModel, type TreeNode } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { libraryFor } from "../strategy/evidence-library";
import { compileCalendar, compileHoldout } from "./refute-sql";
import { Params } from "./sql";
import { nodeSql } from "./strategy-sql";
import type { AgentAnswer, AgentDb, Plan, TraceStep } from "./types";

type Result = Pick<AgentAnswer, "status" | "text" | "label" | "value" | "unit" | "groups" | "evidence">;

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const addYears = (d: string, n: number) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
const eur = (v: number) => `${v < 0 ? "−" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("en-GB")}`;
const pct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}%`;
const inPeriod = (label: string) => (/^last /.test(label) ? `in the ${label}` : /^(this|year)/.test(label) ? label : `in ${label}`);

/** How long a holdout campaign's effect is read after its start, in days. */
export const HOLDOUT_READ_DAYS = 61;
/** Window after a one-day event (a price change) over which its effect is read, in days. */
export const EVENT_READ_DAYS = 91;

export interface Effect {
  nodeId: string;
  /** "relative": change of the node in proportion; "absolute": extra units of a count node per reached customer per unit of size. */
  kind: "relative" | "absolute";
  low: number;
  high: number;
  point: number;
}

export interface LeverEvidence {
  eventId: string;
  /** Country of the past use, as the event calendar names it. */
  country: string | null;
  /** From the evidence library: a measured campaign that applies to this country only (slice 4.4). */
  fromLibrary?: boolean;
  eventName: string;
  method: "holdout" | "diff_in_diff";
  grade: "Associated" | "Tested";
  /** Per unit of the lever's size. */
  effects: Effect[];
  note: string;
}

function windowSql(role: Role, nodeId: string, from: string, to: string, country: string, others: boolean, model: StrategyModel) {
  const params = new Params();
  const sql = `SELECT ${nodeSql(nodeId, model)} AS value FROM ${role}.order_facts WHERE order_date >= ${params.add(from)} AND order_date <= ${params.add(to)} AND coalesce(country, 'Unknown') ${others ? "<>" : "="} ${params.add(country)}`;
  return { sql, params: params.values };
}

/** Why a lever cannot be simulated at this size, in this country, by this role; null when it can. */
export function leverLimit(lever: Lever, countryName: string, size: number, role: Role): string | null {
  const ds = activeDataset();
  const code = countryCode(countryName, ds) ?? countryName;
  if (!lever.sizing) return `${lever.label} has no sizing in the strategy model, so it cannot be simulated. Add its unit and the size of its past use.`;
  const allowed = simulateRoles(lever);
  if (!allowed.includes(role)) return `Only ${allowed.map((r) => (r === "analyst" ? "an analyst" : `a ${r}`)).join(" or ")} may simulate a ${lever.label.toLowerCase()}; you are signed in as ${role}.`;
  if (!lever.scope.countries.includes(code)) return `${lever.label} is not in scope for ${countryName}.`;
  const c = lever.scope.constraintsByCountry[code];
  if (!c) return `${lever.label} has no limits set for ${countryName}.`;
  if (lever.sizing.unit === "pct" && Math.abs(size) > c.priceChangeCapPct) return `${size}% is beyond the ${c.priceChangeCapPct}% price change limit for ${countryName}.`;
  if (lever.sizing.unit === "contacts_per_month" && (size <= 0 || size > c.maxContactsPerMonth)) return `${size} contacts per customer per month is beyond the limit of ${c.maxContactsPerMonth} for ${countryName}.`;
  return null;
}

/** Evidence per unit of size from the lever's past uses. */
export async function leverEvidence(db: AgentDb, role: Role, lever: Lever, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY, forCountry?: string): Promise<LeverEvidence[]> {
  const tested = lever.sizing?.testedSize ?? 1;
  const cal = compileCalendar(role);
  const events = (await db.query(cal.sql, cal.params, role)).map((e) => ({ id: String(e.event_id), name: String(e.name), kind: String(e.kind), country: e.country ? String(e.country) : null, start: String(e.start_date).slice(0, 10), end: String(e.end_date).slice(0, 10) }));
  const ds = activeDataset();
  const query = async (q: { sql: string; params: Record<string, string | number | boolean> }) => {
    trace.push({ step: "SQL", detail: q.sql.replace(/\n\s*/g, " ") });
    return db.query(q.sql, q.params, role);
  };
  const out: LeverEvidence[] = [];
  const target = model.nodes.find((n) => n.id === lever.nodeId);
  const library = libraryFor(lever.id, forCountry ? (countryCode(forCountry, ds) ?? forCountry) : null).map((x) => x.eventId);
  for (const id of [...new Set([...(lever.eventIds ?? []), ...library])]) {
    const fromLibrary = library.includes(id) && !(lever.eventIds ?? []).includes(id);
    const e = events.find((x) => x.id === id);
    if (!e?.country) continue;
    const country = ds.countries.find((c) => c.code === e.country)?.name ?? e.country;
    // A random holdout: extra repeat orders per exposed customer after the send.
    const exposed = Number((await query({ sql: `SELECT count(*) AS n FROM ${role}.campaign_exposures WHERE campaign_id = $id`, params: { id } }))[0]?.n ?? 0);
    if (exposed > 0 && target && isAdditive(target.id, model)) {
      const h = compileHoldout(role, id, e.start, addDays(e.start, HOLDOUT_READ_DAYS - 1));
      const rows = await query(h);
      const side = (t: boolean) => rows.find((r) => Boolean(r.treated) === t);
      const n1 = Number(side(true)?.customers ?? 0);
      const n0 = Number(side(false)?.customers ?? 0);
      if (n1 < 2 || n0 < 2) continue;
      const diff = Number(side(true)?.mean ?? 0) - Number(side(false)?.mean ?? 0);
      const se = Math.sqrt(Number(side(true)?.variance ?? 0) / n1 + Number(side(false)?.variance ?? 0) / n0);
      const low = diff - 1.96 * se;
      out.push({
        eventId: id,
        country: e.country,
        ...(fromLibrary ? { fromLibrary } : {}),
        eventName: e.name,
        method: "holdout",
        grade: low > 0 ? "Tested" : "Associated",
        effects: [{ nodeId: lever.nodeId, kind: "absolute", point: diff / tested, low: (diff >= 0 ? Math.max(0, low) : low) / tested, high: (diff + 1.96 * se) / tested }],
        note: `${e.name}: ${diff.toFixed(3)} extra repeat orders per reached customer in ${HOLDOUT_READ_DAYS} days against a random holdout (95% interval ${low.toFixed(3)} to ${(diff + 1.96 * se).toFixed(3)})`,
      });
      continue;
    }
    // Any other past use: the event country against the other countries, against the same days a year earlier.
    const from = e.start;
    const to = e.end > e.start ? e.end : addDays(e.start, EVENT_READ_DAYS - 1);
    const pause = /pause|stop/.test(e.kind);
    const effects: Effect[] = [];
    for (const nodeId of [lever.nodeId, ...lever.sideEffects.map((s) => s.nodeId)]) {
      const v = async (others: boolean, shift: number) => Number((await query(windowSql(role, nodeId, addYears(from, shift), addYears(to, shift), country, others, model)))[0]?.value ?? 0);
      const [mine, mineBefore, rest, restBefore] = [await v(false, 0), await v(false, -1), await v(true, 0), await v(true, -1)];
      if (!(mineBefore > 0 && rest > 0 && restBefore > 0)) continue;
      let r = mine / mineBefore / (rest / restBefore) - 1;
      // A pause turns the lever off: the lever's effect is the inverse of what the pause did.
      if (pause) r = 1 / (1 + r) - 1;
      const point = r / tested;
      effects.push({ nodeId, kind: "relative", point, low: Math.min(point * 0.5, point * 1.5), high: Math.max(point * 0.5, point * 1.5) });
    }
    if (!effects.length) continue;
    const label = (id: string) => model.nodes.find((n) => n.id === id)?.label.toLowerCase() ?? id;
    out.push({
      eventId: id,
      country: e.country,
      ...(fromLibrary ? { fromLibrary } : {}),
      eventName: e.name,
      method: "diff_in_diff",
      grade: "Associated",
      effects,
      note: `${e.name} (${from} to ${to}${pause ? ", read in reverse" : ""}): ${effects.map((x) => `${label(x.nodeId)} ${pct(x.point * tested)}`).join(", ")} in ${country} against the other countries and the year before`,
    });
  }
  return out;
}

/** The nearest node on the goal's product path, reached from this node through driverOf links. */
function pathNode(model: StrategyModel, nodeId: string): TreeNode | null {
  const onPath = new Set<string>();
  const walk = (id: string) => {
    onPath.add(id);
    const n = model.nodes.find((x) => x.id === id);
    if (n?.formula?.op === "product") n.formula.children.forEach(walk);
  };
  walk(model.goal.nodeId);
  let n = model.nodes.find((x) => x.id === nodeId);
  for (let i = 0; n && i < 5; i++) {
    if (onPath.has(n.id)) return n;
    n = n.driverOf ? model.nodes.find((x) => x.id === n!.driverOf) : undefined;
  }
  return null;
}

export interface Simulation {
  lever: Lever;
  goal: number;
  low: number;
  high: number;
  point: number;
  reach: number;
  /** Relative change per node of the goal's product path, low to high. */
  nodes: { nodeId: string; leverNode: string; label: string; low: number; high: number; point: number }[];
  evidence: LeverEvidence[];
  grade: "Associated" | "Tested";
}

/** The simulation itself, or why it was refused or could not run. */
export async function simulateLever(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<Simulation | { status: "refused" | "abstained"; text: string; label?: string }> {
  const lever = model.levers.find((l) => l.id === plan.lever);
  const period = plan.period!;
  const country = plan.country!;
  const size = plan.size!;
  if (!lever) return { status: "abstained", text: "That lever is not in the strategy model." };
  const limit = leverLimit(lever, country, size, role);
  if (limit) {
    trace.push({ step: "Refuse", detail: limit });
    return { status: "refused", text: `${limit} Nothing was simulated.`, label: lever.label };
  }
  const all = await leverEvidence(db, role, lever, trace, model, country);
  // A test against a random holdout in this country replaces estimates from other countries (slice 4.4).
  const code = countryCode(country, activeDataset()) ?? country;
  const own = all.filter((e) => e.method === "holdout" && (e.country === code || e.country === country));
  const evidence = own.length ? own : all;
  if (own.length && own.length < all.length) trace.push({ step: "Evidence", detail: `${lever.id} in ${country}: its own holdout test (${own.map((e) => e.eventId).join(", ")}) replaces ${all.length - own.length} past use${all.length - own.length === 1 ? "" : "s"} elsewhere` });
  if (!evidence.length) return { status: "abstained", text: `${lever.label} has no past use with data to estimate its effect from, so I won't guess. Record a past use in the event calendar, ideally with a holdout.`, label: lever.label };

  const value = async (nodeId: string) => Number((await db.query(...(() => { const q = windowSql(role, nodeId, period.from, period.to, country, false, model); trace.push({ step: "SQL", detail: q.sql }); return [q.sql, q.params, role] as const; })()))[0]?.value ?? 0);
  const goal = await value(model.goal.nodeId);
  const sizing = lever.sizing!;
  const months = days(period.from, period.to) / 30.4;
  // Reach of a contact lever: customers in the country who may be contacted.
  let reach = 0;
  if (sizing.unit === "contacts_per_month") {
    const code = countryCode(country, activeDataset()) ?? country;
    const consent = lever.scope.constraintsByCountry[code]?.consentRequired;
    const sql = `SELECT count(*) AS n FROM ${role}.customers WHERE country = $country${consent ? " AND email_consent" : ""}`;
    trace.push({ step: "SQL", detail: sql });
    reach = Number((await db.query(sql, { country }, role))[0]?.n ?? 0);
  }
  // A holdout reads the extra orders of one send, so each send in the window adds that many (size a month times months).
  // A past use read against other countries is a level change while the lever ran, so it scales with the size only.
  const sends = sizing.unit === "pct" ? size : size * months;
  const level = size;

  // Combine evidence per node: the widest range over the past uses, the mean of their points.
  const byNode = new Map<string, Effect>();
  for (const ev of evidence)
    for (const x of ev.effects) {
      const have = byNode.get(x.nodeId);
      byNode.set(x.nodeId, have ? { ...have, low: Math.min(have.low, x.low), high: Math.max(have.high, x.high), point: (have.point + x.point) / 2 } : { ...x });
    }

  // Each effect becomes a relative change on a node of the goal's product path.
  const scenarios: Simulation["nodes"] = [];
  for (const x of byNode.values()) {
    const node = model.nodes.find((n) => n.id === x.nodeId)!;
    const target = pathNode(model, x.nodeId);
    if (!target) continue;
    const base = await value(x.nodeId);
    const parentBase = target.id === node.id ? base : await value(target.id);
    const toPath = async (r: number) => {
      if (x.kind === "absolute") return parentBase > 0 ? (r * sends * reach) / parentBase : 0;
      const change = r * level;
      if (target.id === node.id || !isAdditive(node.id, model)) return change; // a rate driver moves its part in proportion
      return parentBase > 0 ? (change * base) / parentBase : 0; // a count driver adds its units to its part
    };
    scenarios.push({ nodeId: target.id, leverNode: node.id, label: `${node.label}${target.id !== node.id ? ` (through ${target.label.toLowerCase()})` : ""}`, low: await toPath(x.low), high: await toPath(x.high), point: await toPath(x.point) });
  }
  // Range: every combination of low and high per node, so a side effect pulling the other way widens it honestly.
  let lo = Infinity;
  let hi = -Infinity;
  const combos = 1 << scenarios.length;
  for (let m = 0; m < combos; m++) {
    const f = scenarios.reduce((acc, s, i) => acc * (1 + (m & (1 << i) ? s.high : s.low)), 1);
    lo = Math.min(lo, goal * (f - 1));
    hi = Math.max(hi, goal * (f - 1));
  }
  const point = goal * (scenarios.reduce((acc, s) => acc * (1 + s.point), 1) - 1);
  const grade = evidence.some((e) => e.grade === "Tested") ? "Tested" : "Associated";
  trace.push({ step: "Simulate", detail: `${lever.id} ${size} ${country}: ${Math.round(lo)} to ${Math.round(hi)}` });
  return { lever, goal, low: lo, high: hi, point, reach, nodes: scenarios, evidence, grade };
}

export async function runSimulate(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<Result> {
  const sim = await simulateLever(db, role, plan, trace, model);
  if ("status" in sim) return sim;
  const { lever, goal, low: lo, high: hi, point, reach, nodes: scenarios, evidence, grade } = sim;
  const { country, size, period } = { country: plan.country!, size: plan.size!, period: plan.period! };
  const sizing = lever.sizing!;
  const where = activeDataset().countries.find((c) => c.name === country)?.inSentence ?? country;
  const what = sizing.unit === "pct" ? `a ${Math.abs(size)}% ${size > 0 ? "rise" : "cut"} (${lever.label.toLowerCase()})` : `${lever.label.toLowerCase()} at ${size} contact${size === 1 ? "" : "s"} per customer per month${reach ? ` to the ${reach.toLocaleString("en-GB")} customers who may be contacted` : ""}`;
  const approve = lever.scope.roles.approve.join(" or ");
  const text =
    `Estimate: ${what} in ${where} would have changed net revenue by ${eur(lo)} to ${eur(hi)} ${inPeriod(period.label)} (central ${eur(point)} on ${eur(goal)}). ` +
    `${scenarios.map((s) => `${s.label} ${pct(s.low)} to ${pct(s.high)}`).join("; ")}. ` +
    `Evidence (${grade}): ${evidence.map((e) => e.note).join("; ")}. ` +
    `Effects are scaled linearly from the past use (${sizing.testedSize}${sizing.unit === "pct" ? "%" : " contact a month"}); this is a range on the tree's formula, not a forecast. A ${approve} has to approve it before it runs.`;
  return {
    status: "answered",
    text,
    label: lever.label,
    value: Math.round(point * 100) / 100,
    unit: "eur",
    groups: [
      { key: "low", value: Math.round(lo * 100) / 100 },
      { key: "high", value: Math.round(hi * 100) / 100 },
    ],
    evidence: { grade, cause: evidence[0].eventName, checks: { dataQuality: true, placebo: false, comparison: evidence.some((e) => e.method === "diff_in_diff") } },
  };
}
