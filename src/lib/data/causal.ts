/**
 * Planted causal stories for phase 1 (issue #20, slice 1). Applied after the baseline
 * generator so identity matching stays on the original seed path. A dedicated RNG keeps
 * the stories deterministic.
 */
import type { OrderDraft } from "./behaviour";
import { CAMPAIGNS } from "./reference";
import { AS_OF, isoDate, Rng } from "./random";
import type { EmailEvent, GroundTruth, ShopOrder, SourceTables } from "./types";

export const NL_CAMPAIGN_ID = "CMP-NL-SPRING-26";
export const NL_CAMPAIGN_SEND = "2026-03-30";
export const NL_LIFT_FROM = "2026-04-01";
export const NL_LIFT_TO = "2026-05-31";
export const HOLDOUT_SHARE = 0.2;
export const NL_RESPONSE_P = 0.15;

export const BE_WINBACK_FROM = "2026-03-01";
export const BE_WINBACK_TO = "2026-08-31";
export const BE_PAUSE_FROM = "2026-09-01";
export const BE_RESPONSE_P = 0.35;

/**
 * Phase 4 answer key (issue #56, slice 4.1): a second run of the seasonal email, in Germany, with a
 * random holdout and a true uplift of zero. It was sent to customers who would have bought anyway:
 * the audience leans towards people who order in the weeks after the send, so the treated group's
 * orders rise against the weeks before, but the holdout rises just as much.
 */
export const DE_CAMPAIGN_ID = "CMP-DE-AUTUMN-26";
export const DE_CAMPAIGN_SEND = "2026-09-28";
export const DE_CAMPAIGN_READ_TO = "2026-11-27";
/** Share of German subscribers without an order in the read window who were also sent the email. */
export const DE_CAMPAIGN_OTHERS_SHARE = 0.5;
/** A bigger holdout than the Dutch one: Germany has few subscribers, and the test must be able to show "no effect". */
export const DE_HOLDOUT_SHARE = 0.4;
export const REACTIVATION_GAP_DAYS = 180;

export const DE_PRICE_FROM = "2026-07-01";
export const DE_PRICE_FACTOR = 1.15;
export const DE_DROP_SHARE = 0.18;

/** Headroom story (issue #30, slice 2.1): German customers come back less often than Dutch ones. */
export const DE_REPEAT_GAP = 0.3;
export const HEADROOM_FROM = "2026-01-01";
export const HEADROOM_TO = "2026-06-30";

/**
 * The decoy of the "what next" answer key (issue #41, slice 3.1): a Belgian loyalty points promotion
 * that ran inside the win-back programme, in four weeks when Belgian repeat orders happened to be high.
 * Nothing is planted for it, so its true effect is zero.
 */
export const BE_POINTS_ID = "EVT-BE-POINTS";
export const BE_POINTS_FROM = "2026-07-06";
export const BE_POINTS_TO = "2026-08-02";

export const OUTAGE_FROM = "2026-06-08";
export const OUTAGE_TO = "2026-06-10";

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
  effectSize: number;
  effectUnit: string;
  /** Share of orders removed by the planted cause. Used by the German price rise; null otherwise. */
  dropShare: number | null;
}

export interface HoldoutRow {
  personId: string;
  campaignId: string;
  holdout: boolean;
}

/** What a planted campaign truly did, for the phase 4 answer key. */
export interface PlantedCampaign {
  id: string;
  country: "NL" | "DE";
  treated: number;
  heldOut: number;
  /** Orders that exist only because of the email. */
  extraOrders: number;
  extraRevenueEur: number;
  /** People with an extra order: they opened the email. */
  responders: string[];
}

export interface CausalTruth {
  stories: CausalStory[];
  holdout: HoldoutRow[];
  campaigns: PlantedCampaign[];
  withheldOrders: ShopOrder[];
  /** Headroom answer key: German repeat orders that were never placed (DE_REPEAT_GAP of them, over the whole history). */
  withheldRepeats: ShopOrder[];
}

export interface SourceDailyVolume {
  sourceTable: string;
  loadDate: string;
  rows: number;
}

