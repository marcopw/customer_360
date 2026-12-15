/**
 * The logical model: the entities the platform builds from the sources, independent of how they
 * are stored. It sits between the physical source tables and the business concepts in the ontology.
 */
export interface LogicalEntity {
  id: string;
  label: string;
  description: string;
  key: string;
  attributes: string[];
  relations: { to: string; label: string; cardinality: string }[];
  builtFrom: string[];
  layer: "Staging" | "Core" | "Consumption";
}

export const LOGICAL_ENTITIES: LogicalEntity[] = [
  {
    id: "identity_record",
    label: "Identity record",
    description: "One customer row from one source, standardised: emails lower-cased and de-aliased, phones in one format, names split and title-cased, dates in ISO format.",
    key: "record_key (source + source ID)",
    attributes: ["source", "first_name", "last_name", "email_canonical", "phone", "street", "postcode", "date_of_birth", "consent flags"],
    relations: [
      { to: "match_pair", label: "is compared in", cardinality: "1:n" },
      { to: "golden_profile", label: "resolves to", cardinality: "n:1" },
    ],
    builtFrom: ["crm_contacts", "shop_customers", "loyalty_members", "support_tickets", "esp_subscribers"],
    layer: "Staging",
  },
  {
    id: "match_pair",
    label: "Match pair",
    description: "Two identity records proposed by a blocking rule and scored by the Fellegi-Sunter model. The weight decides whether they join the same cluster.",
    key: "(record_key_a, record_key_b)",
    attributes: ["blocking rules that proposed it", "comparison level per field", "match weight in bits", "match probability"],
    relations: [{ to: "identity_record", label: "compares two", cardinality: "n:2" }],
    builtFrom: ["identity_record"],
    layer: "Core",
  },
  {
    id: "golden_profile",
    label: "Golden profile",
    description: "One real person. Each attribute is chosen from the clustered records by a survivorship rule and keeps its lineage.",
    key: "customer_id (K-00001)",
    attributes: ["name, email, phone, address (with lineage)", "segment, RFM", "lifetime value, churn risk", "email consent", "next best action and the rule behind it"],
    relations: [
      { to: "identity_record", label: "is built from", cardinality: "1:n" },
      { to: "household", label: "belongs to", cardinality: "n:1" },
      { to: "order", label: "placed", cardinality: "1:n" },
      { to: "interaction", label: "has", cardinality: "1:n" },
    ],
    builtFrom: ["identity_record", "shop_orders", "loyalty_members", "support_tickets", "email_events", "web_events"],
    layer: "Core",
  },
  {
    id: "household",
    label: "Household",
    description: "Golden profiles sharing a normalised street and postcode. Used to send one letter per home.",
    key: "household_id (HH-00001)",
    attributes: ["street", "postcode", "member count"],
    relations: [{ to: "golden_profile", label: "contains", cardinality: "1:n" }],
    builtFrom: ["golden_profile"],
    layer: "Core",
  },
  {
    id: "order",
    label: "Order",
    description: "A web, app or store purchase, linked to the golden profile through the shop account that placed it.",
    key: "order_id",
    attributes: ["order date", "channel", "category", "net amount", "status"],
    relations: [{ to: "golden_profile", label: "placed by", cardinality: "n:1" }],
    builtFrom: ["shop_orders"],
    layer: "Core",
  },
  {
    id: "interaction",
    label: "Interaction",
    description: "Every touchpoint on the unified timeline: support tickets, email events and web sessions.",
    key: "(source, event ID)",
    attributes: ["timestamp", "system", "type", "detail"],
    relations: [{ to: "golden_profile", label: "belongs to", cardinality: "n:1" }],
    builtFrom: ["support_tickets", "email_events", "web_events"],
    layer: "Core",
  },
  {
    id: "profile_summary",
    label: "Profile summary",
    description: "A flat row per golden profile that the audience builder, the agent and the evals query. Personal data is masked per role before it leaves the server.",
    key: "customer_id",
    attributes: ["segment", "region", "orders, revenue, lifetime value", "churn risk", "consent", "categories bought", "next best action"],
    relations: [{ to: "golden_profile", label: "summarises", cardinality: "1:1" }],
    builtFrom: ["golden_profile", "household", "order", "interaction"],
    layer: "Consumption",
  },
];
