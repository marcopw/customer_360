/**
 * The "did it work" answer key (issue #56, slice 4.1). For each planted campaign with a random
 * holdout it holds what the email truly did: the extra repeat orders per treated customer, the extra
 * margin, the cost and the ROI on margin (Marco, 2026-12-30: margin only). Phase 4's measure
 * operator is scored against it: the Dutch spring email's measured range must contain its planted
 * uplift, and the German autumn email, planted at zero, must be reported as no effect even though
 * its treated customers order more after the send than before.
 */
import type { CampaignExposure } from "../profile/weekly-facts";
import type { OrderFact } from "../profile/order-facts";
import { DE_CAMPAIGN_ID, DE_CAMPAIGN_READ_TO, DE_CAMPAIGN_SEND, NL_CAMPAIGN_ID, NL_CAMPAIGN_SEND, NL_LIFT_TO, type CausalTruth } from "../data/causal";
import type { StrategyModel } from "./types";

export interface CampaignTruth {
  campaignId: string;
  leverId: string;
  country: "NL" | "DE";
  /** The window the effect is read in: from the send to the last day of the planted lift. */
  from: string;
  to: string;
  treated: number;
  heldOut: number;
  /** Extra repeat orders per treated customer that exist only because of the email. */
  upliftPerTreated: number;
  marginEur: number;
  /** One send to every treated customer plus one month of the lever's fixed cost. */
  costEur: number;
  /** (margin - cost) / cost. */
  roi: number;
}

const READ: Record<string, { from: string; to: string }> = {
  [NL_CAMPAIGN_ID]: { from: NL_CAMPAIGN_SEND, to: NL_LIFT_TO },
  [DE_CAMPAIGN_ID]: { from: DE_CAMPAIGN_SEND, to: DE_CAMPAIGN_READ_TO },
};

export function learnAnswerKey(causal: CausalTruth, model: StrategyModel): CampaignTruth[] {
  const lever = model.levers.find((l) => l.id === "spring_email");
  const margin = (model.economics?.grossMarginPct ?? 0) / 100;
  return causal.campaigns.map((c) => {
    const costEur = lever?.cost ? c.treated * lever.cost.perContactEur + lever.cost.fixedEurPerMonth : Number.NaN;
    const marginEur = c.extraRevenueEur * margin;
    return {
      campaignId: c.id,
      leverId: "spring_email",
      country: c.country,
      ...READ[c.id],
      treated: c.treated,
      heldOut: c.heldOut,
      upliftPerTreated: c.treated ? c.extraOrders / c.treated : 0,
      marginEur,
      costEur,
      roi: (marginEur - costEur) / costEur,
    };
  });
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

/**
 * How a campaign looks in the data, the naive way and the right way: placed orders per treated
 * customer in the read window against the same number of days before it, and treated against
 * holdout in the window with a 95% interval.
 */
export function campaignReadings(campaignId: string, from: string, to: string, orders: OrderFact[], exposures: CampaignExposure[]) {
  const arm = new Map(exposures.filter((e) => e.campaignId === campaignId).map((e) => [e.profileId, e.holdout]));
  const before = { from: addDays(from, -days(from, to)), to: addDays(from, -1) };
  const per = (fromD: string, toD: string, holdout: boolean) => {
    const counts = new Map<string, number>();
    for (const [p, h] of arm) if (h === holdout) counts.set(p, 0);
    for (const o of orders) if (o.isPlaced && o.orderDate >= fromD && o.orderDate <= toD && counts.has(o.profileId)) counts.set(o.profileId, counts.get(o.profileId)! + 1);
    const xs = [...counts.values()];
    const mean = xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
    const variance = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, xs.length - 1);
    return { n: xs.length, mean, variance };
  };
  const t = per(from, to, false);
  const h = per(from, to, true);
  const tBefore = per(before.from, before.to, false);
  const diff = t.mean - h.mean;
  const se = Math.sqrt(t.variance / Math.max(1, t.n) + h.variance / Math.max(1, h.n));
  return { treatedAfter: t.mean, treatedBefore: tBefore.mean, holdoutAfter: h.mean, diff, low: diff - 1.96 * se, high: diff + 1.96 * se, treated: t.n, heldOut: h.n };
}