const day = (iso: string) => iso.slice(0, 10);
const inRange = (iso: string, from: string, to: string) => {
  const d = day(iso);
  return d >= from && d <= to;
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

const story = (partial: Omit<CausalStory, "effectSize" | "effectUnit" | "dropShare"> & { dropShare?: number | null }, effectSize: number, effectUnit: string): CausalStory => ({
  dropShare: null,
  ...partial,
  effectSize,
  effectUnit,
});

function shopIndex(truth: GroundTruth) {
  const personOfShop = new Map<string, string>();
  const shopsOf = new Map<string, string[]>();
  for (const [key, personId] of Object.entries(truth.recordToPerson)) {
    if (!key.startsWith("shop:")) continue;
    const shopId = key.slice(5);
    personOfShop.set(shopId, personId);
    shopsOf.set(personId, [...(shopsOf.get(personId) ?? []), shopId]);
  }
  return { personOfShop, shopsOf };
}

function subscribedEsp(tables: SourceTables, truth: GroundTruth) {
  const map = new Map<string, string>();
  for (const s of tables.esp_subscribers) {
    if (s.consent_status !== "subscribed") continue;
    const personId = truth.recordToPerson[`esp:${s.subscriber_id}`];
    if (personId && !map.has(personId)) map.set(personId, s.subscriber_id);
  }
  return map;
}

function nextOrderSeq(orders: ShopOrder[]): number {
  return orders.reduce((m, o) => Math.max(m, Number(o.order_id.replace(/\D/g, "")) || 0), 500000);
}

/**
 * A day without a single order is how the monitor recognises a feed gap, so only the planted outage may
 * have one. In a quiet month chance leaves a day empty: it gets an order from a busier day in that month.
 */
function fillQuietDays(orders: ShopOrder[], movable: (o: ShopOrder) => boolean) {
  const byDay = new Map<string, ShopOrder[]>();
  for (const o of orders) byDay.set(day(o.order_date), [...(byDay.get(day(o.order_date)) ?? []), o]);
  for (let t = Date.parse("2025-01-01T00:00:00Z"); t <= Date.parse(`${isoDate(AS_OF)}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (byDay.get(d)?.length) continue;
    const donors = [...byDay].filter(([k, os]) => k.startsWith(d.slice(0, 7)) && os.length >= 3 && os.some(movable));
    const from = donors.sort((a, b) => Math.abs(daysBetween(a[0], d)) - Math.abs(daysBetween(b[0], d)) || a[0].localeCompare(b[0]))[0];
    if (!from) continue;
    const o = from[1].find(movable)!;
    byDay.set(from[0], from[1].filter((x) => x !== o));
    o.order_date = d + o.order_date.slice(10);
    byDay.set(d, [o]);
  }
}

/** Mutates shop orders and email events, and returns the causal answer key. */
export function plantCausalStories(tables: SourceTables, truth: GroundTruth, seed: number, draft: (personId: string, day: Date) => OrderDraft): CausalTruth {
  const rng = new Rng(seed ^ 0x51f15e);
  const { personOfShop, shopsOf } = shopIndex(truth);
  const espOf = subscribedEsp(tables, truth);
  const countryOf = new Map(truth.persons.map((p) => [p.id, p.country]));
  let seq = nextOrderSeq(tables.shop_orders);
  /** An order that exists only because of a planted cause: what this person would buy on that day, kept and at full price. */
  const makeOrder = (personId: string, shopId: string, date: string): ShopOrder => ({
    order_id: `ORD-${++seq}`,
    shop_customer_id: shopId,
    ...draft(personId, new Date(`${date}T12:00:00Z`)),
    discount_eur: 0,
    status: "fulfilled",
  });
  const ordersByPerson = () => {
    const m = new Map<string, ShopOrder[]>();
    for (const o of tables.shop_orders) {
      const pid = personOfShop.get(o.shop_customer_id);
      if (!pid) continue;
      m.set(pid, [...(m.get(pid) ?? []), o]);
    }
    return m;
  };

  // NL spring campaign: subscribed customers only; holdout gets no email and no extra orders.
  const prior = ordersByPerson();
  const eligibleNl = truth.persons.filter(
    (p) => p.country === "NL" && (shopsOf.get(p.id)?.length ?? 0) > 0 && espOf.has(p.id) && (prior.get(p.id) ?? []).some((o) => day(o.order_date) < NL_LIFT_FROM),
  );
  const shuffled = rng.shuffle(eligibleNl);
  const holdoutCount = Math.max(1, Math.round(shuffled.length * HOLDOUT_SHARE));
  const holdout: HoldoutRow[] = shuffled.map((p, i) => ({ personId: p.id, campaignId: NL_CAMPAIGN_ID, holdout: i < holdoutCount }));
  const holdoutIds = new Set(holdout.filter((h) => h.holdout).map((h) => h.personId));
  let extraNl = 0;
  let extraNlEur = 0;
  let treatedNl = 0;
  const respondersNl: string[] = [];
  for (const p of shuffled) {
    if (holdoutIds.has(p.id)) continue;
    treatedNl += 1;
    tables.email_events.push({ subscriber_id: espOf.get(p.id)!, campaign_id: NL_CAMPAIGN_ID, type: "sent", ts: `${NL_CAMPAIGN_SEND}T09:00:00Z` } satisfies EmailEvent);
    if (!rng.chance(NL_RESPONSE_P)) continue;
    const month = rng.chance(0.5) ? "04" : "05";
    const extra = makeOrder(p.id, shopsOf.get(p.id)![0], `2026-${month}-${String(rng.int(2, 28)).padStart(2, "0")}`);
    tables.shop_orders.push(extra);
    extraNl += 1;
    respondersNl.push(p.id);
    extraNlEur += extra.total_eur;
  }

  // BE win-back: probabilistic reactivation for customers with a prior order; none after the pause.
  const beforeWinback = ordersByPerson();
  let beEligible = 0;
  let beReactivated = 0;
  for (const p of truth.persons) {
    if (p.country !== "BE") continue;
    const shops = shopsOf.get(p.id);
    if (!shops?.length) continue;
    const last = (beforeWinback.get(p.id) ?? []).map((o) => day(o.order_date)).filter((d) => d < BE_WINBACK_FROM).sort().at(-1);
    if (!last || daysBetween(last, BE_WINBACK_FROM) < REACTIVATION_GAP_DAYS) continue;
    beEligible += 1;
    if (!rng.chance(BE_RESPONSE_P)) continue;
    const month = rng.int(3, 8);
    const date = `2026-${String(month).padStart(2, "0")}-${String(rng.int(2, 27)).padStart(2, "0")}`;
    tables.shop_orders.push(makeOrder(p.id, shops[0], date));
    beReactivated += 1;
  }

  // Headroom story: a fixed share of German repeat orders (not the customer's first) is never placed, over the
  // whole history. A separate random stream keeps the other stories' draws unchanged.
  const gapRng = new Rng(seed ^ 0x4ead);
  const firstOf = new Map<string, string>();
  for (const o of [...tables.shop_orders].sort((a, b) => a.order_date.localeCompare(b.order_date) || a.order_id.localeCompare(b.order_id))) {
    const pid = personOfShop.get(o.shop_customer_id);
    if (pid && !firstOf.has(pid)) firstOf.set(pid, o.order_id);
  }
  const withheldRepeats: ShopOrder[] = [];
  tables.shop_orders = tables.shop_orders.filter((o) => {
    const pid = personOfShop.get(o.shop_customer_id);
    if (!pid || countryOf.get(pid) !== "DE" || firstOf.get(pid) === o.order_id || !gapRng.chance(DE_REPEAT_GAP)) return true;
    withheldRepeats.push(o);
    return false;
  });

  // DE price rise: higher totals, fewer orders from July.
  const kept: ShopOrder[] = [];
  for (const o of tables.shop_orders) {
    const pid = personOfShop.get(o.shop_customer_id);
    const de = pid && countryOf.get(pid) === "DE" && day(o.order_date) >= DE_PRICE_FROM;
    if (de && o.total_eur > 0 && rng.chance(DE_DROP_SHARE)) continue;
    if (de && o.total_eur > 0) {
      o.total_eur = Math.round(o.total_eur * DE_PRICE_FACTOR * 20) / 20;
      o.discount_eur = Math.round(o.discount_eur * DE_PRICE_FACTOR * 100) / 100;
    }
    kept.push(o);
  }
  tables.shop_orders = kept;

  // DE autumn email: zero true effect. Its own random stream keeps the other stories' draws unchanged.
  const deRng = new Rng(seed ^ 0xde5e);
  const byPerson = ordersByPerson();
  const ordersIn = (pid: string, from: string, to: string) => (byPerson.get(pid) ?? []).some((o) => o.total_eur > 0 && inRange(o.order_date, from, to));
  const audienceDe = truth.persons.filter((p) => {
    if (p.country !== "DE" || !espOf.has(p.id) || !(shopsOf.get(p.id)?.length ?? 0)) return false;
    if (!(byPerson.get(p.id) ?? []).some((o) => day(o.order_date) < DE_CAMPAIGN_SEND)) return false;
    return ordersIn(p.id, DE_CAMPAIGN_SEND, DE_CAMPAIGN_READ_TO) || deRng.chance(DE_CAMPAIGN_OTHERS_SHARE);
  });
  const shuffledDe = deRng.shuffle(audienceDe);
  const heldDe = Math.max(1, Math.round(shuffledDe.length * DE_HOLDOUT_SHARE));
  shuffledDe.forEach((p, i) => {
    holdout.push({ personId: p.id, campaignId: DE_CAMPAIGN_ID, holdout: i < heldDe });
    if (i >= heldDe) tables.email_events.push({ subscriber_id: espOf.get(p.id)!, campaign_id: DE_CAMPAIGN_ID, type: "sent", ts: `${DE_CAMPAIGN_SEND}T09:00:00Z` } satisfies EmailEvent);
  });

  fillQuietDays(tables.shop_orders, (o) => countryOf.get(personOfShop.get(o.shop_customer_id) ?? "") !== "DE");

  // Partial shop feed outage: three days of orders never arrive. Truth keeps the withheld rows.
  const withheldOrders = tables.shop_orders.filter((o) => inRange(o.order_date, OUTAGE_FROM, OUTAGE_TO));
  tables.shop_orders = tables.shop_orders.filter((o) => !inRange(o.order_date, OUTAGE_FROM, OUTAGE_TO));
  tables.shop_orders.sort((a, b) => a.order_date.localeCompare(b.order_date));
  tables.email_events.sort((a, b) => a.ts.localeCompare(b.ts));

  const stories: CausalStory[] = [
    story(
      { id: "nl-spring-campaign", cause: "NL spring email campaign", country: "NL", metric: "repeat_orders", from: NL_LIFT_FROM, to: NL_LIFT_TO, expected: "Treated NL customers place more repeat orders in April and May than the random holdout." },
      treatedNl ? extraNl / treatedNl : 0,
      "extra_orders_per_treated_customer",
    ),
    story(
      { id: "be-winback-pause", cause: "BE win-back programme paused", country: "BE", metric: "reactivated_customers", from: BE_PAUSE_FROM, to: "2026-11-30", expected: "Belgian reactivation falls after the win-back programme is paused on 1 September 2026." },
      beEligible ? beReactivated / beEligible : 0,
      "reactivation_share_while_programme_ran",
    ),
    story(
      { id: "de-price-rise", cause: "DE price rise", country: "DE", metric: "aov_and_frequency", from: DE_PRICE_FROM, to: "2026-11-30", expected: "German average order value rises and order frequency falls from 1 July 2026.", dropShare: DE_DROP_SHARE },
      DE_PRICE_FACTOR,
      "price_factor",
    ),
    story(
      { id: "de-repeat-gap", cause: null, country: "DE", metric: "orders_per_customer", from: HEADROOM_FROM, to: HEADROOM_TO, expected: "German customers order again less often than Dutch ones: the biggest growth opportunity in Germany against the Netherlands is orders per customer." },
      DE_REPEAT_GAP,
      "share_of_repeat_orders_never_placed",
    ),
    story(
      { id: "shop-feed-outage", cause: "Shop feed outage", country: null, metric: "orders", from: OUTAGE_FROM, to: OUTAGE_TO, expected: "Order volume drops on the outage days because rows never arrived, not because demand fell." },
      withheldOrders.length,
      "withheld_orders",
    ),
    story(
      { id: "de-autumn-email-null", cause: "DE autumn email campaign", country: "DE", metric: "repeat_orders", from: DE_CAMPAIGN_SEND, to: DE_CAMPAIGN_READ_TO, expected: "Treated German customers order more after the send than before it, but no more than the random holdout: the email had no effect." },
      0,
      "extra_orders_per_treated_customer",
    ),
    story(
      { id: "noise-control", cause: null, country: null, metric: "orders", from: NOISE_FROM, to: NOISE_TO, expected: "January 2026 is ordinary variation. No cause should be named." },
      0,
      "none",
    ),
  ];

  const campaigns: PlantedCampaign[] = [
    { id: NL_CAMPAIGN_ID, country: "NL", treated: treatedNl, heldOut: holdoutCount, extraOrders: extraNl, extraRevenueEur: Math.round(extraNlEur * 100) / 100, responders: respondersNl },
    { id: DE_CAMPAIGN_ID, country: "DE", treated: shuffledDe.length - heldDe, heldOut: heldDe, extraOrders: 0, extraRevenueEur: 0, responders: [] },
  ];
  return { stories, holdout, campaigns, withheldOrders, withheldRepeats };
}

export function eventCalendarRows() {
  const planted = [
    { event_id: NL_CAMPAIGN_ID, name: "NL spring email campaign", kind: "campaign", country: "NL", start_date: NL_CAMPAIGN_SEND, end_date: NL_CAMPAIGN_SEND, detail: "Email campaign sent to subscribed Dutch customers. A random holdout was recorded." },
    { event_id: "EVT-BE-WINBACK", name: "BE win-back programme", kind: "campaign", country: "BE", start_date: BE_WINBACK_FROM, end_date: BE_WINBACK_TO, detail: "Win-back programme for inactive Belgian customers." },
    { event_id: "EVT-BE-WINBACK-PAUSE", name: "BE win-back programme paused", kind: "programme_pause", country: "BE", start_date: BE_PAUSE_FROM, end_date: "2026-11-30", detail: "Belgian win-back programme paused." },
    { event_id: "EVT-DE-PRICE", name: "DE price change", kind: "price_change", country: "DE", start_date: DE_PRICE_FROM, end_date: DE_PRICE_FROM, detail: "Price change in Germany." },
    { event_id: DE_CAMPAIGN_ID, name: "DE autumn email campaign", kind: "campaign", country: "DE", start_date: DE_CAMPAIGN_SEND, end_date: DE_CAMPAIGN_SEND, detail: "Seasonal email sent to subscribed German customers. A random holdout was recorded." },
    { event_id: BE_POINTS_ID, name: "BE loyalty points promotion", kind: "promotion", country: "BE", start_date: BE_POINTS_FROM, end_date: BE_POINTS_TO, detail: "Double loyalty points for Belgian members who opened the mailing." },
  ];
  const existing = CAMPAIGNS.map((c) => ({
    event_id: c.id,
    name: c.name,
    kind: "campaign",
    country: null as string | null,
    start_date: c.date,
    end_date: c.date,
    detail: "Email campaign send.",
  }));
  return [...planted, ...existing];
}

/** Daily shop-order volume as delivered. Days with no rows are kept at 0 so a feed gap is visible. */
export function shopOrderDailyVolume(orders: ShopOrder[]): SourceDailyVolume[] {
  const counts = new Map<string, number>();
  for (const o of orders) {
    const d = day(o.order_date);
    if (d > isoDate(AS_OF)) continue;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  if (counts.size === 0) return [];
  const start = [...counts.keys()].sort()[0];
  const rows: SourceDailyVolume[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${isoDate(AS_OF)}T00:00:00Z`); t += 86_400_000) {
    const loadDate = new Date(t).toISOString().slice(0, 10);
    rows.push({ sourceTable: "shop_orders", loadDate, rows: counts.get(loadDate) ?? 0 });
  }
  return rows;
}
