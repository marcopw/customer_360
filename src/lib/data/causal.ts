/**
 * Planted causal stories for phase 1 (issue #20, slice 1). Applied after the baseline
 * generator so identity matching stays on the original seed path. A dedicated RNG keeps
 * the stories deterministic. Dates and effect sizes are listed as choices for Marco.
 */
import { CAMPAIGNS, CATEGORIES } from "./reference";
import { Rng } from "./random";
import type { EmailEvent, GroundTruth, ShopOrder, SourceTables } from "./types";

export const NL_CAMPAIGN_ID = "CMP-NL-SPRING-26";
export const NL_CAMPAIGN_SEND = "2026-03-30";
export const NL_LIFT_FROM = "2026-04-01";
export const NL_LIFT_TO = "2026-05-31";
export const HOLDOUT_SHARE = 0.2;

export const BE_WINBACK_FROM = "2026-03-01";
export const BE_WINBACK_TO = "2026-08-31";
export const BE_PAUSE_FROM = "2026-09-01";
export const REACTIVATION_GAP_DAYS = 180;

export const DE_PRICE_FROM = "2026-07-01";
export const DE_PRICE_FACTOR = 1.15;
export const DE_DROP_SHARE = 0.18;

export const OUTAGE_FROM = "2026-06-08";
export const OUTAGE_TO = "2026-06-14";

export const NOISE_FROM = "2026-01-01";
export const NOISE_TO = "2026-01-31";

export interface CausalStory {
  id: string;
  cause: string | null;
  country: "NL" | "BE" | "DE" | null;
  metric: string;
  from: string;
  to: string;
  expected: string;
}

export interface HoldoutRow {
  personId: string;
  campaignId: string;
  holdout: boolean;
}

export interface CausalTruth {
  stories: CausalStory[];
  holdout: HoldoutRow[];
  withheldOrders: ShopOrder[];
}

