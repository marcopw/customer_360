/**
 * Three shipped ontology versions tell the maturity story:
 *  v1  generated from the warehouse schema (technical names, no business language, no policies)
 *  v2  business glossary added (synonyms, segments, metrics) but with an outdated "active" definition
 *      and no governance policies
 *  v3  curated and governed (corrected definitions, richer vocabulary, PII and consent policies)
 */
import { CATEGORIES, CITIES, COUNTRY_NAMES, PLACE_SYNONYMS, STORES } from "../data/reference";
import { NBA_RULES } from "../profile/nba-rules";
import { ONLINE } from "../profile/order-facts";
import { VIEWS } from "./views";
import type { OntClass, OntMetric, OntPolicy, OntProperty, OntRanking, OntRelation, OntSegment, Ontology } from "./types";

const REGIONS = [...new Set(CITIES.map((c) => c.region))];
const CITY_NAMES = CITIES.map((c) => c.city);
const COUNTRIES = Object.values(COUNTRY_NAMES);
const placeSynonyms = (names: string[]) => Object.fromEntries(names.filter((n) => PLACE_SYNONYMS[n]).map((n) => [n, PLACE_SYNONYMS[n]]));

const classes: OntClass[] = [
  { id: "customer", label: "Customer", synonyms: ["customers", "clients", "shoppers", "people", "buyers"], description: "A real person, resolved from one or more source records into a golden profile.", owner: "Customer Data Platform team", sourceTables: ["golden_profiles"] },
  { id: "order", label: "Order", synonyms: ["orders", "purchases", "transactions"], description: "A web, app or in-store purchase.", owner: "E-commerce", sourceTables: ["shop_orders"] },
  { id: "product_category", label: "Product category", synonyms: ["category", "categories", "products"], description: "Merchandise category of an order line.", owner: "Merchandising", sourceTables: ["shop_orders.category"] },
  { id: "support_ticket", label: "Support ticket", synonyms: ["ticket", "tickets", "complaints", "cases"], description: "A customer service contact.", owner: "Customer Service", sourceTables: ["support_tickets"] },
  { id: "email_engagement", label: "Email engagement", synonyms: ["email campaigns", "newsletter", "campaigns"], description: "Sends, opens and clicks of marketing emails.", owner: "CRM Marketing", sourceTables: ["email_events"] },
  { id: "loyalty_membership", label: "Loyalty membership", synonyms: ["loyalty", "loyalty members", "loyalty programme", "rewards", "members"], description: "Kestrel Rewards card and tier.", owner: "Retail Operations", sourceTables: ["loyalty_members"] },
  { id: "web_session", label: "Web session", synonyms: ["visits", "sessions", "browsing"], description: "A visit to the website or app.", owner: "Digital Product", sourceTables: ["web_events"] },
  { id: "source_record", label: "Source record", synonyms: ["source records", "records", "duplicates"], description: "A customer row in one operational system before resolution.", owner: "Customer Data Platform team", sourceTables: ["crm_contacts", "shop_customers", "loyalty_members", "support_tickets", "esp_subscribers"] },
  { id: "household", label: "Household", synonyms: ["households", "home"], description: "Profiles sharing a street address and postcode.", owner: "Customer Data Platform team", sourceTables: ["golden_profiles"] },
];

const CATEGORY_SYNONYMS: Record<string, string[]> = {
  tents: ["tents", "tent", "shelters"],
  footwear: ["boots", "hiking boots", "footwear", "shoes"],
  jackets: ["jackets", "waterproofs", "waterproof jackets"],
  packs: ["rucksacks", "backpacks", "packs"],
  sleep: ["sleeping bags", "sleeping mats"],
  climbing: ["climbing gear", "climbing"],
  cycling: ["bikes", "cycling"],
  cooking: ["stoves", "camp cooking"],
  kids: ["kids gear", "kids"],
  accessories: ["accessories"],
};

const p = (x: Omit<OntProperty, "filterable" | "groupable"> & Partial<Pick<OntProperty, "filterable" | "groupable">>): OntProperty => ({ filterable: true, groupable: false, ...x });

