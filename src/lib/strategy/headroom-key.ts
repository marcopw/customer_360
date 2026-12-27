/**
 * Headroom answer key (issue #30, slice 2.1). The planted German repeat gap (DE_REPEAT_GAP of
 * German repeat orders never placed) is the truth a headroom answer is scored against: which
 * driver must rank first for Germany against the Netherlands, and how much revenue the gap
 * took in the scoring window.
 */
import { DE_REPEAT_GAP, HEADROOM_FROM, HEADROOM_TO, type CausalTruth } from "../data/causal";

export interface HeadroomKey {
  id: string;
  question: string;
  country: string;
  benchmarkCountry: string;
  /** The driver a correct answer ranks first. */
  topNode: string;
  from: string;
  to: string;
  gapShare: number;
  /** Fulfilled revenue of the withheld German repeat orders in the window: what the gap cost. */
  withheldRevenue: number;
  withheldOrders: number;
}

export function headroomAnswerKey(causal: CausalTruth): HeadroomKey {
  const rows = causal.withheldRepeats.filter((o) => o.order_date.slice(0, 10) >= HEADROOM_FROM && o.order_date.slice(0, 10) <= HEADROOM_TO);
  const revenue = rows.filter((o) => o.status === "fulfilled").reduce((s, o) => s + o.total_eur - o.discount_eur, 0);
  return {
    id: "de-repeat-gap",
    question: "Compare Germany and the Netherlands in terms of growth opportunities in january to june",
    country: "Germany",
    benchmarkCountry: "Netherlands",
    topNode: "orders_per_customer",
    from: HEADROOM_FROM,
    to: HEADROOM_TO,
    gapShare: DE_REPEAT_GAP,
    withheldRevenue: Math.round(revenue * 100) / 100,
    withheldOrders: rows.length,
  };
}
