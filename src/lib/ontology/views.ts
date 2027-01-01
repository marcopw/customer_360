/**
 * The dated views checked SQL may read, described in the ontology (ADR 0042). Only the columns
 * listed here exist for a question: personal columns are not masked but left out, for every role.
 */
import { CATEGORIES, TICKET_CATEGORIES } from "../data/reference";
import type { Ontology, OntView } from "./types";
import { relationPath } from "./path";

const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
const KEY = { id: "profile_id", description: "The golden customer profile. Joins to customers.id." };

export const VIEWS: OntView[] = [
  {
    id: "customers",
    classId: "customer",
    label: "Customers",
    description: "One row per customer, as they are today.",
    key: "id",
    columns: [
      { id: "id", description: "Customer id (K-00001)." },
      { id: "country", description: "Country of the address." },
      { id: "region", description: "Province or federal state." },
      { id: "city", description: "City of the address." },
      { id: "segment", description: "Lifecycle stage today.", values: ["Champion", "Loyal", "New", "Promising", "At risk", "Lapsed", "Prospect"] },
      { id: "orders", description: "Orders placed, cancelled ones left out." },
      { id: "fulfilled_orders", description: "Orders delivered and not returned." },
      { id: "returns", description: "Orders returned." },
      { id: "revenue", description: "Net revenue of fulfilled orders, euro." },
      { id: "clv", description: "Lifetime value, euro." },
      { id: "churn_risk", description: "Probability of no order in the next 12 months, 0 to 1." },
      { id: "recency_days", description: "Days since the last order. Empty when they never ordered." },
      { id: "top_category", description: "Category with the highest spend.", values: CATEGORY_IDS },
      { id: "categories", description: "List of categories with a fulfilled order. Test with list_contains(categories, 'tents')." },
      { id: "email_consent", description: "Provable email consent, true or false." },
      { id: "loyalty_tier", description: "Loyalty tier, empty for non-members.", values: ["Gold", "Silver", "Bronze"] },
      { id: "loyalty_points", description: "Loyalty points today over all cards, empty for non-members." },
      { id: "tickets", description: "Support tickets raised." },
      { id: "avg_csat", description: "Average satisfaction score, 1 to 5." },
      { id: "email_sent", description: "Marketing emails received." },
      { id: "email_opens", description: "Marketing emails opened." },
      { id: "sessions_30d", description: "Website and app visits in the last 30 days." },
      { id: "nba_rule", description: "Rule of the campaign this customer is due. Use a campaign audience instead of this code." },
    ],
  },
  {
    id: "order_facts",
    classId: "order",
    label: "Orders",
    description: "One row per order. An order only counts as a purchase when is_placed = 1 (not cancelled).",
    relation: "customer_places_order",
    key: "profile_id",
    date: "order_date",
    columns: [
      KEY,
      { id: "order_id", description: "Order number." },
      { id: "order_date", description: "Date of the order." },
      { id: "ordered_at", description: "Moment of the order. Use it to put an order before or after another event." },
      { id: "order_month", description: "Month as YYYY-MM." },
      { id: "channel", description: "Where it was placed.", values: ["web", "app", "store"] },
      { id: "store_name", description: "Store of an in-store order, Online for web and app orders." },
      { id: "category", description: "Category of the order line.", values: CATEGORY_IDS },
      { id: "items", description: "Number of items." },
      { id: "status", description: "Order status.", values: ["fulfilled", "returned", "cancelled"] },
      { id: "net_eur", description: "Order value minus discount for a fulfilled order, else 0." },
      { id: "is_placed", description: "1 unless cancelled." },
      { id: "is_fulfilled", description: "1 when delivered and not returned." },
      { id: "is_returned", description: "1 when returned." },
      { id: "is_repeat", description: "1 when the customer had placed an order before." },
    ],
  },
  {
    id: "email_events",
    classId: "email_engagement",
    label: "Email events",
    description: "One row per marketing email event: a send, open, click, bounce or unsubscribe. A customer can open the same email more than once.",
    relation: "customer_receives_email",
    key: "profile_id",
    date: "event_date",
    columns: [
      KEY,
      { id: "campaign_id", description: "Campaign of the email. CMP-NONE is an unsubscribe outside a campaign." },
      { id: "campaign_name", description: "Name of the campaign." },
      { id: "event_type", description: "What happened.", values: ["sent", "open", "click", "bounce", "unsubscribe"] },
      { id: "event_date", description: "Date it happened." },
      { id: "event_at", description: "Moment it happened. Use it to put it before or after another event." },
    ],
  },
  {
    id: "support_tickets",
    classId: "support_ticket",
    label: "Support tickets",
    description: "One row per support ticket.",
    relation: "customer_raises_ticket",
    key: "profile_id",
    date: "opened_date",
    columns: [
      KEY,
      { id: "ticket_id", description: "Ticket number." },
      { id: "opened_date", description: "Date the ticket was opened." },
      { id: "opened_at", description: "Moment the ticket was opened. Use it to put it before or after another event." },
      { id: "channel", description: "How the customer got in touch.", values: ["email", "chat", "phone"] },
      { id: "category", description: "What it is about.", values: TICKET_CATEGORIES },
      { id: "status", description: "Ticket status.", values: ["solved", "open", "pending"] },
      { id: "csat", description: "Satisfaction score 1 to 5, empty when not rated." },
      { id: "first_response_hours", description: "Hours until the first reply." },
    ],
  },
  {
    id: "web_events",
    classId: "web_session",
    label: "Web and app events",
    description: "One row per event on the website or app. profile_id is empty for visitors who were not logged in.",
    relation: "customer_has_session",
    key: "profile_id",
    date: "event_date",
    columns: [
      KEY,
      { id: "event_id", description: "Event number." },
      { id: "event_date", description: "Date of the event." },
      { id: "event_at", description: "Moment of the event. Use it to put it before or after another event." },
      { id: "event_type", description: "What happened.", values: ["page_view", "product_view", "add_to_cart", "checkout", "app_open", "search"] },
      { id: "category", description: "Product category viewed, empty when none.", values: CATEGORY_IDS },
      { id: "device", description: "Device.", values: ["desktop", "mobile", "ios_app", "android_app"] },
    ],
  },
  {
    id: "loyalty_cards",
    classId: "loyalty_membership",
    label: "Loyalty cards",
    description: "One row per loyalty card, as it is today. Hardly anyone has more than one.",
    relation: "customer_holds_membership",
    key: "profile_id",
    date: "joined_on",
    columns: [
      KEY,
      { id: "joined_on", description: "Date the customer enrolled." },
      { id: "tier", description: "Tier of the card.", values: ["Gold", "Silver", "Bronze"] },
      { id: "points", description: "Points on the card today." },
      { id: "home_store", description: "Store where the card was handed out." },
    ],
  },
];

/**
 * The views a question may read under this ontology: only shipped views and columns (a posted
 * ontology cannot add one), and only when the ontology still relates their class to Customer.
 */
export function viewsOf(o: Ontology): OntView[] {
  const named = o.views;
  return VIEWS.filter((v) => (!named || named.some((x) => x.id === v.id)) && (v.id === "customers" || (o.relations.some((r) => r.id === v.relation) && relationPath(o, "customer", v.classId) !== null)));
}