const properties: OntProperty[] = [
  p({ id: "customer_id", classId: "customer", label: "Customer ID", synonyms: ["customer id", "id"], description: "Golden profile identifier (K-xxxxx).", binding: "id", datatype: "string", pii: "none", filterable: false }),
  p({ id: "full_name", classId: "customer", label: "Name", synonyms: ["name", "names", "full name"], description: "Survived first and last name.", binding: "name", datatype: "string", pii: "pii", filterable: false }),
  p({ id: "email_address", classId: "customer", label: "Email address", synonyms: ["email", "email address", "email addresses", "emails", "e-mail"], description: "Survived contact email.", binding: "email", datatype: "string", pii: "pii", filterable: false }),
  p({ id: "phone_number", classId: "customer", label: "Phone number", synonyms: ["phone", "phone number", "phone numbers", "mobile", "mobile number", "telephone"], description: "Survived mobile number in E.164.", binding: "phone", datatype: "string", pii: "pii", filterable: false }),
  p({ id: "postcode", classId: "customer", label: "Postcode", synonyms: ["postcode", "address", "addresses", "home address"], description: "Survived postcode.", binding: "postcode", datatype: "string", pii: "pii", filterable: false }),
  p({ id: "city", classId: "customer", label: "City", synonyms: ["city", "cities", "town", "location"], description: "City of the survived address.", binding: "city", datatype: "enum", pii: "none", groupable: true, values: CITY_NAMES, valueSynonyms: placeSynonyms(CITY_NAMES) }),
  p({ id: "country", classId: "customer", label: "Country", synonyms: ["country", "countries"], description: "Country of the survived address (Netherlands, Belgium or Germany).", binding: "country", datatype: "enum", pii: "none", groupable: true, values: COUNTRIES, valueSynonyms: placeSynonyms(COUNTRIES) }),
  p({
    id: "region",
    classId: "customer",
    label: "Region",
    synonyms: ["region", "regions", "province", "provinces", "state", "area"],
    description: "Province (Netherlands, Belgium) or federal state (Germany).",
    binding: "region",
    datatype: "enum",
    pii: "none",
    groupable: true,
    values: REGIONS,
    valueSynonyms: placeSynonyms(REGIONS),
  }),
  p({ id: "lifecycle_segment", classId: "customer", label: "Lifecycle segment", synonyms: ["segment", "segments", "lifecycle stage"], description: "RFM lifecycle segment computed by the profile layer.", binding: "segment", datatype: "enum", pii: "none", groupable: true, values: ["Champion", "Loyal", "New", "Promising", "At risk", "Lapsed", "Prospect"] }),
  p({ id: "next_best_action", classId: "customer", label: "Next best action rule", synonyms: ["next best action", "next best action rule"], description: `The one campaign or action each customer is due, chosen by fixed rules. ${NBA_RULES.map((r) => `${r.id} = ${r.label}`).join(", ")}.`, binding: "nbaRule", datatype: "enum", pii: "none", values: NBA_RULES.map((r) => r.id) }),
  p({ id: "age", classId: "customer", label: "Age", synonyms: ["age", "aged", "years old"], description: "Age from the survived date of birth.", binding: "age", datatype: "number", pii: "sensitive" }),
  p({ id: "recency_days", classId: "customer", label: "Days since last order", synonyms: ["days since last order", "recency"], description: "Days between the last order and the as-of date.", binding: "recencyDays", datatype: "number", pii: "none" }),
  p({ id: "lifetime_value", classId: "customer", label: "Lifetime value", synonyms: ["lifetime value", "clv", "ltv", "customer lifetime value", "value"], description: "Historical net revenue plus predicted 12-month value, in euro.", binding: "clv", datatype: "number", pii: "none" }),
  p({ id: "churn_risk", classId: "customer", label: "Churn risk", synonyms: ["churn risk", "risk of churn", "churn probability", "likelihood to churn"], description: "Probability of no order in the next 12 months.", binding: "churnRisk", datatype: "number", pii: "none" }),
  p({ id: "email_consent", classId: "customer", label: "Email consent", synonyms: ["email consent", "opt-in", "consent"], description: "Provable email marketing consent from the email platform.", binding: "emailConsent", datatype: "boolean", pii: "none", groupable: true }),
  p({ id: "household_size", classId: "household", label: "Household size", synonyms: ["household size"], description: "Profiles at the same address.", binding: "householdSize", datatype: "number", pii: "none" }),
  p({ id: "order_count", classId: "order", label: "Number of orders", synonyms: ["orders", "order count", "number of orders", "purchases"], description: "Orders placed, excluding cancellations.", binding: "orders", datatype: "number", pii: "none" }),
  p({ id: "fulfilled_order_count", classId: "order", label: "Fulfilled orders per customer", synonyms: ["fulfilled orders per customer"], description: "Orders delivered and not returned, per customer.", binding: "fulfilledOrders", datatype: "number", pii: "none" }),
  p({ id: "returned_order_count", classId: "order", label: "Returned orders per customer", synonyms: ["returned orders per customer"], description: "Orders with status returned, per customer. Cancelled orders are not counted.", binding: "returns", datatype: "number", pii: "none" }),
  p({ id: "customer_revenue", classId: "order", label: "Net revenue per customer", synonyms: ["spend", "amount spent", "revenue per customer"], description: "Fulfilled order value minus discounts, in euro.", binding: "revenue", datatype: "number", pii: "none" }),
  p({
    id: "categories_bought",
    classId: "product_category",
    label: "Categories bought",
    synonyms: ["bought", "purchased", "categories bought"],
    description: "Product categories with at least one fulfilled order.",
    binding: "categories",
    datatype: "list",
    pii: "none",
    values: CATEGORIES.map((c) => c.id),
    valueSynonyms: CATEGORY_SYNONYMS,
  }),
  // ---- order grain: properties of one order, read from the order facts mart ----
  p({ id: "order_channel", classId: "order", label: "Channel", synonyms: ["channel", "channels", "sales channel", "sales channels"], description: "Where the order was placed: web, app or store.", binding: "order.channel", datatype: "enum", pii: "none", groupable: true, values: ["web", "app", "store"], valueSynonyms: { web: ["website", "webshop", "online shop", "web shop"], app: ["mobile app", "the app"], store: ["in-store", "in store", "physical stores", "retail stores"] } }),
  p({
    id: "order_store",
    classId: "order",
    label: "Store",
    synonyms: ["store", "stores", "shop", "shops", "branch", "branches"],
    description: `Store of an in-store order, by store name. Web and app orders have no store and group as "${ONLINE}"; they never count as a store.`,
    binding: "order.storeName",
    datatype: "enum",
    pii: "none",
    groupable: true,
    values: [...STORES.map((s) => s.name), ONLINE],
  }),
  p({ id: "order_category", classId: "order", label: "Order category", synonyms: ["order category", "product category", "product categories", "category", "categories"], description: "Merchandise category of the order line.", binding: "order.category", datatype: "enum", pii: "none", groupable: true, values: CATEGORIES.map((c) => c.id), valueSynonyms: CATEGORY_SYNONYMS }),
  p({ id: "order_status", classId: "order", label: "Order status", synonyms: ["order status", "status"], description: "fulfilled, returned or cancelled. Order counts leave out cancelled orders unless a question asks for them.", binding: "order.status", datatype: "enum", pii: "none", groupable: true, values: ["fulfilled", "returned", "cancelled"], valueSynonyms: { cancelled: ["canceled"] } }),
  p({ id: "order_date", classId: "order", label: "Order date", synonyms: ["order date"], description: "Date the order was placed. Used through a period (last month, this year), never as a free-text filter.", binding: "order.orderDate", datatype: "date", pii: "none", filterable: false }),
  p({ id: "order_month", classId: "order", label: "Order month", synonyms: ["month", "months", "monthly", "calendar month"], description: "Calendar month of the order date, labelled YYYY-MM. Group by it for a monthly series; months without orders show 0. Limit it with a period, never with a free-text filter.", binding: "order.orderMonth", datatype: "string", pii: "none", groupable: true, filterable: false, ordered: true }),
  p({ id: "order_net_revenue", classId: "order", label: "Order net revenue", synonyms: ["order value"], description: "total_eur - discount_eur for a fulfilled order, else 0.", binding: "order.netEur", datatype: "number", pii: "none", filterable: false }),
  p({ id: "order_is_fulfilled", classId: "order", label: "Fulfilled (1/0)", synonyms: [], description: "1 for a fulfilled order, else 0.", binding: "order.isFulfilled", datatype: "number", pii: "none", filterable: false }),
  p({ id: "order_is_returned", classId: "order", label: "Returned (1/0)", synonyms: [], description: "1 for a returned order, else 0.", binding: "order.isReturned", datatype: "number", pii: "none", filterable: false }),
  p({ id: "order_is_placed", classId: "order", label: "Placed (1/0)", synonyms: [], description: "1 unless cancelled.", binding: "order.isPlaced", datatype: "number", pii: "none", filterable: false }),
  p({ id: "top_category", classId: "product_category", label: "Favourite category", synonyms: ["favourite category", "top category"], description: "Category with the highest spend.", binding: "topCategory", datatype: "enum", pii: "none", groupable: true, values: CATEGORIES.map((c) => c.id) }),
  p({ id: "loyalty_tier", classId: "loyalty_membership", label: "Loyalty tier", synonyms: ["loyalty tier", "tier"], description: "Kestrel Rewards tier.", binding: "loyaltyTier", datatype: "enum", pii: "none", groupable: true, values: ["Gold", "Silver", "Bronze"], ordered: true }),
  p({ id: "ticket_count", classId: "support_ticket", label: "Support tickets", synonyms: ["number of tickets"], description: "Tickets raised by the customer.", binding: "tickets", datatype: "number", pii: "none" }),
  p({ id: "avg_csat", classId: "support_ticket", label: "CSAT", synonyms: ["csat", "satisfaction"], description: "Average satisfaction score (1 to 5) across rated tickets.", binding: "avgCsat", datatype: "number", pii: "none" }),
  p({ id: "emails_sent", classId: "email_engagement", label: "Emails sent", synonyms: ["emails sent"], description: "Campaign emails delivered.", binding: "emailSent", datatype: "number", pii: "none" }),
  p({ id: "emails_opened", classId: "email_engagement", label: "Emails opened", synonyms: ["emails opened"], description: "Campaign emails opened.", binding: "emailOpens", datatype: "number", pii: "none" }),
  p({ id: "recent_sessions", classId: "web_session", label: "Sessions in last 30 days", synonyms: ["recent visits", "sessions in the last 30 days"], description: "Website and app visits in the last 30 days.", binding: "sessions30d", datatype: "number", pii: "none" }),
  p({ id: "source_record_count", classId: "source_record", label: "Source records", synonyms: ["number of source records"], description: "Operational records merged into the profile.", binding: "records", datatype: "number", pii: "none" }),
];

