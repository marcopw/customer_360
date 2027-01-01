/**
 * What every table, view and column in the warehouse means. Written into DuckDB as comments at
 * build time, so the data models page, the SQL console and anyone who opens the file read the same
 * words. Raw columns take their description from the data contract; a copy of a column (staging
 * from raw, a role view from its mart) takes the description of the original, so each meaning is
 * written once. tests/warehouse.test.ts fails when a table or column has none.
 */
import type { DuckDBConnection } from "@duckdb/node-api";
import { CONTRACTS } from "../quality/contracts";

type Columns = Record<string, string>;

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const id = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Delivered by the source but not part of its data contract. */
const RAW_OUTSIDE_CONTRACT: Record<string, Columns> = {
  shop_orders: {
    store_id: "Store where the order was placed. Empty for web and app orders",
    items: "Number of items in the order",
    discount_eur: "Discount in euro, still to be taken off total_eur",
  },
  loyalty_members: {
    home_store: "Store id the member is registered with",
    joined_on: "Date the member enrolled",
  },
  support_tickets: {
    created_at: "When the ticket was opened",
    channel: "email, chat or phone",
    status: "open, pending or solved",
    first_response_hours: "Hours until the first reply",
  },
  esp_subscribers: { signup_source: "Where the address was collected: checkout, footer form, competition or store tablet" },
  web_events: {
    category: "Product category viewed. Empty when the event is not about a category",
    device: "desktop, mobile, ios_app or android_app",
  },
  email_events: {
    subscriber_id: "Subscriber the event belongs to, as in esp_subscribers",
    campaign_id: "Campaign that sent the email. CMP-NONE when the event belongs to no campaign",
    type: "sent, open, click, bounce or unsubscribe",
    ts: "When the event happened",
  },
};

const PROFILE_ID = "Golden profile of the customer (K-00001)";
const SEGMENT =
  "Behaviour segment from order count and recency: Champion, Loyal, Promising, New, At risk, Lapsed, or Prospect for someone who never ordered";
const REVENUE = "Net revenue in euro: order total minus discount, fulfilled orders only";

const ORDER: Columns = {
  order_id: "Order id from the web shop",
  shop_customer_id: "Shop account that placed the order",
  order_date: "When the order was placed",
  channel: "web, app or store",
  store_id: "Store where the order was placed. Empty for web and app orders",
  category: "Main product category of the order",
  items: "Number of items in the order",
  total_eur: "Order total in euro, before discount",
  discount_eur: "Discount in euro, still to be taken off total_eur",
  status: "fulfilled, returned or cancelled",
};

const CUSTOMER: Columns = {
  id: PROFILE_ID,
  name: "First and last name chosen by the survivorship rules",
  email: "Email chosen by survivorship: the shop login first, else the most recently updated record",
  phone: "The number most records agree on, digits only with country code",
  city: "City of the most recently updated address, or derived from the postcode",
  region: "Province or state of the city",
  country: "Country name, from the city or the postcode. Empty when neither is known",
  segment: SEGMENT,
  orders: "Orders placed, cancelled ones excluded",
  revenue: REVENUE,
  clv: "Lifetime value in euro: revenue so far plus the revenue predicted for the next 12 months",
  churn_risk: "Chance that the customer stops buying, 0 to 1. Rises with days since the last order and low satisfaction, falls with more orders. Fixed at 0.5 without orders",
  churn_band: "low below 0.3, medium from 0.3, high from 0.6 churn risk",
  recency_days: "Days since the last order that was not cancelled. Empty without orders",
  top_category: "Category with the most net revenue, or the most browsed one when nothing was bought",
  email_consent: "True only when the email platform shows subscribed and no record shows unsubscribed or bounced",
  consent_conflict: "True when the customer opted in at checkout but unsubscribed or bounced on the email platform",
  loyalty_tier: "Bronze, Silver or Gold. Empty for customers without a loyalty card",
  loyalty_points: "Loyalty points today, all cards of the customer added up. Empty for customers without a loyalty card",
  tickets: "Number of support tickets",
  avg_csat: "Average satisfaction score, 1 to 5. Scores outside that range are ignored. Empty without a score",
  sources: "Source systems the customer was found in",
  records: "Number of source records merged into this profile",
  household_size: "Number of profiles at the same street and postcode, this one included",
  household_id: "Household: profiles that share a street and postcode",
  sessions_30d: "Visits in the last 30 days, counted from page view and app open events while logged in",
  nba: "Next best action recommended for this customer",
  nba_rule: "Rule that chose the next best action, R1 to R11",
  postcode: "Postcode of the chosen address, in one format per country",
  age: "Age in years, from the date of birth. Empty when no valid date is known",
  fulfilled_orders: "Orders delivered and kept: not returned, not cancelled",
  returns: "Orders that were returned",
  aov: "Average order value in euro: net revenue divided by fulfilled orders. 0 without orders",
  categories: "Product categories bought in fulfilled orders",
  email_sent: "Marketing emails sent to the customer",
  email_opens: "Times the customer opened a marketing email",
};

