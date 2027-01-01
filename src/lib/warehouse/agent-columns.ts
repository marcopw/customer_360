/**
 * Column types of the agent's marts. Kept apart from the DuckDB code (agent-layer.ts) so the SQL
 * compiler and anything bundled for the browser can use them without pulling in the database driver.
 */
import type { EmailEventFact, LoyaltyCardFact, TicketFact, WebEventFact } from "../profile/event-facts";
import type { OrderFact } from "../profile/order-facts";

/** Column types of marts.profile_summary, in the order of ProfileLite. */
export const PROFILE_COLUMNS: Record<string, string> = {
  id: "VARCHAR", name: "VARCHAR", email: "VARCHAR", phone: "VARCHAR", city: "VARCHAR", region: "VARCHAR", country: "VARCHAR", segment: "VARCHAR",
  orders: "BIGINT", revenue: "DOUBLE", clv: "DOUBLE", churnRisk: "DOUBLE", churnBand: "VARCHAR", recencyDays: "BIGINT", topCategory: "VARCHAR",
  emailConsent: "BOOLEAN", consentConflict: "BOOLEAN", loyaltyTier: "VARCHAR", loyaltyPoints: "BIGINT", tickets: "BIGINT", avgCsat: "DOUBLE", sources: "VARCHAR[]", records: "BIGINT",
  householdSize: "BIGINT", householdId: "VARCHAR", sessions30d: "BIGINT", nba: "VARCHAR", nbaRule: "VARCHAR", postcode: "VARCHAR", age: "BIGINT",
  fulfilledOrders: "BIGINT", returns: "BIGINT", aov: "DOUBLE", categories: "VARCHAR[]", emailSent: "BIGINT", emailOpens: "BIGINT",
};

/** Column types of marts.weekly_facts. No personal data. */
export const WEEKLY_FACT_COLUMNS: Record<string, string> = {
  weekStart: "DATE",
  country: "VARCHAR",
  segment: "VARCHAR",
  orders: "BIGINT",
  revenueEur: "DOUBLE",
  customers: "BIGINT",
  repeatOrders: "BIGINT",
  fulfilledOrders: "BIGINT",
  aovEur: "DOUBLE",
  reactivatedCustomers: "BIGINT",
  ordersPerCustomer: "DOUBLE",
};

/** Event calendar, daily feed volume and campaign exposures. No personal data. */
export const EVENT_CALENDAR_COLUMNS: Record<string, string> = {
  event_id: "VARCHAR", name: "VARCHAR", kind: "VARCHAR", country: "VARCHAR", start_date: "DATE", end_date: "DATE", detail: "VARCHAR",
};
export const SOURCE_DAILY_VOLUME_COLUMNS: Record<string, string> = { sourceTable: "VARCHAR", loadDate: "DATE", rows: "BIGINT" };
export const CAMPAIGN_EXPOSURE_COLUMNS: Record<string, string> = {
  campaignId: "VARCHAR", profileId: "VARCHAR", country: "VARCHAR", holdout: "BOOLEAN", treated: "BOOLEAN",
};

/** Column types of the dated event marts (ADR 0042). No personal data. */
export const EMAIL_EVENT_COLUMNS: Record<keyof EmailEventFact, string> = { profileId: "VARCHAR", campaignId: "VARCHAR", campaignName: "VARCHAR", eventType: "VARCHAR", eventDate: "DATE", eventAt: "TIMESTAMP" };
export const TICKET_COLUMNS: Record<keyof TicketFact, string> = {
  ticketId: "VARCHAR", profileId: "VARCHAR", openedDate: "DATE", openedAt: "TIMESTAMP", channel: "VARCHAR", category: "VARCHAR", status: "VARCHAR", csat: "DOUBLE", firstResponseHours: "DOUBLE",
};
export const WEB_EVENT_COLUMNS: Record<keyof WebEventFact, string> = { eventId: "VARCHAR", profileId: "VARCHAR", eventDate: "DATE", eventAt: "TIMESTAMP", eventType: "VARCHAR", category: "VARCHAR", device: "VARCHAR" };
/** Column types of marts.loyalty_cards. The card number stays in staging: it identifies a person. */
export const LOYALTY_CARD_COLUMNS: Record<keyof LoyaltyCardFact, string> = { profileId: "VARCHAR", joinedOn: "DATE", tier: "VARCHAR", points: "BIGINT", homeStore: "VARCHAR" };

/** Column types of marts.order_facts. */
export const ORDER_FACT_COLUMNS: Record<keyof OrderFact, string> = {
  orderId: "VARCHAR", profileId: "VARCHAR", orderDate: "DATE", orderedAt: "TIMESTAMP", orderMonth: "VARCHAR", channel: "VARCHAR", storeId: "VARCHAR", storeName: "VARCHAR", category: "VARCHAR", items: "BIGINT",
  totalEur: "DOUBLE", discountEur: "DOUBLE", status: "VARCHAR", netEur: "DOUBLE", isFulfilled: "BIGINT", isReturned: "BIGINT", isPlaced: "BIGINT", isRepeat: "BIGINT", isReactivation: "BIGINT", country: "VARCHAR", region: "VARCHAR", city: "VARCHAR", segment: "VARCHAR",
  loyaltyTier: "VARCHAR", emailConsent: "BOOLEAN",
};