const relations: OntRelation[] = [
  { id: "customer_places_order", from: "customer", to: "order", label: "places", synonyms: ["placed", "ordered"], cardinality: "1:n" },
  { id: "order_contains_category", from: "order", to: "product_category", label: "contains", synonyms: [], cardinality: "n:n" },
  { id: "customer_raises_ticket", from: "customer", to: "support_ticket", label: "raises", synonyms: ["raised", "logged", "opened"], cardinality: "1:n" },
  { id: "customer_receives_email", from: "customer", to: "email_engagement", label: "receives", synonyms: ["received"], cardinality: "1:n" },
  { id: "customer_holds_membership", from: "customer", to: "loyalty_membership", label: "holds", synonyms: [], cardinality: "1:1" },
  { id: "customer_has_session", from: "customer", to: "web_session", label: "visits", synonyms: ["visited"], cardinality: "1:n" },
  { id: "customer_resolved_from", from: "customer", to: "source_record", label: "resolved from", synonyms: ["merged from"], cardinality: "1:n" },
  { id: "customer_in_household", from: "customer", to: "household", label: "lives in", synonyms: [], cardinality: "n:1" },
];

const metrics: OntMetric[] = [
  { id: "customer_count", label: "Number of customers", synonyms: ["number of customers", "customer count"], description: "Distinct golden profiles.", calc: { kind: "count" }, unit: "count" },
  { id: "total_revenue", label: "Total revenue", synonyms: ["revenue", "total revenue", "sales", "total sales", "turnover"], description: "Sum of fulfilled order value net of discounts.", calc: { kind: "sum", property: "customer_revenue" }, unit: "eur", orderGrain: { metric: "order_revenue" } },
  { id: "average_order_value", label: "Average order value", synonyms: ["average order value", "aov", "average basket", "basket size"], description: "Net revenue divided by fulfilled orders.", calc: { kind: "ratio", numerator: "customer_revenue", denominator: "fulfilled_order_count" }, unit: "eur", orderGrain: { metric: "order_average_value" } },
  { id: "orders_placed", label: "Orders placed", synonyms: ["orders", "orders placed", "number of orders", "purchases", "order volume"], description: "Total orders across customers, excluding cancelled orders (returned orders count). Same population as each profile's order count.", calc: { kind: "sum", property: "order_count" }, unit: "count", orderGrain: { metric: "orders" } },
  { id: "average_orders", label: "Average orders per customer", synonyms: ["average orders per customer", "average number of orders per customer", "average number of orders", "orders per customer", "mean orders per customer"], description: "Orders placed divided by customers. Every customer counts, also those who never ordered; cancelled orders do not.", calc: { kind: "avg", property: "order_count" }, unit: "number" },
  { id: "fulfilled_orders", label: "Fulfilled orders", synonyms: ["fulfilled orders", "delivered orders"], description: "Total orders with status fulfilled: delivered and not returned.", calc: { kind: "sum", property: "fulfilled_order_count" }, unit: "count", orderGrain: { metric: "orders", status: "fulfilled" } },
  { id: "returned_orders", label: "Returned orders", synonyms: ["returned orders", "returns", "orders returned", "orders were returned", "orders have been returned"], description: "Total orders with status returned.", calc: { kind: "sum", property: "returned_order_count" }, unit: "count", orderGrain: { metric: "orders", status: "returned" } },
  {
    id: "return_rate",
    label: "Return rate",
    synonyms: ["return rate", "returns rate", "rate of returns", "share of orders returned", "percentage of orders returned", "percentage of orders were returned", "percentage of orders that were returned"],
    description: "Returned orders divided by orders placed. Cancelled orders are excluded from both sides; a return is an order with status returned. No answer when there are no orders.",
    calc: { kind: "ratio", numerator: "returned_order_count", denominator: "order_count" },
    unit: "pct",
    orderGrain: { metric: "order_return_rate" },
  },
  // ---- order grain: computed over order facts, used for period, channel, store, category and status questions ----
  { id: "order_revenue", label: "Order revenue", synonyms: ["order revenue", "order line revenue"], description: "Net revenue of fulfilled orders (total minus discount) on the order grain. Equals Total revenue when no period, channel, store, category or status narrows it.", calc: { kind: "sum", property: "order_net_revenue" }, unit: "eur" },
  { id: "orders", label: "Orders", synonyms: [], description: "Number of orders on the order grain. Cancelled orders are left out unless the plan filters on order status.", calc: { kind: "count", grain: "order" }, unit: "count" },
  { id: "order_average_value", label: "Average order value (orders)", synonyms: [], description: "Order revenue divided by fulfilled orders, on the order grain.", calc: { kind: "ratio", numerator: "order_net_revenue", denominator: "order_is_fulfilled" }, unit: "eur" },
  { id: "order_return_rate", label: "Return rate (orders)", synonyms: [], description: "Returned orders divided by orders placed (cancelled excluded), on the order grain.", calc: { kind: "ratio", numerator: "order_is_returned", denominator: "order_is_placed" }, unit: "pct" },
  { id: "average_clv", label: "Average lifetime value", synonyms: ["average lifetime value", "average customer lifetime value", "average clv", "avg clv"], description: "Mean customer lifetime value.", calc: { kind: "avg", property: "lifetime_value" }, unit: "eur" },
  { id: "median_clv", label: "Median lifetime value", synonyms: ["median lifetime value", "median customer lifetime value", "median clv", "median ltv"], description: "Middle customer lifetime value after sorting ascending; for an even count, the mean of the two middle values. Not additive: it has no share of a total.", calc: { kind: "median", property: "lifetime_value" }, unit: "eur" },
  { id: "average_churn_risk", label: "Average churn risk", synonyms: ["average churn risk"], description: "Mean churn probability.", calc: { kind: "avg", property: "churn_risk" }, unit: "pct" },
  { id: "tickets_raised", label: "Support tickets raised", synonyms: ["support tickets", "tickets raised", "ticket volume"], description: "Total tickets across customers.", calc: { kind: "sum", property: "ticket_count" }, unit: "count", viewGrain: { view: "support_tickets" } },
  { id: "average_csat", label: "Average CSAT", synonyms: ["average csat", "average csat score", "csat score", "customer satisfaction", "satisfaction score"], description: "Mean of customer-level CSAT for customers with rated tickets.", calc: { kind: "avg", property: "avg_csat" }, unit: "score" },
  { id: "email_open_rate", label: "Email open rate", synonyms: ["email open rate", "open rate"], description: "Opens divided by sends.", calc: { kind: "ratio", numerator: "emails_opened", denominator: "emails_sent" }, unit: "pct", viewGrain: { view: "email_events", count: { column: "event_type", value: "open" }, per: { column: "event_type", value: "sent" } } },
  { id: "records_per_customer", label: "Source records per customer", synonyms: ["source records per customer", "records per customer", "duplication rate", "average number of source records per customer", "average number of source records"], description: "Average operational records merged into each golden profile.", calc: { kind: "avg", property: "source_record_count" }, unit: "number" },
];