/** Columns of every table and view that is not a copy of another one. */
const COLUMNS: Record<string, Columns> = {
  "staging.identity_records": {
    key: "Source system and source id together, for example crm:CRM-00001",
    source: "crm, shop, loyalty, support or esp (the email platform)",
    source_id: "Id of the record in its source system",
    first_name: "Given name without extra spaces. Names typed all in capitals or all in lower case get normal capitals",
    last_name: "Family name, cleaned the same way, with particles such as van der kept in front",
    email: "Email in lower case without spaces. Empty when the address is not valid",
    email_canon: "Email without plus tags and Gmail dots, so that aliases of one mailbox match",
    phone: "Mobile number as digits with country code. Empty when it is not a valid Dutch, Belgian or German mobile",
    street: "Street line in one spelling, used for matching",
    city: "City in one spelling, so that synonyms match",
    postcode: "Postcode in one format: NL 1012 AB, BE 2000, DE 50667. Empty when not valid",
    dob: "Date of birth. Impossible and placeholder dates are emptied",
    updated_at: "Last change in the source: last edit, enrolment, latest ticket or consent change",
    esp_status: "subscribed, unsubscribed or bounced. Only filled for email platform records",
    accepts_marketing: "Opt-in ticked at checkout. Only filled for shop records",
  },
  "staging.quarantine": {
    table: "Source table the row came from",
    id: "Primary key of the rejected row",
    check_id: "Contract check that rejected the row",
    reason: "The rule the row broke. 'Order total is positive' means that this total was not",
  },
  "staging.check_failures": {
    table: "Source table the row came from",
    check_id: "Contract check the row failed",
    row_id: "Primary key of the row that failed",
  },
  "core.match_pairs": {
    record_a: "First record of the pair, as in staging.identity_records.key",
    record_b: "Second record of the pair, as in staging.identity_records.key",
    match_weight: "Evidence that both records are the same person, in bits. Higher is stronger; below zero speaks against a match",
    blocking_rules: "Rules that proposed the pair, such as same email or same phone",
  },
  "core.record_lineage": {
    record_key: "Source record, as in staging.identity_records.key",
    source: "Source system of the record",
    profile_id: "Golden profile the record was merged into",
  },
  "core.golden_profiles": {
    id: PROFILE_ID,
    name: CUSTOMER.name,
    segment: SEGMENT,
    country: "Country code: NL, BE or DE. Empty when neither city nor postcode is known",
    city: CUSTOMER.city,
    household_id: CUSTOMER.household_id,
    doc: "The full profile as JSON: every attribute with the record and rule it came from, behaviour, scores and timeline",
  },
  "core.orders": { ...ORDER, profile_id: "Golden profile that owns the shop account" },
  "marts.profile_summary": CUSTOMER,
  "marts.order_facts": {
    order_id: ORDER.order_id,
    profile_id: PROFILE_ID,
    order_date: "Date the order was placed",
    ordered_at: "Moment the order was placed (UTC)",
    order_month: "Month of the order, as YYYY-MM",
    channel: ORDER.channel,
    store_id: ORDER.store_id,
    store_name: "Store name, or Online for web and app orders",
    category: ORDER.category,
    items: ORDER.items,
    total_eur: ORDER.total_eur,
    discount_eur: ORDER.discount_eur,
    status: ORDER.status,
    net_eur: "Revenue of the order in euro: total minus discount when fulfilled, else 0",
    is_fulfilled: "1 when the order was fulfilled, else 0",
    is_returned: "1 when the order was returned, else 0",
    is_placed: "1 unless the order was cancelled",
    is_repeat: "1 when the customer had placed an order before this one, else 0",
    is_reactivation: "1 when the customer's previous order was 180 days or more earlier, else 0",
    country: "Country name of the customer",
    region: "Province or state of the customer",
    city: "City of the customer",
    segment: `${SEGMENT}. As it is now, not at the time of the order`,
    loyalty_tier: CUSTOMER.loyalty_tier,
    email_consent: CUSTOMER.email_consent,
  },
  "marts.weekly_facts": {
    week_start: "Monday the week starts on",
    country: "Country name of the customers",
    segment: `${SEGMENT}. As it is now, not in that week`,
    orders: "Orders placed in the week, cancelled ones excluded",
    revenue_eur: REVENUE,
    customers: "Customers who placed an order in the week",
    repeat_orders: "Orders from customers who had ordered before",
    fulfilled_orders: "Orders that were fulfilled",
    aov_eur: "Average order value in euro: revenue divided by fulfilled orders",
    reactivated_customers: "Customers who ordered again after 180 days or more without an order",
    orders_per_customer: "Orders divided by customers",
  },
  "marts.email_events": {
    profile_id: PROFILE_ID,
    campaign_id: "Campaign that sent the email. CMP-NONE when the event belongs to no campaign",
    campaign_name: "Name of the campaign. Empty when the event belongs to no campaign",
    event_type: "sent, open, click, bounce or unsubscribe",
    event_date: "Date of the event",
    event_at: "Moment of the event (UTC)",
  },
  "marts.support_tickets": {
    ticket_id: "Ticket id from the support system",
    profile_id: PROFILE_ID,
    opened_date: "Date the ticket was opened",
    opened_at: "Moment the ticket was opened (UTC)",
    channel: "email, chat or phone",
    category: "Contact reason, such as Delivery or Returns",
    status: "open, pending or solved",
    csat: "Satisfaction score as delivered, meant to be 1 to 5. A few rows fall outside that range. Empty when not rated",
    first_response_hours: "Hours until the first reply",
  },
  "marts.web_events": {
    event_id: "Event id from web and app tracking",
    profile_id: `${PROFILE_ID}. Empty when the visitor was not logged in`,
    event_date: "Date of the event",
    event_at: "Moment of the event (UTC)",
    event_type: "page_view, product_view, search, add_to_cart, checkout or app_open",
    category: "Product category viewed. Empty when the event is not about a category",
    device: "desktop, mobile, ios_app or android_app",
  },
  "marts.loyalty_cards": {
    profile_id: PROFILE_ID,
    joined_on: "Date the member enrolled",
    tier: "Bronze, Silver or Gold",
    points: "Points on this card today",
    home_store: "Store where the card was handed out",
  },
  "marts.event_calendar": {
    event_id: "Id of the event. Campaigns use their campaign id",
    name: "Short name shown in answers",
    kind: "campaign, price_change, programme_pause or promotion",
    country: "Country code it applied to: NL, BE or DE. Empty for all countries",
    start_date: "First day of the event",
    end_date: "Last day of the event",
    detail: "What happened, in one sentence",
  },
  "marts.campaign_exposures": {
    campaign_id: "Campaign, as in the event calendar",
    profile_id: PROFILE_ID,
    country: "Country name of the customer",
    holdout: "True when the customer was kept out of the campaign at random, to measure its effect",
    treated: "True when the customer was sent the campaign. The opposite of holdout",
  },
  "marts.source_daily_volume": {
    source_table: "Source table that was counted. Only shop_orders today",
    load_date: "Day that was counted, by order date",
    rows: "Rows delivered for that day, before quality checks. 0 when nothing arrived",
  },
  "marts.segment_summary": {
    segment: SEGMENT,
    customers: "Customers in the segment",
    revenue_eur: `${REVENUE}, rounded`,
    avg_clv_eur: "Average lifetime value per customer in euro, rounded",
    avg_churn_risk: "Average churn risk, 0 to 1",
  },
  "marts.country_summary": {
    country: "Country name, or Unknown when the customer has no known address",
    customers: "Customers in the country",
    revenue_eur: `${REVENUE}, rounded`,
    avg_order_value_eur: "Average order value in euro: net revenue divided by fulfilled orders. Empty without fulfilled orders",
    emailable: "Customers with provable email consent",
  },
  "answer_key.record_person": {
    record_key: "Source record, as in staging.identity_records.key",
    person_id: "The real person who produced the record",
  },
  "answer_key.campaign_holdout": {
    person_id: "The real person, as in answer_key.record_person",
    campaign_id: "Campaign, as in the event calendar",
    holdout: "True when the person was kept out of the campaign at random",
  },
  "answer_key.causal_stories": {
    id: "Id of the planted story",
    cause: "The true cause. Empty when the right answer is that there is no event to name",
    country: "Country code the story plays in. Empty for all countries",
    metric: "Metric that the story moves",
    from: "First day of the effect",
    to: "Last day of the effect",
    expected: "What a correct diagnosis should find",
    effect_size: "Size of the planted effect, in the unit of effect_unit",
    effect_unit: "What effect_size counts, such as a price factor or withheld orders",
    drop_share: "Share of orders removed by the cause. Only filled for the German price rise",
  },
  "answer_key.withheld_orders": ORDER,
  "answer_key.withheld_repeats": { ...ORDER, order_date: "When the order would have been placed" },
};

