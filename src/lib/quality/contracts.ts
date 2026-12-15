/**
 * Data contracts: the agreement between each source system and the customer platform.
 * A contract names the owner, the freshness SLA, every field with its type and PII class,
 * and the checks that rows must pass. Critical failures quarantine the row; warnings flag it.
 */
import type { TableName } from "../data/types";

export type Dimension = "completeness" | "validity" | "uniqueness" | "consistency" | "timeliness" | "integrity";
export type Severity = "critical" | "warning";
export type PiiClass = "none" | "pii" | "sensitive";

export interface FieldSpec {
  name: string;
  type: "string" | "number" | "boolean" | "date" | "datetime";
  pii: PiiClass;
  required: boolean;
  description: string;
}

export interface ContractCheck {
  id: string;
  field?: string;
  dimension: Dimension;
  severity: Severity;
  description: string;
  /** Minimum acceptable pass rate before the check is marked failing. */
  threshold: number;
}

export interface Contract {
  table: TableName;
  system: string;
  vendorLike: string;
  owner: string;
  steward: string;
  description: string;
  primaryKey: string;
  freshnessSlaHours: number;
  timestampField: string;
  fields: FieldSpec[];
  checks: ContractCheck[];
}

const f = (name: string, type: FieldSpec["type"], pii: PiiClass, required: boolean, description: string): FieldSpec => ({
  name,
  type,
  pii,
  required,
  description,
});