const segment = (id: string, label: string, synonyms: string[], definition: string, conditions: OntSegment["conditions"]): OntSegment => ({ id, label, synonyms, definition, conditions });

const segments: OntSegment[] = [
  segment("champions", "Champions", ["champion", "champion customers", "vip", "vips", "vip customers"], "Ordered in the last 90 days with 6 or more orders.", [{ property: "lifecycle_segment", op: "=", value: "Champion" }]),
  segment("loyal", "Loyal customers", ["loyal", "regulars"], "Ordered in the last 180 days with 3 or more orders (not Champions).", [{ property: "lifecycle_segment", op: "=", value: "Loyal" }]),
  segment("new", "New customers", ["new", "first-time buyers", "newcomers"], "First order in the last 90 days, at most 2 orders.", [{ property: "lifecycle_segment", op: "=", value: "New" }]),
  segment("promising", "Promising", ["promising"], "Recent but infrequent buyers.", [{ property: "lifecycle_segment", op: "=", value: "Promising" }]),
  segment("at_risk", "At risk", ["at risk", "at risk of churning", "at-risk", "slipping"], "Last order 181 to 365 days ago with 2 or more orders.", [{ property: "lifecycle_segment", op: "=", value: "At risk" }]),
  segment("lapsed", "Lapsed", ["lapsed", "churned", "dormant", "lost customers"], "No order for more than 365 days.", [{ property: "lifecycle_segment", op: "=", value: "Lapsed" }]),
  segment("prospects", "Prospects", ["prospect", "never ordered", "have never ordered", "non-buyers"], "Known contacts with no order.", [{ property: "lifecycle_segment", op: "=", value: "Prospect" }]),
  segment("active", "Active customers", ["active", "active buyers"], "At least one order in the last 365 days.", [
    { property: "recency_days", op: "<=", value: 365 },
    { property: "order_count", op: ">=", value: 1 },
  ]),
  segment("emailable", "Emailable", ["can we email", "we can email", "email audience", "email list", "contactable by email"], "Provable email consent.", [{ property: "email_consent", op: "=", value: true }]),
  segment("high_value", "High value", ["high-value", "big spenders"], "Lifetime value of € 1.500 or more.", [{ property: "lifetime_value", op: ">=", value: 1500 }]),
  segment("opened_email", "Opened an email", ["opened an email", "have opened an email", "ever opened an email", "opened one of our emails", "opened any email", "email openers"], "Opened one or more marketing emails, at any time.", [{ property: "emails_opened", op: ">=", value: 1 }]),
  segment("contacted_support", "Contacted support", ["raised a support ticket", "contacted support", "have contacted support"], "One or more support tickets.", [{ property: "ticket_count", op: ">=", value: 1 }]),
];