/** Tables and views that build.ts and agent-layer.ts give no comment of their own. */
const OBJECTS: Record<string, string> = {
  "marts.segment_summary": "One row per segment: customers, revenue, lifetime value and churn risk.",
  "marts.country_summary": "One row per country: customers, revenue, order value and how many can be emailed.",
  customers: "One row per golden profile: segment, value, churn, consent and next best action.",
  orders: "Orders that passed the contract checks, linked to the golden profile of the buyer. order_facts has the same orders with revenue and customer attributes.",
};

/** Role views whose name differs from the table they read. The others read the mart of the same name. */
const VIEW_SOURCE: Record<string, string> = { customers: "marts.profile_summary", email_audience: "marts.profile_summary", orders: "core.orders" };
const ROLE_VIEWS = ["analyst", "marketer", "steward"];

/** What the mask_pii policy leaves of each personal column (see MASKED_PROFILE_COLUMNS). */
const MASKED: Columns = {
  name: "Masked: initials only",
  email: "Masked: first letter and domain only",
  phone: "Masked: country code and last three digits only",
  postcode: "Masked: first two characters only",
  age: "Masked: always empty",
};

export function describeColumn(schema: string, table: string, column: string): string | null {
  if (schema === "raw" || (schema === "staging" && !COLUMNS[`staging.${table}`])) {
    const field = CONTRACTS.find((c) => c.table === table)?.fields.find((f) => f.name === column);
    if (field) return `${field.description}${field.pii !== "none" ? ` (${field.pii})` : ""}`;
    return RAW_OUTSIDE_CONTRACT[table]?.[column] ?? null;
  }
  if (!ROLE_VIEWS.includes(schema)) return COLUMNS[`${schema}.${table}`]?.[column] ?? null;
  const source = VIEW_SOURCE[table] ?? `marts.${table}`;
  const text = COLUMNS[source]?.[column] ?? null;
  const masked = text && schema !== "steward" && source === "marts.profile_summary" ? MASKED[column] : undefined;
  return masked ? `${text}. ${masked}` : text;
}

