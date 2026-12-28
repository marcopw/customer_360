/**
 * The "what next" answer key (issue #41, slice 3.1). For each planted decision scenario it computes
 * the true net value of every lever from the planted mechanisms (response rates, price factor and
 * drop share), not from what the data happens to show. The options memo (slice 3.2) is scored
 * against it: it must recommend the lever with the highest true net value, never the decoy, and
 * nothing at all when no lever a role may propose clears its cost.
 */
import { AS_OF, isoDate } from "../data/random";
import { BE_POINTS_FROM, BE_POINTS_ID, BE_POINTS_TO, BE_RESPONSE_P, BE_WINBACK_FROM, BE_WINBACK_TO, DE_DROP_SHARE, DE_PRICE_FACTOR, NL_RESPONSE_P, REACTIVATION_GAP_DAYS } from "../data/causal";
import { countryName } from "../dataset/config";
import type { Role } from "../ontology/types";
import type { OrderFact } from "../profile/order-facts";
import type { Lever, StrategyModel } from "./types";

export interface DecisionScenario {
  id: string;
  question: string;
  country: string;
  role: Role;
  /** The lever the memo must recommend, or null when none may be recommended. */
  expected: string | null;
  why: string;
}

/** Planning horizon of every scenario: the next three months, one contact a month, a 5% price change. */
export const DECISION_MONTHS = 3;
export const CONTACTS_PER_MONTH = 1;
export const PRICE_SIZE_PCT = 5;
const WINBACK_MONTHS = 6;

export const DECISION_SCENARIOS: DecisionScenario[] = [
  { id: "D1", question: "What should we do to grow net revenue in Belgium?", country: "Belgium", role: "marketer", expected: "spring_email", why: "The seasonal email is the only lever with a planted effect that pays for itself in Belgium. The points promotion looks best on its one past use, but that use overlapped the win-back programme and its true effect is zero." },
  { id: "D2", question: "What should we do to grow net revenue in the Netherlands?", country: "Netherlands", role: "marketer", expected: "spring_email", why: "The seasonal email was tested against a random holdout in the Netherlands." },
  { id: "D3", question: "What should we do to grow net revenue in Germany?", country: "Germany", role: "steward", expected: null, why: "A steward may only propose the price change, and a 5% rise does not cover its cost: the orders lost take most of the margin gained." },
];

/** The decoy's past use overlaps the win-back programme: that is why a naive read credits it. */
export const DECOY = { leverId: "points_promo", eventId: BE_POINTS_ID, from: BE_POINTS_FROM, to: BE_POINTS_TO, overlaps: { from: BE_WINBACK_FROM, to: BE_WINBACK_TO } };

export interface TrueValue {
  leverId: string;
  proposable: boolean;
  reach: number;
  contributionEur: number;
  costEur: number;
  netEur: number;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Euro cost of running a lever for the horizon. */
export function leverCostEur(lever: Lever, reach: number, months = DECISION_MONTHS, contactsPerMonth = CONTACTS_PER_MONTH): number {
  if (!lever.cost) return Number.NaN;
  const contacts = lever.sizing?.unit === "pct" ? 0 : reach * contactsPerMonth * months;
  return contacts * lever.cost.perContactEur + lever.cost.fixedEurPerMonth * months;
}

/**
 * Change in contribution (revenue less the cost of the goods sold) when revenue moves by a price
 * factor a and a volume factor v. Goods cost scales with volume only, so a price rise is margin.
 */
export function contributionChange(revenue: number, marginPct: number, a: number, v: number): number {
  const m = marginPct / 100;
  return revenue * ((1 + a) * (1 + v) - 1) - (1 - m) * revenue * v;
}

export function decisionAnswerKey(orders: OrderFact[], model: StrategyModel, scenarios = DECISION_SCENARIOS): { scenario: DecisionScenario; values: TrueValue[]; best: string | null }[] {
  const asOf = isoDate(AS_OF);
  const from = addDays(asOf, -89);
  const margin = model.economics?.grossMarginPct ?? Number.NaN;
  return scenarios.map((scenario) => {
    const inCountry = orders.filter((o) => o.country === scenario.country);
    const recent = inCountry.filter((o) => o.orderDate >= from && o.orderDate <= asOf && o.isFulfilled);
    const revenue = recent.reduce((s, o) => s + o.netEur, 0);
    const aov = recent.length ? revenue / recent.length : 0;
    const last = new Map<string, { date: string; consent: boolean }>();
    for (const o of inCountry) if (o.isPlaced && o.orderDate <= asOf && (last.get(o.profileId)?.date ?? "") < o.orderDate) last.set(o.profileId, { date: o.orderDate, consent: Boolean(o.emailConsent) });
    const consented = [...last.values()].filter((x) => x.consent);
    const lapsed = consented.filter((x) => x.date <= addDays(asOf, -REACTIVATION_GAP_DAYS)).length;
    const values = model.levers
      .filter((l) => l.scope.countries.some((c) => countryName(c) === scenario.country))
      .map((lever): TrueValue => {
        const proposable = lever.scope.roles.propose.includes(scenario.role);
        let reach = consented.length;
        let contributionEur = 0;
        if (lever.id === "spring_email") contributionEur = reach * NL_RESPONSE_P * CONTACTS_PER_MONTH * DECISION_MONTHS * aov * (margin / 100);
        else if (lever.id === "winback_email") {
          reach = lapsed;
          contributionEur = reach * (BE_RESPONSE_P / WINBACK_MONTHS) * DECISION_MONTHS * aov * (margin / 100);
        } else if (lever.id === "price_change") {
          reach = 0;
          const a = (DE_PRICE_FACTOR - 1) * (PRICE_SIZE_PCT / 15);
          const v = -DE_DROP_SHARE * (PRICE_SIZE_PCT / 15);
          contributionEur = contributionChange(revenue, margin, a, v) * (DECISION_MONTHS / 3);
        }
        // points_promo, and any lever the answer key does not know: no planted effect.
        const costEur = leverCostEur(lever, reach);
        return { leverId: lever.id, proposable, reach, contributionEur, costEur, netEur: contributionEur - costEur };
      });
    const winners = values.filter((v) => v.proposable && v.netEur > 0).sort((a, b) => b.netEur - a.netEur);
    return { scenario, values, best: winners[0]?.leverId ?? null };
  });
}
