/**
 * Measure operator (issue #56, slice 4.2). Did a campaign work? It reads the campaign against its
 * random holdout, never before and after:
 *
 * - Metric: repeat orders per exposed customer in the read window (the send plus 61 days, cut at the
 *   as-of date), treated against holdout, with a 95% interval.
 * - Euros: the extra orders times the treated customers times their net revenue per order in the
 *   window, at the model's gross margin. Cost: one send per treated customer plus a month of the
 *   lever's fixed cost. ROI is on margin only (Marco, 2026-12-30).
 * - Verdict: "worked" when the interval is above zero; "no effect" when it contains zero and either
 *   the central estimate is not above zero or even the high end would not pay for the email;
 *   "inconclusive" when it contains zero but an effect that pays is still inside it; "hurt" below zero.
 * - A campaign without a random holdout gets no uplift claim: before and after can't separate the
 *   email from what customers would have done anyway.
 */
import { AS_OF, isoDate } from "../data/random";
import { activeDataset } from "../dataset/config";
import type { Role } from "../ontology/types";
import type { Lever, StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { compileCalendar, compileHoldout } from "./refute-sql";
import { HOLDOUT_READ_DAYS } from "./simulate";
import type { AgentAnswer, AgentDb, CampaignMeasure, Plan, TraceStep } from "./types";

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const span = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const n3 = (v: number) => v.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const eur = (v: number) => `${v < 0 ? "-" : ""}€ ${Math.round(Math.abs(v)).toLocaleString("nl-NL")}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The lever a campaign is costed as: the one that lists it as a past use, else the email lever in its country on the same node. */
export function campaignLever(model: StrategyModel, eventId: string, countryCodeOf: string | null): Lever | undefined {
  return (
    model.levers.find((l) => l.eventIds?.includes(eventId)) ??
    model.levers.find((l) => l.actionType === "email_campaign" && l.nodeId === "repeat_orders" && (!countryCodeOf || l.scope.countries.includes(countryCodeOf)) && l.cost)
  );
}

async function arms(db: AgentDb, role: Role, id: string, from: string, to: string, trace: TraceStep[]) {
  const h = compileHoldout(role, id, from, to);
  trace.push({ step: "SQL", detail: h.sql.replace(/\n\s*/g, " ") });
  const rows = await db.query(h.sql, h.params, role);
  const side = (t: boolean) => rows.find((r) => Boolean(r.treated) === t);
  const pick = (t: boolean) => ({ n: Number(side(t)?.customers ?? 0), mean: Number(side(t)?.mean ?? 0), variance: Number(side(t)?.variance ?? 0) });
  return { treated: pick(true), holdout: pick(false) };
}

export async function measureCampaign(db: AgentDb, role: Role, eventId: string, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<CampaignMeasure | { status: "abstained"; text: string }> {
  const cal = compileCalendar(role);
  const event = (await db.query(cal.sql, cal.params, role)).find((e) => String(e.event_id) === eventId);
  if (!event) return { status: "abstained", text: "That campaign is not on the event calendar." };
  const name = String(event.name);
  const start = String(event.start_date).slice(0, 10);
  const ds = activeDataset();
  const code = event.country ? String(event.country) : null;
  const country = code ? (ds.countries.find((c) => c.code === code)?.name ?? code) : null;
  const where = code ? ` in ${ds.countries.find((c) => c.code === code)?.inSentence ?? country}` : "";

  const exp = await db.query(`SELECT count(*) FILTER (WHERE holdout) AS held, count(*) AS n FROM ${role}.campaign_exposures WHERE campaign_id = $id`, { id: eventId }, role);
  const held = Number(exp[0]?.held ?? 0);
  if (!held)
    return {
      status: "abstained",
      text: `${name} has no random holdout, so I won't claim an uplift. A before-and-after comparison can't tell the email from what customers would have done anyway. Next time, hold out a random group (the test design says how many).`,
    };

  const asOf = isoDate(AS_OF);
  const full = addDays(start, HOLDOUT_READ_DAYS - 1);
  const to = full < asOf ? full : asOf;
  if (to < start) return { status: "abstained", text: `${name} starts on ${day(start)}, after the data ends, so there is nothing to measure yet.` };
  const running = to < full;
  const { treated, holdout } = await arms(db, role, eventId, start, to, trace);
  if (treated.n < 2 || holdout.n < 2) return { status: "abstained", text: `${name} has fewer than two customers in a group, so it can't be read.` };
  const diff = treated.mean - holdout.mean;
  const se = Math.sqrt(treated.variance / treated.n + holdout.variance / holdout.n);
  const low = diff - 1.96 * se;
  const high = diff + 1.96 * se;

  // The naive reading: the same customers over as many days before the send.
  const before = await arms(db, role, eventId, addDays(start, -span(start, to)), addDays(start, -1), trace);

  const orderSql = `SELECT coalesce(sum(o.net_eur) FILTER (WHERE o.is_placed = 1), 0) AS eur, count(*) FILTER (WHERE o.is_placed = 1) AS orders
    FROM ${role}.order_facts o JOIN ${role}.campaign_exposures e ON e.profile_id = o.profile_id AND e.campaign_id = $id AND e.treated
    WHERE o.order_date >= $from AND o.order_date <= $to`;
  trace.push({ step: "SQL", detail: orderSql.replace(/\n\s*/g, " ") });
  const o = (await db.query(orderSql, { id: eventId, from: start, to }, role))[0] ?? {};
  const perOrder = Number(o.orders ?? 0) > 0 ? Number(o.eur ?? 0) / Number(o.orders) : 0;
  const margin = model.economics ? model.economics.grossMarginPct / 100 : null;
  const lever = campaignLever(model, eventId, code);
  const cost = lever?.cost ? treated.n * lever.cost.perContactEur + lever.cost.fixedEurPerMonth : null;
  const marginEur = (v: number) => v * treated.n * perOrder * (margin ?? 0);
  const euros = margin !== null ? { low: marginEur(low), point: marginEur(diff), high: marginEur(high) } : null;
  const roi = euros && cost ? { low: (euros.low - cost) / cost, point: (euros.point - cost) / cost, high: (euros.high - cost) / cost } : null;

  const highPays = euros && cost !== null ? euros.high > cost : true;
  const verdict: CampaignMeasure["verdict"] = low > 0 ? "worked" : high < 0 ? "hurt" : diff <= 0 || !highPays ? "no_effect" : "inconclusive";
  trace.push({ step: "Measure", detail: `${eventId}: treated ${treated.mean.toFixed(3)} (${treated.n}) vs holdout ${holdout.mean.toFixed(3)} (${holdout.n}), diff ${diff.toFixed(3)} [${low.toFixed(3)}, ${high.toFixed(3)}] → ${verdict}` });

  return {
    status: "answered",
    campaignId: eventId,
    name,
    country,
    from: start,
    to,
    running,
    review: full,
    metric: "repeat orders per customer",
    treated: treated.n,
    heldOut: holdout.n,
    treatedMean: treated.mean,
    holdoutMean: holdout.mean,
    diff,
    low,
    high,
    before: { treated: before.treated.mean, holdout: before.holdout.mean },
    perOrderEur: perOrder,
    euros,
    costEur: cost,
    roi,
    lever: lever?.id ?? null,
    grade: low > 0 ? "Tested" : "Associated",
    verdict,
    where,
  };
}

