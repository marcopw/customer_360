/**
 * Data contract (issue #30, slice 2.0b): the minimum a company's data must provide for the
 * co-pilot to work on it. docs/data-contract.md explains it in plain words; this file is the
 * version the importer checks.
 */
export type ContractType = "string" | "date" | "number" | "boolean";

export interface ContractColumn {
  name: string;
  type: ContractType;
  required: boolean;
  description: string;
}

export interface ContractTable {
  table: "orders" | "events" | "campaign_exposures";
  required: boolean;
  key: string[];
  description: string;
  columns: ContractColumn[];
}

export const CONTRACT: ContractTable[] = [
  {
    table: "orders",
    required: true,
    key: ["order_id"],
    description: "One row per order, from the shop or order system.",
    columns: [
      { name: "order_id", type: "string", required: true, description: "Unique order number." },
      { name: "customer_id", type: "string", required: true, description: "The customer's id. One id per real customer (deduplicate first, as this app does for Kestrel). No names, emails or other personal data." },
      { name: "order_date", type: "date", required: true, description: "Date the order was placed." },
      { name: "country", type: "string", required: true, description: "Country of the customer or the shop, as named in the dataset config." },
      { name: "net_amount", type: "number", required: true, description: "Order amount after discount, in euro, without VAT. Counted as revenue only when the order is fulfilled." },
      { name: "status", type: "string", required: true, description: "Order status, mapped to fulfilled, cancelled or returned." },
      { name: "segment", type: "string", required: false, description: "Customer segment, for the mix and rate split. Defaults to one segment." },
      { name: "channel", type: "string", required: false, description: "web, app or store. Defaults to web." },
      { name: "category", type: "string", required: false, description: "Main product category." },
      { name: "items", type: "number", required: false, description: "Number of items. Defaults to 1." },
    ],
  },
  {
    table: "events",
    required: false,
    key: ["event_id"],
    description: "Calendar of things the business did: campaigns, price changes, programme pauses. The why playbook only names causes from this table.",
    columns: [
      { name: "event_id", type: "string", required: true, description: "Unique event id." },
      { name: "name", type: "string", required: true, description: "Short name shown in answers." },
      { name: "kind", type: "string", required: true, description: "One of the event kinds in the dataset config (for example campaign, price_change, programme_pause)." },
      { name: "country", type: "string", required: false, description: "Country code, or empty for all countries." },
      { name: "start_date", type: "date", required: true, description: "First day of the event." },
      { name: "end_date", type: "date", required: false, description: "Last day. Defaults to the start date." },
    ],
  },
  {
    table: "campaign_exposures",
    required: false,
    key: ["campaign_id", "customer_id"],
    description: "Who was sent a campaign and who was held out. Needed for the Tested evidence grade.",
    columns: [
      { name: "campaign_id", type: "string", required: true, description: "The campaign's event_id." },
      { name: "customer_id", type: "string", required: true, description: "The customer's id, as in orders." },
      { name: "holdout", type: "boolean", required: true, description: "True when the customer was held out at random." },
    ],
  },
];

export const ORDER_STATUSES = ["fulfilled", "cancelled", "returned"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