/** Comments every column, and every table or view that has no comment yet. Run it last, when all objects exist. */
export async function describeWarehouse(con: DuckDBConnection) {
  const read = async (sql: string) => (await con.runAndReadAll(sql)).getRowObjectsJS() as Record<string, string | null>[];
  const objects = await read(`
    SELECT schema_name AS s, table_name AS t, 'TABLE' AS kind, comment FROM duckdb_tables() WHERE database_name = current_database()
    UNION ALL SELECT schema_name, view_name, 'VIEW', comment FROM duckdb_views() WHERE database_name = current_database() AND NOT internal`);
  const comments = new Map(objects.map((o) => [`${o.s}.${o.t}`, o.comment]));
  for (const { s, t, kind, comment } of objects) {
    const text = comment ?? OBJECTS[`${s}.${t}`] ?? (ROLE_VIEWS.includes(s!) ? (OBJECTS[t!] ?? comments.get(`marts.${t}`) ?? OBJECTS[`marts.${t}`]) : undefined);
    if (text && !comment) await con.run(`COMMENT ON ${kind} ${id(s!)}.${id(t!)} IS ${q(text)}`);
  }
  for (const { s, t, c } of await read(`SELECT schema_name AS s, table_name AS t, column_name AS c FROM duckdb_columns() WHERE database_name = current_database() AND NOT internal`)) {
    const text = describeColumn(s!, t!, c!);
    if (text) await con.run(`COMMENT ON COLUMN ${id(s!)}.${id(t!)}.${id(c!)} IS ${q(text)}`);
  }
}