export async function runMeasure(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "value" | "unit" | "measure" | "keyFindings">> {
  const m = await measureCampaign(db, role, plan.cause!, trace, model);
  if (m.status !== "answered") return m;
  const window = `${day(m.from)} to ${day(m.to)}${m.running ? ", still running" : ""}`;
  const arms = `${n3(m.treatedMean)} repeat orders per customer for the ${m.treated.toLocaleString("nl-NL")} who got it against ${n3(m.holdoutMean)} for the ${m.heldOut.toLocaleString("nl-NL")} held out at random`;
  const range = `${n3(m.diff)} per customer (95% interval ${n3(m.low)} to ${n3(m.high)})`;
  const money =
    m.euros && m.costEur !== null && m.roi
      ? ` In margin that is ${eur(m.euros.point)} (${eur(m.euros.low)} to ${eur(m.euros.high)}) against a cost of ${eur(m.costEur)}: a return on margin of ${pct(m.roi.point)} (${pct(m.roi.low)} to ${pct(m.roi.high)}).`
      : m.euros
        ? ` In margin that is ${eur(m.euros.point)} (${eur(m.euros.low)} to ${eur(m.euros.high)}); the lever has no cost in the model, so there is no return.`
        : " The model has no gross margin, so there is no euro value.";
  const naive = m.before.treated > 0 && m.treatedMean > m.before.treated * 1.1 ? ` Before and after, the customers who got it went from ${n3(m.before.treated)} to ${n3(m.treatedMean)}, but the holdout went from ${n3(m.before.holdout)} to ${n3(m.holdoutMean)}: that rise was not the email.` : "";
  const head: Record<CampaignMeasure["verdict"], string> = {
    worked: `${m.name} worked: ${range} extra against the random holdout (Tested).`,
    no_effect: `${m.name} had no effect: ${range} against the random holdout, and the interval includes zero.`,
    inconclusive: `${m.name} is inconclusive: ${range} against the random holdout. The interval includes zero, but also an effect that would pay, so the test was too small to tell.`,
    hurt: `${m.name} lowered repeat orders: ${range} against the random holdout.`,
  };
  const text = `${head[m.verdict]} Read${m.where} from ${window}: ${arms}.${m.verdict === "no_effect" ? naive : ""}${money}`;
  return {
    status: "answered",
    label: m.name,
    value: Math.round(m.diff * 1000) / 1000,
    unit: "count",
    measure: m,
    text,
    keyFindings: [{ what: "the uplift against the holdout and its interval", figures: [n3(m.diff), n3(m.low), n3(m.high)] }],
  };
}

/** A calendar campaign for the Campaigns tab: measured when it has a random holdout, otherwise why not. */
export interface CampaignRow {
  id: string;
  name: string;
  country: string | null;
  start: string;
  measured: CampaignMeasure | null;
  note: string | null;
}

export async function listCampaigns(db: AgentDb, role: Role, model: StrategyModel = DEFAULT_STRATEGY): Promise<CampaignRow[]> {
  const cal = compileCalendar(role);
  const ds = activeDataset();
  const asOf = isoDate(AS_OF);
  const rows: CampaignRow[] = [];
  for (const e of await db.query(cal.sql, cal.params, role)) {
    if (String(e.kind) !== "campaign") continue;
    const id = String(e.event_id);
    const start = String(e.start_date).slice(0, 10);
    if (start > asOf) continue;
    const code = e.country ? String(e.country) : null;
    const base = { id, name: String(e.name), country: code ? (ds.countries.find((c) => c.code === code)?.name ?? code) : null, start };
    const m = await measureCampaign(db, role, id, [], model);
    rows.push(m.status === "answered" ? { ...base, measured: m, note: null } : { ...base, measured: null, note: m.text });
  }
  return rows.sort((a, b) => Number(Boolean(b.measured)) - Number(Boolean(a.measured)) || b.start.localeCompare(a.start));
}
