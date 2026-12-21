/** Raw source-system row shapes. Each mirrors the conventions of a real SaaS export. */

export type SourceId = "crm" | "shop" | "loyalty" | "support" | "esp" | "events";

export interface CrmContact {
  crm_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  city: string | null;
  postcode: string | null;
  country: string | null; // free text: "NL", "Nederland", "Netherlands"...
  birth_date: string | null; // YYYY-MM-DD
  lead_source: string;
  created_at: string;
  updated_at: string;
}

export interface ShopCustomer {
  shop_customer_id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  ship_address1: string | null;
  ship_city: string | null;
  ship_zip: string | null;
  ship_country: string | null; // ISO 3166 alpha-2
  accepts_marketing: boolean;
  created_at: string;
  updated_at: string;
}

export interface ShopOrder {
  order_id: string;
  shop_customer_id: string;
  order_date: string;
  channel: "web" | "app" | "store";
  store_id: string | null;
  category: string;
  items: number;
  total_eur: number;
  discount_eur: number;
  status: "fulfilled" | "returned" | "cancelled";
}

export interface LoyaltyMember {
  member_no: string;
  full_name: string | null; // "MEER, Jan van der" or "Jan van der Meer"
  email: string | null;
  mobile: string | null;
  postcode: string | null;
  dob: string | null; // DD-MM-YYYY
  home_store: string;
  tier: "Bronze" | "Silver" | "Gold";
  points: number;
  joined_on: string;
}

export interface SupportTicket {
  ticket_id: string;
  requester_id: string; // Zendesk end-user id, one per email address the person used
  requester_name: string | null;
  requester_email: string | null;
  requester_phone: string | null;
  created_at: string;
  channel: "email" | "chat" | "phone";
  category: string;
  status: "solved" | "open" | "pending";
  csat: number | null;
  first_response_hours: number;
}

export interface EspSubscriber {
  subscriber_id: string;
  email: string | null;
  first_name: string | null;
  consent_status: "subscribed" | "unsubscribed" | "bounced";
  consent_updated_at: string;
  signup_source: string;
}

export interface EmailEvent {
  subscriber_id: string;
  campaign_id: string;
  type: "sent" | "open" | "click" | "unsubscribe" | "bounce";
  ts: string;
}

export interface WebEvent {
  event_id: string;
  anonymous_id: string;
  user_id: string | null; // shop customer id once logged in
  event: "page_view" | "product_view" | "add_to_cart" | "checkout" | "app_open" | "search";
  category: string | null;
  device: "desktop" | "mobile" | "ios_app" | "android_app";
  ts: string;
}

export interface SourceTables {
  crm_contacts: CrmContact[];
  shop_customers: ShopCustomer[];
  shop_orders: ShopOrder[];
  loyalty_members: LoyaltyMember[];
  support_tickets: SupportTicket[];
  esp_subscribers: EspSubscriber[];
  email_events: EmailEvent[];
  web_events: WebEvent[];
}

export type TableName = keyof SourceTables;

/** Hidden answer key: which real person produced each identity record. Never read by the matcher. */
export interface GroundTruth {
  persons: TruePerson[];
  /** identity record key (e.g. "crm:CRM-00012") -> person id */
  recordToPerson: Record<string, string>;
  /** defects planted, for the data card */
  plantedDefects: Record<string, number>;
  /** planted causal stories, holdout assignment and orders withheld by the feed outage */
  causal: import("./causal").CausalTruth;
}

export interface TruePerson {
  id: string;
  firstName: string;
  lastName: string;
  dob: string;
  email: string;
  phone: string;
  householdId: string;
  city: string;
  country: "NL" | "BE" | "DE";
  persona: Persona;
}

export type Persona = "champion" | "regular" | "occasional" | "lapsed" | "new" | "browser";
