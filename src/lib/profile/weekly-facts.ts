/**
 * Weekly facts for the co-pilot (issue #20, slice 1). One row per ISO week, country and
 * segment. Weeks start on Monday. Metrics use placed orders (cancelled excluded), matching
 * the order-grain rule in ADR 0013. Repeat and reactivation are computed from each
 * customer's placed-order history.
 */
import type { OrderFact } from "./order-facts";

export interface WeeklyFact {
  weekStart: string;
  country: string;
  segment: string;
  orders: number;
  revenueEur: number;
  customers: number;
  repeatOrders: number;
  fulfilledOrders: number;
  aovEur: number;
  reactivatedCustomers: number;
  ordersPerCustomer: number;
}

const DAY = 86_400_000;
export const REACTIVATION_GAP_DAYS = 180;

/** Monday of the ISO week that contains this YYYY-MM-DD date. */
export function weekStart(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (dow === 0 ? 6 : dow - 1));
  return d.toISOString().slice(0, 10);
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function buildWeeklyFacts(orders: OrderFact[]): WeeklyFact[] {
  const placed = orders.filter((o) => o.status !== "cancelled").sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.orderId.localeCompare(b.orderId));
  const history = new Map<string, { orderId: string; orderDate: string }[]>();
  for (const o of placed) history.set(o.profileId, [...(history.get(o.profileId) ?? []), { orderId: o.orderId, orderDate: o.orderDate }]);

  type Acc = { orders: number; revenue: number; customers: Set<string>; repeat: number; fulfilled: number; reactivated: Set<string> };
  const buckets = new Map<string, Acc>();
  const key = (week: string, country: string, segment: string) => `${week}|${country}|${segment}`;

  for (const o of placed) {
    const week = weekStart(o.orderDate);
    const country = o.country ?? "Unknown";
    const k = key(week, country, o.segment);
    const acc = buckets.get(k) ?? { orders: 0, revenue: 0, customers: new Set(), repeat: 0, fulfilled: 0, reactivated: new Set() };
    acc.orders += 1;
    acc.revenue += o.netEur;
    acc.customers.add(o.profileId);
    acc.fulfilled += o.isFulfilled;
    const dates = history.get(o.profileId) ?? [];
    const idx = dates.findIndex((x) => x.orderId === o.orderId);
    const prev = idx > 0 ? dates[idx - 1].orderDate : null;
    if (prev) acc.repeat += 1;
    if (prev && (Date.parse(`${o.orderDate}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`)) / DAY >= REACTIVATION_GAP_DAYS) acc.reactivated.add(o.profileId);
    buckets.set(k, acc);
  }

  return [...buckets.entries()]
    .map(([k, acc]) => {
      const [weekStart, country, segment] = k.split("|");
      const customers = acc.customers.size;
      return {
        weekStart,
        country,
        segment,
        orders: acc.orders,
        revenueEur: round2(acc.revenue),
        customers,
        repeatOrders: acc.repeat,
        fulfilledOrders: acc.fulfilled,
        aovEur: acc.fulfilled ? round2(acc.revenue / acc.fulfilled) : 0,
        reactivatedCustomers: acc.reactivated.size,
        ordersPerCustomer: customers ? round2(acc.orders / customers) : 0,
      };
    })
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.country.localeCompare(b.country) || a.segment.localeCompare(b.segment));
}

export interface CampaignExposure {
  campaignId: string;
  profileId: string;
  country: string | null;
  holdout: boolean;
  treated: boolean;
}