/**
 * Campaign audiences: who each campaign in the next best action catalogue is for. The rule decides
 * who gets it; the lifecycle stage ties the campaign to its segment, so "welcome offer" means
 * Prospects in Ask, in the audience builder and over MCP, and nobody has to guess (ADR 0034).
 */
const CAMPAIGNS: Record<string, { stage?: string; synonyms: string[] }> = {
  R1: { synonyms: ["service recovery call"] },
  R2: { stage: "Champion", synonyms: ["early access", "early access offer"] },
  R3: { stage: "Loyal", synonyms: ["tier upgrade nudge", "loyalty tier upgrade"] },
  R4: { stage: "Loyal", synonyms: ["loyalty invitation", "loyalty programme invite"] },
  R5: { stage: "At risk", synonyms: ["win-back offer", "personal win-back offer"] },
  R6: { stage: "At risk", synonyms: ["win-back content"] },
  R7: { stage: "Lapsed", synonyms: ["reactivation journey", "reactivation offer", "reactivation campaign"] },
  R8: { stage: "New", synonyms: ["onboarding series", "onboarding campaign", "onboarding emails"] },
  R9: { stage: "Prospect", synonyms: ["abandoned basket reminder", "basket reminder", "abandoned cart", "abandoned cart reminder"] },
  R10: { stage: "Prospect", synonyms: ["welcome campaign", "welcome email", "welcome discount", "first order offer"] },
  R11: { stage: "Promising", synonyms: ["cross sell", "cross-sell offer", "cross-sell campaign"] },
};

