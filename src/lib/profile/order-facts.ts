/**
 * Order facts (R-TIME-3): one row per order that passed the contract checks and belongs to a
 * golden profile, with the buyer's non-personal attributes for filters and groupings. This is
 * the order grain the agent answers period, channel, store and category questions from. It
 * carries no name, email, phone, postcode or age, so the same columns serve every role.
 */
import { STORES } from "../data/reference";
import type { ShopOrder } from "../data/types";
import type { Profile, ProfileLite } from "./types";

export interface OrderFact {
  orderId: string;
  profileId: string;
  /** YYYY-MM-DD */
  orderDate: string;
  /** Moment of the order, to put it before or after another event on the same day. Absent when the source has days only. */
  orderedAt?: string;
  /** YYYY-MM, for monthly series. */
  orderMonth: string;
  channel: ShopOrder["channel"];
  /** Null for web and app orders: they are never attributed to a store. */
  storeId: string | null;
  /** Store name, or "Online" for web and app orders (they have no store). */
  storeName: string;
  category: string;
  items: number;
  totalEur: number;
  discountEur: number;
  status: ShopOrder["status"];
  /** total_eur - discount_eur for fulfilled orders, else 0: the same rule as profile revenue. */
  netEur: number;
  /** 1 when fulfilled, else 0: the denominator of average order value. */
  isFulfilled: number;
  /** 1 when returned, else 0. */
  isReturned: number;
  /** 1 unless cancelled: the orders placed. */
  isPlaced: number;
  /** 1 when a placed order follows an earlier placed order of the same customer. */
  isRepeat: number;
  /** 1 when a placed order comes 180 days or more after the customer's previous placed order. */
  isReactivation: number;
  country: string | null;
  region: string | null;
  city: string | null;
  segment: string;
  loyaltyTier: string | null;
  emailConsent: boolean;
}

/** The store group of web and app orders. It is not a store and never wins a store ranking. */
export const ONLINE = "Online";

const round2 = (x: number) => Math.round(x * 100) / 100;

export function buildOrderFacts(orders: ShopOrder[], profiles: Profile[], lite: ProfileLite[]): OrderFact[] {
  const owner = new Map<string, string>();
  for (const p of profiles) for (const r of p.records) if (r.source === "shop") owner.set(r.key, p.id);
  const attrs = new Map(lite.map((l) => [l.id, l]));
  const storeName = new Map(STORES.map((s) => [s.id, s.name]));
  const out: OrderFact[] = [];
  for (const o of orders) {
    const profileId = owner.get(`shop:${o.shop_customer_id}`);
    if (!profileId) continue;
    const c = attrs.get(profileId)!;
    out.push({
      orderId: o.order_id,
      profileId,
      orderDate: o.order_date.slice(0, 10),
      orderedAt: o.order_date,
      orderMonth: o.order_date.slice(0, 7),
      channel: o.channel,
      storeId: o.channel === "store" ? o.store_id : null,
      storeName: o.channel === "store" && o.store_id ? (storeName.get(o.store_id) ?? o.store_id) : ONLINE,
      category: o.category,
      items: o.items,
      totalEur: o.total_eur,
      discountEur: o.discount_eur,
      status: o.status,
      netEur: o.status === "fulfilled" ? round2(o.total_eur - o.discount_eur) : 0,
      isFulfilled: o.status === "fulfilled" ? 1 : 0,
      isReturned: o.status === "returned" ? 1 : 0,
      isPlaced: o.status === "cancelled" ? 0 : 1,
      isRepeat: 0,
      isReactivation: 0,
      country: c.country,
      region: c.region,
      city: c.city,
      segment: c.segment,
      loyaltyTier: c.loyaltyTier,
      emailConsent: c.emailConsent,
    });
  }
  markHistory(out);
  return out.sort((a, b) => a.orderId.localeCompare(b.orderId));
}

const DAY_MS = 86_400_000;
/** Same gap as REACTIVATION_GAP_DAYS in weekly-facts. */
const REACTIVATION_DAYS = 180;

/** Sets isRepeat and isReactivation from each customer's placed-order history (date, then order id). */
export function markHistory(facts: OrderFact[]): void {
  const placed = facts.filter((o) => o.isPlaced === 1).sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.orderId.localeCompare(b.orderId));
  const last = new Map<string, string>();
  for (const o of placed) {
    const prev = last.get(o.profileId);
    o.isRepeat = prev ? 1 : 0;
    o.isReactivation = prev && (Date.parse(`${o.orderDate}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`)) / DAY_MS >= REACTIVATION_DAYS ? 1 : 0;
    last.set(o.profileId, o.orderDate);
  }
}