const ts = (d: Date) => d.toISOString().slice(0, 19) + "Z";
const day = (iso: string) => iso.slice(0, 10);
const inRange = (iso: string, from: string, to: string) => {
  const d = day(iso);
  return d >= from && d <= to;
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export const CAUSAL_STORIES: CausalStory[] = [
  {
    id: "nl-spring-campaign",
    cause: "NL spring email campaign",
    country: "NL",
    metric: "repeat_orders",
    from: NL_LIFT_FROM,
    to: NL_LIFT_TO,
    expected: "Treated NL customers place more repeat orders in April and May than the random holdout.",
  },
  {
    id: "be-winback-pause",
    cause: "BE win-back programme paused",
    country: "BE",
    metric: "reactivated_customers",
    from: BE_PAUSE_FROM,
    to: "2026-11-30",
    expected: "Belgian reactivation falls after the win-back programme is paused on 1 September 2026.",
  },
  {
    id: "de-price-rise",
    cause: "DE price rise",
    country: "DE",
    metric: "aov_and_frequency",
    from: DE_PRICE_FROM,
    to: "2026-11-30",
    expected: "German average order value rises and order frequency falls from 1 July 2026.",
  },
  {
    id: "shop-feed-outage",
    cause: "Shop feed outage",
    country: null,
    metric: "orders",
    from: OUTAGE_FROM,
    to: OUTAGE_TO,
    expected: "Order volume drops in the outage week because rows never arrived, not because demand fell.",
  },
  {
    id: "noise-control",
    cause: null,
    country: null,
    metric: "orders",
    from: NOISE_FROM,
    to: NOISE_TO,
    expected: "January 2026 is ordinary variation. No cause should be named.",
  },
];

function shopIndex(truth: GroundTruth) {
  const personOfShop = new Map<string, string>();
  const shopsOf = new Map<string, string[]>();
  const espOf = new Map<string, string>();
  for (const [key, personId] of Object.entries(truth.recordToPerson)) {
    if (key.startsWith("shop:")) {
      const shopId = key.slice(5);
      personOfShop.set(shopId, personId);
      shopsOf.set(personId, [...(shopsOf.get(personId) ?? []), shopId]);
    }
    if (key.startsWith("esp:") && !espOf.has(personId)) espOf.set(personId, key.slice(4));
  }
  return { personOfShop, shopsOf, espOf };
}

function nextOrderSeq(orders: ShopOrder[]): number {
  return orders.reduce((m, o) => Math.max(m, Number(o.order_id.replace(/\D/g, "")) || 0), 500000);
}

function makeOrder(seq: number, shopId: string, date: string, rng: Rng): ShopOrder {
  const cat = rng.pick(CATEGORIES);
  const items = rng.weighted<number>([[1, 6], [2, 3], [3, 1]]);
  const total = Math.round(cat.avgPrice * items * Math.exp(rng.normal(0, 0.35)) * 100) / 100;
  return {
    order_id: `ORD-${seq}`,
    shop_customer_id: shopId,
    order_date: ts(new Date(`${date}T${String(rng.int(8, 20)).padStart(2, "0")}:00:00Z`)),
    channel: "web",
    store_id: null,
    category: cat.id,
    items,
    total_eur: total,
    discount_eur: 0,
    status: "fulfilled",
  };
}

/** Mutates shop orders and email events, and returns the causal answer key. */
export function plantCausalStories(tables: SourceTables, truth: GroundTruth, seed: number): CausalTruth {
  const rng = new Rng(seed ^ 0x51f15e);
  const { personOfShop, shopsOf, espOf } = shopIndex(truth);
  const countryOf = new Map(truth.persons.map((p) => [p.id, p.country]));
  let seq = nextOrderSeq(tables.shop_orders);
  const ordersByPerson = () => {
    const m = new Map<string, ShopOrder[]>();
    for (const o of tables.shop_orders) {
      const pid = personOfShop.get(o.shop_customer_id);
      if (!pid) continue;
      m.set(pid, [...(m.get(pid) ?? []), o]);
    }
    return m;
  };

  // NL spring campaign: random holdout, treated customers get extra April and May orders.
  const prior = ordersByPerson();
  const eligibleNl = truth.persons.filter((p) => p.country === "NL" && (shopsOf.get(p.id)?.length ?? 0) > 0 && (prior.get(p.id) ?? []).some((o) => day(o.order_date) < NL_LIFT_FROM));
  const shuffled = rng.shuffle(eligibleNl);
  const holdoutCount = Math.max(1, Math.round(shuffled.length * HOLDOUT_SHARE));
  const holdout: HoldoutRow[] = shuffled.map((p, i) => ({ personId: p.id, campaignId: NL_CAMPAIGN_ID, holdout: i < holdoutCount }));
  const holdoutIds = new Set(holdout.filter((h) => h.holdout).map((h) => h.personId));
  for (const p of shuffled) {
    const shopId = shopsOf.get(p.id)![0];
    const espId = espOf.get(p.id);
    if (espId) tables.email_events.push({ subscriber_id: espId, campaign_id: NL_CAMPAIGN_ID, type: "sent", ts: `${NL_CAMPAIGN_SEND}T09:00:00Z` } satisfies EmailEvent);
    if (holdoutIds.has(p.id)) continue;
    tables.shop_orders.push(makeOrder(++seq, shopId, `2026-04-${String(rng.int(2, 28)).padStart(2, "0")}`, rng));
    tables.shop_orders.push(makeOrder(++seq, shopId, `2026-05-${String(rng.int(2, 28)).padStart(2, "0")}`, rng));
  }

  // BE win-back: extra reactivation orders while the programme runs; none after the September pause.
  const beforeWinback = ordersByPerson();
  for (const p of truth.persons) {
    if (p.country !== "BE") continue;
    const shops = shopsOf.get(p.id);
    if (!shops?.length) continue;
    const last = (beforeWinback.get(p.id) ?? []).map((o) => day(o.order_date)).filter((d) => d < BE_WINBACK_FROM).sort().at(-1);
    if (last && daysBetween(last, BE_WINBACK_FROM) < REACTIVATION_GAP_DAYS) continue;
    const month = rng.int(3, 8);
    const date = `2026-${String(month).padStart(2, "0")}-${String(rng.int(2, 27)).padStart(2, "0")}`;
    tables.shop_orders.push(makeOrder(++seq, shops[0], date, rng));
  }

  // DE price rise: higher totals, fewer orders from July.
  const kept: ShopOrder[] = [];
  for (const o of tables.shop_orders) {
    const pid = personOfShop.get(o.shop_customer_id);
    const de = pid && countryOf.get(pid) === "DE" && day(o.order_date) >= DE_PRICE_FROM;
    if (de && o.total_eur > 0 && rng.chance(DE_DROP_SHARE)) continue;
    if (de && o.total_eur > 0) {
      o.total_eur = Math.round(o.total_eur * DE_PRICE_FACTOR * 100) / 100;
      o.discount_eur = Math.round(o.discount_eur * DE_PRICE_FACTOR * 100) / 100;
    }
    kept.push(o);
  }
  tables.shop_orders = kept;

  // Shop feed outage: a week of orders never arrives. Truth keeps the withheld rows.
  const withheldOrders = tables.shop_orders.filter((o) => inRange(o.order_date, OUTAGE_FROM, OUTAGE_TO));
  tables.shop_orders = tables.shop_orders.filter((o) => !inRange(o.order_date, OUTAGE_FROM, OUTAGE_TO));
  tables.shop_orders.sort((a, b) => a.order_date.localeCompare(b.order_date));
  tables.email_events.sort((a, b) => a.ts.localeCompare(b.ts));

  return { stories: CAUSAL_STORIES, holdout, withheldOrders };
}

export function eventCalendarRows() {
  const planted = [
    { event_id: NL_CAMPAIGN_ID, name: "NL spring email campaign", kind: "campaign", country: "NL", start_date: NL_CAMPAIGN_SEND, end_date: NL_LIFT_TO, detail: "Random holdout recorded per customer. Repeat orders lift in April and May." },
    { event_id: "EVT-BE-WINBACK", name: "BE win-back programme", kind: "campaign", country: "BE", start_date: BE_WINBACK_FROM, end_date: BE_WINBACK_TO, detail: "Win-back programme for inactive Belgian customers." },
    { event_id: "EVT-BE-WINBACK-PAUSE", name: "BE win-back programme paused", kind: "programme_pause", country: "BE", start_date: BE_PAUSE_FROM, end_date: "2026-11-30", detail: "Belgian win-back paused from September; reactivation falls." },
    { event_id: "EVT-DE-PRICE", name: "DE price rise", kind: "price_change", country: "DE", start_date: DE_PRICE_FROM, end_date: "2026-11-30", detail: "German prices rise: average order value up, order frequency down." },
    { event_id: "EVT-FEED-OUTAGE", name: "Shop feed outage", kind: "feed_outage", country: null, start_date: OUTAGE_FROM, end_date: OUTAGE_TO, detail: "Shop order feed missed a week of rows. Looks like a sales drop; it is a data-quality issue." },
  ];
  const existing = CAMPAIGNS.map((c) => ({
    event_id: c.id,
    name: c.name,
    kind: "campaign",
    country: null as string | null,
    start_date: c.date,
    end_date: c.date,
    detail: "Existing email campaign send. No planted order effect.",
  }));
  return [...planted, ...existing];
}