const campaignAudiences: OntSegment[] = NBA_RULES.map((r) => {
  const { stage, synonyms } = CAMPAIGNS[r.id];
  return {
    ...segment(`campaign_${r.label.toLowerCase().replace(/[^a-z]+/g, "_")}`, r.label, synonyms, `${r.when}.`, [
      ...(stage ? [{ property: "lifecycle_segment", op: "=" as const, value: stage }] : []),
      { property: "next_best_action", op: "=", value: r.id },
    ]),
    campaign: r.id,
  };
});

const rankings: OntRanking[] = [
  { id: "most_valuable", label: "Most valuable customers", synonyms: ["best customers", "most valuable customers"], description: "Ranked by lifetime value.", property: "lifetime_value", order: "desc", defaultLimit: 10 },
  // a customer who never ordered is a prospect, not a customer of little value (ADR 0041)
  { id: "least_valuable", label: "Least valuable customers", synonyms: ["lowest value customers", "worst customers"], description: "Ranked by lifetime value, lowest first, among customers who have ordered.", property: "lifetime_value", order: "asc", defaultLimit: 10, conditions: [{ property: "order_count", op: ">=", value: 1 }] },
  { id: "most_at_risk", label: "Highest churn risk", synonyms: ["highest churn risk", "most likely to churn"], description: "Ranked by churn probability.", property: "churn_risk", order: "desc", defaultLimit: 10 },
];