export const CONTRACTS: Contract[] = [
  {
    table: "crm_contacts",
    system: "CRM",
    vendorLike: "Salesforce",
    owner: "Sales Operations",
    steward: "Priya N. (CRM admin)",
    description: "Contacts created by store events, partners and the website lead form.",
    primaryKey: "crm_id",
    freshnessSlaHours: 24,
    timestampField: "updated_at",
    fields: [
      f("crm_id", "string", "none", true, "Contact identifier"),
      f("first_name", "string", "pii", true, "Given name as typed"),
      f("last_name", "string", "pii", true, "Family name as typed"),
      f("email", "string", "pii", false, "Primary email"),
      f("phone", "string", "pii", false, "Phone in any format"),
      f("street", "string", "pii", false, "Street line"),
      f("city", "string", "none", false, "Town or city"),
      f("postcode", "string", "pii", false, "Postcode: NL 1234 AB, BE 1234 or DE 12345"),
      f("country", "string", "none", false, "Country as typed (should be an ISO code)"),
      f("birth_date", "date", "sensitive", false, "Date of birth"),
      f("lead_source", "string", "none", true, "Acquisition source"),
      f("created_at", "datetime", "none", true, "Created timestamp"),
      f("updated_at", "datetime", "none", true, "Last modified timestamp"),
    ],
    checks: [
      { id: "crm.pk_unique", field: "crm_id", dimension: "uniqueness", severity: "critical", description: "crm_id is unique", threshold: 1 },
      { id: "crm.name_present", field: "last_name", dimension: "completeness", severity: "warning", description: "Contact has a last name", threshold: 0.98 },
      { id: "crm.email_present", field: "email", dimension: "completeness", severity: "warning", description: "Contact has an email address", threshold: 0.95 },
      { id: "crm.email_valid", field: "email", dimension: "validity", severity: "warning", description: "Email matches RFC-style pattern", threshold: 0.97 },
      { id: "crm.postcode_valid", field: "postcode", dimension: "validity", severity: "warning", description: "Postcode is a valid Dutch, Belgian or German format", threshold: 0.95 },
      { id: "crm.country_iso", field: "country", dimension: "consistency", severity: "warning", description: "Country is an ISO 3166 code (NL, BE, DE)", threshold: 0.95 },
      { id: "crm.dob_plausible", field: "birth_date", dimension: "validity", severity: "warning", description: "Birth date between 1910 and 16 years ago", threshold: 0.99 },
      { id: "crm.updated_after_created", field: "updated_at", dimension: "consistency", severity: "warning", description: "updated_at is not before created_at", threshold: 0.995 },
      { id: "crm.fresh", dimension: "timeliness", severity: "warning", description: "Latest change within 24 hours", threshold: 1 },
    ],
  },
  {
    table: "shop_customers",
    system: "E-commerce",
    vendorLike: "Shopify",
    owner: "E-commerce",
    steward: "Tom H. (E-commerce lead)",
    description: "Registered and guest customer accounts from web and app checkout.",
    primaryKey: "shop_customer_id",
    freshnessSlaHours: 6,
    timestampField: "updated_at",
    fields: [
      f("shop_customer_id", "string", "none", true, "Customer account id"),
      f("email", "string", "pii", true, "Login or checkout email"),
      f("first_name", "string", "pii", false, "Given name"),
      f("last_name", "string", "pii", false, "Family name"),
      f("phone", "string", "pii", false, "Phone"),
      f("ship_address1", "string", "pii", false, "Shipping street"),
      f("ship_city", "string", "none", false, "Shipping city"),
      f("ship_zip", "string", "pii", false, "Shipping postcode"),
      f("ship_country", "string", "none", false, "Shipping country, ISO 3166 code"),
      f("accepts_marketing", "boolean", "none", true, "Marketing opt-in captured at checkout"),
      f("created_at", "datetime", "none", true, "Created"),
      f("updated_at", "datetime", "none", true, "Updated"),
    ],
    checks: [
      { id: "shop.pk_unique", field: "shop_customer_id", dimension: "uniqueness", severity: "critical", description: "shop_customer_id is unique", threshold: 1 },
      { id: "shop.email_present", field: "email", dimension: "completeness", severity: "warning", description: "Account has an email", threshold: 0.99 },
      { id: "shop.email_clean", field: "email", dimension: "validity", severity: "warning", description: "Email is lower case with no whitespace", threshold: 0.95 },
      { id: "shop.phone_valid", field: "phone", dimension: "validity", severity: "warning", description: "Phone parses to a Dutch, Belgian or German mobile", threshold: 0.97 },
      { id: "shop.fresh", dimension: "timeliness", severity: "warning", description: "Latest change within 6 hours", threshold: 1 },
    ],
  },
  {
    table: "shop_orders",
    system: "E-commerce orders",
    vendorLike: "Shopify",
    owner: "E-commerce",
    steward: "Tom H. (E-commerce lead)",
    description: "Orders from web, app and in-store POS checkouts.",
    primaryKey: "order_id",
    freshnessSlaHours: 6,
    timestampField: "order_date",
    fields: [
      f("order_id", "string", "none", true, "Order id"),
      f("shop_customer_id", "string", "none", true, "Customer account"),
      f("order_date", "datetime", "none", true, "Order timestamp"),
      f("channel", "string", "none", true, "web, app or store"),
      f("category", "string", "none", true, "Main product category"),
      f("total_eur", "number", "none", true, "Order total in euro"),
      f("status", "string", "none", true, "fulfilled, returned, cancelled"),
    ],
    checks: [
      { id: "orders.pk_unique", field: "order_id", dimension: "uniqueness", severity: "critical", description: "order_id is unique (duplicates dropped)", threshold: 1 },
      { id: "orders.total_positive", field: "total_eur", dimension: "validity", severity: "critical", description: "Order total is positive", threshold: 0.995 },
      { id: "orders.not_future", field: "order_date", dimension: "validity", severity: "critical", description: "Order date is not in the future", threshold: 0.998 },
      { id: "orders.customer_exists", field: "shop_customer_id", dimension: "integrity", severity: "critical", description: "Customer exists in shop_customers", threshold: 0.998 },
      { id: "orders.fresh", dimension: "timeliness", severity: "warning", description: "Latest order within 6 hours", threshold: 1 },
    ],
  },
  {
    table: "loyalty_members",
    system: "Loyalty and POS",
    vendorLike: "In-store loyalty platform",
    owner: "Retail Operations",
    steward: "Aisha K. (Retail CRM)",
    description: "Members enrolled at store tills and on the loyalty app.",
    primaryKey: "member_no",
    freshnessSlaHours: 24,
    timestampField: "joined_on",
    fields: [
      f("member_no", "string", "none", true, "Card number"),
      f("full_name", "string", "pii", true, "Name as keyed at the till"),
      f("email", "string", "pii", false, "Email"),
      f("mobile", "string", "pii", false, "Mobile"),
      f("postcode", "string", "pii", false, "Postcode"),
      f("dob", "date", "sensitive", false, "Birth date DD-MM-YYYY"),
      f("tier", "string", "none", true, "Bronze, Silver, Gold"),
      f("points", "number", "none", true, "Points balance"),
    ],
    checks: [
      { id: "loyalty.pk_unique", field: "member_no", dimension: "uniqueness", severity: "critical", description: "member_no is unique", threshold: 1 },
      { id: "loyalty.not_test", field: "full_name", dimension: "validity", severity: "critical", description: "Not a test or training account", threshold: 0.99 },
      { id: "loyalty.email_present", field: "email", dimension: "completeness", severity: "warning", description: "Member has an email", threshold: 0.8 },
      { id: "loyalty.dob_valid", field: "dob", dimension: "validity", severity: "warning", description: "Birth date is a real calendar date", threshold: 0.995 },
      { id: "loyalty.fresh", dimension: "timeliness", severity: "warning", description: "Enrolments loaded within 24 hours", threshold: 1 },
    ],
  },
  {
    table: "support_tickets",
    system: "Customer support",
    vendorLike: "Zendesk",
    owner: "Customer Service",
    steward: "Ewan M. (CS operations)",
    description: "Tickets from email, chat and phone; requester identity is per email address.",
    primaryKey: "ticket_id",
    freshnessSlaHours: 12,
    timestampField: "created_at",
    fields: [
      f("ticket_id", "string", "none", true, "Ticket id"),
      f("requester_id", "string", "none", true, "End-user id"),
      f("requester_name", "string", "pii", false, "Name as given"),
      f("requester_email", "string", "pii", false, "Email"),
      f("requester_phone", "string", "pii", false, "Phone"),
      f("category", "string", "none", true, "Contact reason"),
      f("csat", "number", "none", false, "Satisfaction 1 to 5"),
    ],
    checks: [
      { id: "support.pk_unique", field: "ticket_id", dimension: "uniqueness", severity: "critical", description: "ticket_id is unique", threshold: 1 },
      { id: "support.contactable", field: "requester_email", dimension: "completeness", severity: "warning", description: "Requester has an email or phone", threshold: 0.99 },
      { id: "support.csat_range", field: "csat", dimension: "validity", severity: "warning", description: "CSAT is between 1 and 5", threshold: 0.995 },
      { id: "support.fresh", dimension: "timeliness", severity: "warning", description: "Latest ticket within 12 hours", threshold: 1 },
    ],
  },
  {
    table: "esp_subscribers",
    system: "Email marketing",
    vendorLike: "Braze",
    owner: "CRM Marketing",
    steward: "Lucy B. (Lifecycle marketing)",
    description: "Email subscribers with consent status, the legal source of truth for email consent.",
    primaryKey: "subscriber_id",
    freshnessSlaHours: 24,
    timestampField: "consent_updated_at",
    fields: [
      f("subscriber_id", "string", "none", true, "Subscriber id"),
      f("email", "string", "pii", true, "Email"),
      f("first_name", "string", "pii", false, "Given name"),
      f("consent_status", "string", "none", true, "subscribed, unsubscribed, bounced"),
      f("consent_updated_at", "datetime", "none", true, "When consent last changed"),
    ],
    checks: [
      { id: "esp.pk_unique", field: "subscriber_id", dimension: "uniqueness", severity: "critical", description: "subscriber_id is unique", threshold: 1 },
      { id: "esp.email_valid", field: "email", dimension: "validity", severity: "warning", description: "Email is valid", threshold: 0.99 },
      { id: "esp.email_unique", field: "email", dimension: "uniqueness", severity: "warning", description: "One subscriber per email address", threshold: 0.995 },
      { id: "esp.fresh", dimension: "timeliness", severity: "warning", description: "Consent changes within 24 hours", threshold: 1 },
    ],
  },
  {
    table: "web_events",
    system: "Web and app events",
    vendorLike: "Segment",
    owner: "Digital Product",
    steward: "Arjun S. (Analytics engineering)",
    description: "Clickstream from the website and the iOS and Android apps.",
    primaryKey: "event_id",
    freshnessSlaHours: 1,
    timestampField: "ts",
    fields: [
      f("event_id", "string", "none", true, "Event id"),
      f("anonymous_id", "string", "pii", true, "Device cookie id"),
      f("user_id", "string", "none", false, "Logged-in shop customer"),
      f("event", "string", "none", true, "Event name"),
      f("ts", "datetime", "none", true, "Client timestamp"),
    ],
    checks: [
      { id: "events.pk_unique", field: "event_id", dimension: "uniqueness", severity: "critical", description: "event_id is unique (replays dropped)", threshold: 1 },
      { id: "events.not_future", field: "ts", dimension: "validity", severity: "critical", description: "Timestamp is not in the future (clock skew)", threshold: 0.995 },
      { id: "events.user_exists", field: "user_id", dimension: "integrity", severity: "warning", description: "user_id exists in shop_customers", threshold: 0.995 },
    ],
  },
];

export const DIMENSIONS: Dimension[] = ["completeness", "validity", "uniqueness", "consistency", "timeliness", "integrity"];
