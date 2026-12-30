/**
 * Test design operator (issue #41, slice 3.3). For a lever in a country it designs a randomised test:
 * the success metric, the holdout share, the customers per arm, how long it runs and when to review it.
 *
 * - Metric: the lever's own node per customer when that node is a count (repeat orders for an email);
 *   net revenue per customer otherwise (a price change moves order value, not a count).
 * - Expected change per customer: from the lever's past uses that are not confounded (ADR 0032).
 * - Spread: the metric's own variance per customer in the data, over a window as long as the test.
 * - A design can tell when 2.8 standard errors (5% significance, 80% power) fit inside the expected change.
 *   Of the designs that can, it picks the one that holds out the fewest customer-months, so a longer test
 *   with a small holdout beats a short one that holds out half the customers.
 * - When no design up to six months and half held out can tell, it says so with the numbers, and tries
 *   pooling the countries where the role may also propose the lever.
 */
import { AS_OF, isoDate } from "../data/random";
import { activeDataset, countryCode, countryName } from "../dataset/config";
import type { Role } from "../ontology/types";
import { isAdditive } from "../strategy/measure";
import type { Lever, StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { compileCalendar } from "./refute-sql";
import { leverEvidence, leverLimit } from "./simulate";
import { nodeSql } from "./strategy-sql";
import type { AgentAnswer, AgentDb, Plan, TestPlan, TraceStep } from "./types";

/** Each arm needs at least this many customers (the minimum group size policy). */
export const MIN_ARM = 5;
const Z = 1.96 + 0.84;
const HOLDOUT_STEPS = [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5];
export const MAX_TEST_MONTHS = 6;
const MONTH_DAYS = 30;

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const num = (v: number, d = 3) => (Math.abs(v) >= 10 ? Math.round(v).toLocaleString("nl-NL") : v.toLocaleString("nl-NL", { maximumFractionDigits: d }));

interface Spread {
  n: number;
  mean: number;
  variance: number;
}

/** Customers the lever reaches in a country, with the mean and variance of the metric per customer over the window. */
async function spread(db: AgentDb, role: Role, lever: Lever, metricNode: string, country: string, from: string, to: string, model: StrategyModel, trace: TraceStep[]): Promise<Spread> {
  const code = countryCode(country, activeDataset()) ?? country;
  const consent = lever.sizing?.unit !== "pct" && lever.scope.constraintsByCountry[code]?.consentRequired;
  // An imported dataset may have orders only, with no customer list: then the customers are those
  // who ever ordered in the country. Without a customer list nobody's consent is known, so a lever
  // that needs consent reaches no one.
  const sql = `WITH per AS (SELECT profile_id, ${nodeSql(metricNode, model)} AS v FROM ${role}.order_facts WHERE order_date >= $from AND order_date <= $to GROUP BY profile_id),
    listed AS (SELECT c.id FROM ${role}.customers c WHERE c.country = $country${consent ? " AND c.email_consent" : ""}),
    base AS (SELECT id FROM listed UNION ALL
      SELECT DISTINCT o.profile_id AS id FROM ${role}.order_facts o WHERE o.country = $country AND o.order_date <= $to${consent ? " AND false" : ""} AND NOT EXISTS (SELECT 1 FROM ${role}.customers))
    SELECT count(*) AS n, coalesce(avg(coalesce(per.v, 0)), 0) AS mean, coalesce(var_samp(coalesce(per.v, 0)), 0) AS variance
    FROM base LEFT JOIN per ON per.profile_id = base.id`;
  trace.push({ step: "SQL", detail: sql.replace(/\n\s*/g, " ") });
  const r = (await db.query(sql, { from, to, country }, role))[0] ?? {};
  return { n: Number(r.n ?? 0), mean: Number(r.mean ?? 0), variance: Number(r.variance ?? 0) };
}

const pool = (xs: Spread[]): Spread => {
  const n = xs.reduce((s, x) => s + x.n, 0);
  const mean = xs.reduce((s, x) => s + x.n * x.mean, 0) / Math.max(1, n);
  const variance = xs.reduce((s, x) => s + (x.n - 1) * x.variance + x.n * (x.mean - mean) ** 2, 0) / Math.max(1, n - 1);
  return { n, mean, variance };
};

/** The cheapest design (fewest customer-months held out) that can tell the change, or the best it could do. */
interface Design {
  months: number;
  share: number;
  n: number;
  treated: number;
  holdout: number;
  detectable: number;
  expected: number;
}

async function search(perMonth: number, spreadFor: (months: number) => Promise<Spread>): Promise<{ best: Design | null; closest: Design | null }> {
  let best: Design | null = null as Design | null;
  let closest: Design | null = null as Design | null;
  for (let months = 1; months <= MAX_TEST_MONTHS; months++) {
    const s = await spreadFor(months);
    const expected = perMonth * months;
    for (const share of HOLDOUT_STEPS) {
      const holdout = Math.round(s.n * share);
      const treated = s.n - holdout;
      if (holdout < MIN_ARM || treated < MIN_ARM) continue;
      const detectable = Z * Math.sqrt(s.variance * (1 / treated + 1 / holdout));
      const d: Design = { months, share, n: s.n, treated, holdout, detectable, expected };
      if (detectable <= expected) {
        if (!best || share * months < best.share * best.months) best = d;
      } else if (!closest || detectable / expected < closest.detectable / closest.expected) closest = d;
    }
  }
  return { best, closest };
}

/** Past uses of a lever whose read window overlaps another event in the same country: their effect can't be told apart. */
export async function confounded(
  db: AgentDb,
  role: Role,
  lever: Lever,
  trace: TraceStep[],
): Promise<Map<string, string>> {
  const cal = compileCalendar(role);
  trace.push({ step: "SQL", detail: cal.sql });
  const events = (await db.query(cal.sql, cal.params, role)).map((e) => ({
    id: String(e.event_id),
    name: String(e.name),
    country: e.country ? String(e.country) : null,
    start: String(e.start_date).slice(0, 10),
    end: String(e.end_date).slice(0, 10),
  }));
  const own = new Set(lever.eventIds ?? []);
  const out = new Map<string, string>();
  for (const id of lever.eventIds ?? []) {
    const e = events.find((x) => x.id === id);
    if (!e?.country) continue;
    const clash = events.find(
      (x) =>
        !own.has(x.id) &&
        x.country === e.country &&
        x.start <= e.end &&
        x.end >= e.start,
    );
    if (clash)
      out.set(
        id,
        `${e.name} (${e.start} to ${e.end}) overlapped ${clash.name} (${clash.start} to ${clash.end}) in the same country`,
      );
  }
  return out;
}

export async function designLeverTest(db: AgentDb, role: Role, lever: Lever, country: string, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY, proposer: Role = role): Promise<TestPlan | { status: "refused" | "abstained"; text: string }> {
  if (!lever.scope.roles.propose.includes(proposer)) return { status: "refused", text: `Only a ${lever.scope.roles.propose.join(" or ")} may propose a ${lever.label.toLowerCase()}, so only they can design its test; you are signed in as ${proposer}.` };
  const code = countryCode(country, activeDataset()) ?? country;
  const cap = lever.scope.constraintsByCountry[code];
  const size = lever.sizing?.unit === "pct" ? Math.min(5, cap?.priceChangeCapPct ?? 5) : Math.min(1, cap?.maxContactsPerMonth ?? 1);
  const limit = leverLimit(lever, country, size, role);
  if (limit) return { status: "refused", text: `${limit} No test was designed.` };
  const bad = await confounded(db, role, lever, trace);
  const clean = (lever.eventIds ?? []).filter((id) => !bad.has(id));
  const all = await leverEvidence(db, role, { ...lever, eventIds: clean }, trace, model, country);
  const own = all.filter((e) => e.method === "holdout" && (e.country === code || e.country === country));
  const evidence = (own.length ? own : all).flatMap((e) => e.effects.filter((x) => x.nodeId === lever.nodeId));
  if (!evidence.length)
    return { status: "abstained", text: `${lever.label} has no past use that is not confounded${bad.size ? ` (${[...bad.values()].join("; ")})` : ""}, so there is no expected effect to size a test for. Run a first test with a large holdout, or record a clean past use.` };

  const countMetric = isAdditive(lever.nodeId, model) && model.nodes.find((n) => n.id === lever.nodeId)?.unit === "count";
  const metricNode = countMetric ? lever.nodeId : model.goal.nodeId;
  const metricLabel = `${model.nodes.find((n) => n.id === metricNode)?.label.toLowerCase() ?? metricNode} per customer`;
  const fmt = (v: number) => (countMetric ? num(v) : `€ ${num(v, 2)}`);
  const asOf = isoDate(AS_OF);
  const spreadIn = (c: string) => (months: number) => spread(db, role, lever, metricNode, c, addDays(asOf, -months * MONTH_DAYS + 1), asOf, model, trace);
  // Expected change per customer per month on the metric, from the central estimate of each clean past use.
  const point = evidence.reduce((s, x) => s + x.point, 0) / evidence.length;
  const base = await spreadIn(country)(1);
  let perMonth: number;
  if (evidence[0].kind === "absolute") perMonth = point * size;
  else if (countMetric) perMonth = point * size * base.mean;
  else {
    // A relative change of a rate (order value): it moves net revenue per customer in proportion.
    const rev = await spread(db, role, lever, model.goal.nodeId, country, addDays(asOf, -MONTH_DAYS + 1), asOf, model, trace);
    perMonth = point * size * rev.mean;
  }
  if (!(perMonth > 0)) return { status: "answered", unit: countMetric ? "count" : "eur", feasible: false, lever: lever.id, label: lever.label, countries: [country], metric: metricLabel, months: 0, holdoutPct: 0, treated: 0, holdout: 0, expected: perMonth, detectable: Infinity, start: addDays(asOf, 1), review: addDays(asOf, 1), reason: `The central estimate does not move ${metricLabel} up, so a test has nothing to find.` };

  const alone = await search(perMonth, spreadIn(country));
  const sizeOf = async (c: string) => (await spreadIn(c)(1)).n;
  const pick = async (r: Design, countries: string[], reason: string): Promise<TestPlan> => ({
    status: "answered",
    unit: countMetric ? "count" : "eur",
    feasible: true,
    lever: lever.id,
    label: lever.label,
    countries,
    metric: metricLabel,
    months: r.months,
    holdoutPct: Math.round(r.share * 100),
    treated: r.treated,
    holdout: r.holdout,
    expected: r.expected,
    detectable: r.detectable,
    start: addDays(asOf, 1),
    review: addDays(asOf, r.months * MONTH_DAYS + 1),
    reason,
    audience: await Promise.all(countries.map(async (c) => ({ country: c, n: await sizeOf(c) }))),
    ...(alone.closest && countries.length > 1 ? { alone: { detectable: alone.closest.detectable, expected: alone.closest.expected } } : {}),
  });
  if (alone.best) return pick(alone.best, [country], "");
  const others = lever.scope.countries.map((c) => countryName(c)).filter((c): c is string => Boolean(c) && c !== country);
  const sizes = await Promise.all(others.map(async (c) => ({ c, n: (await spreadIn(c)(1)).n })));
  sizes.sort((a, b) => b.n - a.n);
  const tooSmall = alone.closest
    ? `${country} alone is too small: even ${MAX_TEST_MONTHS} months with half held out would only see a change of ${fmt(alone.closest.detectable)} per customer, against ${fmt(alone.closest.expected)} expected.`
    : `${country} alone has too few customers for two groups of ${MIN_ARM}.`;
  for (let i = 1; i <= sizes.length; i++) {
    const cs = [country, ...sizes.slice(0, i).map((x) => x.c)];
    const pooled = await search(perMonth, async (m) => pool(await Promise.all(cs.map((c) => spreadIn(c)(m)))));
    if (pooled.best) return pick(pooled.best, cs, tooSmall);
  }
  const c = alone.closest;
  return { status: "answered", unit: countMetric ? "count" : "eur", feasible: false, lever: lever.id, label: lever.label, countries: [country, ...sizes.map((x) => x.c)], metric: metricLabel, months: MAX_TEST_MONTHS, holdoutPct: 50, treated: c?.treated ?? 0, holdout: c?.holdout ?? 0, expected: c?.expected ?? perMonth * MAX_TEST_MONTHS, detectable: c?.detectable ?? Infinity, start: addDays(asOf, 1), review: addDays(asOf, 1), ...(c ? { alone: { detectable: c.detectable, expected: c.expected } } : {}), reason: `${tooSmall} Pooling every country where it may run does not get there either. Not enough customers to tell.` };
}

export async function runTestDesign(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY, proposer: Role = role): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "testPlan">> {
  const lever = model.levers.find((l) => l.id === plan.lever);
  if (!lever) return { status: "abstained", text: "That lever is not in the strategy model." };
  const t = await designLeverTest(db, role, lever, plan.country!, trace, model, proposer);
  if (t.status !== "answered") return { ...t, label: lever.label };
  const fmt = (v: number) => (t.unit === "count" ? num(v) : `€ ${num(v, 2)}`);
  const plural = (n: number, w: string) => `${n.toLocaleString("nl-NL")} ${w}${n === 1 ? "" : "s"}`;
  trace.push({ step: "Test design", detail: `${t.lever} ${t.countries.join("+")}: ${t.feasible ? `${t.months} months, holdout ${t.holdoutPct}%` : "not enough customers"}` });
  if (!t.feasible) return { status: "answered", label: lever.label, testPlan: t, text: `No test of ${lever.label.toLowerCase()} in ${activeDataset().countries.find((x) => x.name === plan.country)?.inSentence ?? plan.country} can tell its effect from zero. ${t.reason}` };
  const name = (c: string) => activeDataset().countries.find((x) => x.name === c)?.inSentence ?? c;
  const list = t.countries.map(name);
  const where = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]} together` : list[0];
  const text =
    `Test ${lever.label.toLowerCase()} in ${where} for ${plural(t.months, "month")}, from ${day(t.start)}, and review it on ${day(t.review)}. ` +
    `Hold out ${t.holdoutPct}% at random: ${plural(t.holdout, "customer")} get nothing, ${plural(t.treated, "customer")} get the lever. ` +
    `Success metric: ${t.metric}, reached against held out. The past uses expect +${fmt(t.expected)} per customer over the test; this design can tell a change of ${fmt(t.detectable)} or more from zero (80% power, 5% significance). ` +
    `Call it a success when the difference is above zero at that level and the gain pays for the lever's cost.${t.reason ? ` ${t.reason}` : ""}`;
  return { status: "answered", label: lever.label, testPlan: t, text };
}