const policies: OntPolicy[] = [
  { id: "mask_pii", label: "Mask personal data", description: "Names, emails, phone numbers, postcodes and ages are masked for analysts and marketers. Data stewards see full values.", kind: "mask_pii", roles: ["analyst", "marketer"] },
  { id: "consent_for_activation", label: "Consent required for activation", description: "Audiences built for email activation only include customers with provable email consent.", kind: "consent_for_activation", roles: ["analyst", "marketer", "steward"] },
  { id: "min_group_size", label: "Minimum group size", description: "Breakdowns hide groups smaller than 5 customers to prevent re-identification.", kind: "min_group_size", roles: ["analyst", "marketer"], params: { k: 5 } },
];

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

export const V3: Ontology = {
  id: "v3-governed",
  version: "3.0",
  label: "Level 3 · Governed ontology",
  description: "Definitions reviewed with Marketing and Legal: corrected 'active', richer vocabulary, multi-hop category relation, PII and consent policies.",
  author: "Customer Data Platform team",
  createdAt: "2026-11-28",
  parent: "v2-glossary",
  classes,
  properties,
  relations,
  metrics,
  segments: [...segments, ...campaignAudiences],
  rankings,
  policies,
  views: VIEWS,
};

function deriveV2(): Ontology {
  const o = clone(V3);
  o.id = "v2-glossary";
  o.version = "2.0";
  o.label = "Level 2 · Business glossary";
  o.description = "Glossary imported from the marketing dashboard: segments, metrics and synonyms, but no governance and an outdated 'active' definition.";
  o.createdAt = "2026-10-14";
  o.parent = "v1-schema";
  o.policies = [];
  o.rankings = o.rankings.filter((r) => r.id === "most_at_risk");
  o.relations = o.relations.filter((r) => r.id !== "order_contains_category");
  o.segments = o.segments.filter((s) => s.id !== "emailable" && s.id !== "opened_email" && !s.campaign);
  o.properties = o.properties.filter((x) => x.id !== "next_best_action");
  const drop = new Set(["vip", "vips", "vip customers", "dormant", "lost customers", "big spenders"]);
  for (const s of o.segments) s.synonyms = s.synonyms.filter((x) => !drop.has(x));
  const active = o.segments.find((s) => s.id === "active")!;
  active.conditions[0].value = 90;
  active.definition = "At least one order in the last 90 days (from the 2023 trading dashboard).";
  for (const prop of o.properties) if (prop.id === "region") prop.valueSynonyms = {};
  return o;
}

function deriveV1(): Ontology {
  const keepProps: Record<string, string> = {
    customer_id: "customer_id",
    full_name: "name",
    email_address: "email",
    phone_number: "phone",
    city: "city",
    lifecycle_segment: "segment",
    order_count: "orders",
    customer_revenue: "revenue",
    lifetime_value: "clv",
    loyalty_tier: "loyalty_tier",
    ticket_count: "tickets",
    recency_days: "recency_days",
  };
  const o = clone(V3);
  o.id = "v1-schema";
  o.version = "1.0";
  o.label = "Level 1 · Raw schema";
  o.description = "Generated automatically from warehouse table and column names. No business vocabulary, no definitions, no policies.";
  o.createdAt = "2026-09-02";
  o.parent = null;
  o.classes = o.classes
    .filter((c) => ["customer", "order", "support_ticket", "loyalty_membership"].includes(c.id))
    .map((c) => ({ ...c, synonyms: c.id === "customer" ? ["customers"] : [c.id + "s"], description: `Table ${c.sourceTables.join(", ")}` }));
  o.properties = o.properties
    .filter((x) => x.id in keepProps)
    .map((x) => ({ ...x, label: keepProps[x.id], synonyms: [keepProps[x.id]], valueSynonyms: {}, description: `Column ${x.binding}` }));
  o.relations = o.relations.filter((r) => r.id === "customer_places_order").map((r) => ({ ...r, synonyms: [] }));
  o.metrics = o.metrics.filter((m) => ["customer_count", "total_revenue"].includes(m.id)).map((m) => ({ ...m, synonyms: m.id === "total_revenue" ? ["revenue"] : [] }));
  o.segments = [];
  o.rankings = [];
  o.policies = [];
  return o;
}

export const V2 = deriveV2();
export const V1 = deriveV1();
export const SHIPPED_VERSIONS: Ontology[] = [V1, V2, V3];
export const DEFAULT_ONTOLOGY = V3;
