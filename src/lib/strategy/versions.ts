/**
 * Shipped strategy model. One governed default for phase 1; later versions and browser
 * edits use the same StrategyModel shape.
 */
import { DEFAULT_MEASURES } from "./measures";
import type { Goal, Lever, LeverConstraint, StrategyModel, TreeNode } from "./types";

const RANGE = { method: "trailing_weeks" as const, weeks: 8 };

const node = (partial: Omit<TreeNode, "grain" | "normalRange" | "driverOf" | "formula" | "binding"> & Partial<Pick<TreeNode, "binding" | "formula" | "driverOf">>): TreeNode => ({
  grain: "week_country_segment",
  normalRange: RANGE,
  binding: null,
  formula: null,
  driverOf: null,
  ...partial,
});

const nodes: TreeNode[] = [
  node({
    id: "net_revenue",
    label: "Net revenue",
    description: "Placed-order revenue after discounts, in euro. Root of the revenue tree.",
    unit: "eur",
    binding: "revenue_eur",
    formula: { op: "product", children: ["placed_orders", "revenue_per_order"] },
    aliases: ["revenue", "sales"],
    owner: "Commercial lead",
  }),
  node({
    id: "placed_orders",
    label: "Placed orders",
    description: "Orders placed in the week, cancellations excluded.",
    unit: "count",
    binding: "orders",
    formula: { op: "product", children: ["ordering_customers", "orders_per_customer"] },
    owner: "Commercial lead",
  }),
  node({
    id: "revenue_per_order",
    label: "Revenue per order",
    description: "Net revenue divided by placed orders, after counts are aggregated. Distinct from fulfilled average order value.",
    unit: "eur",
    formula: { op: "ratio", children: ["net_revenue", "placed_orders"] },
    owner: "Commercial lead",
  }),
  node({
    id: "ordering_customers",
    label: "Ordering customers",
    description: "Customers with at least one placed order in the week.",
    unit: "count",
    binding: "customers",
    owner: "CRM",
  }),
  node({
    id: "orders_per_customer",
    label: "Orders per customer",
    description: "Placed orders divided by ordering customers.",
    unit: "ratio",
    formula: { op: "ratio", children: ["placed_orders", "ordering_customers"] },
    owner: "CRM",
  }),
  node({
    id: "repeat_orders",
    label: "Repeat orders",
    description: "Placed orders from a customer who already had an earlier placed order.",
    unit: "count",
    binding: "repeat_orders",
    driverOf: "placed_orders",
    owner: "CRM Marketing",
  }),
  node({
    id: "reactivated_customers",
    label: "Reactivated customers",
    description: "Customers whose placed order follows at least 180 days without an order.",
    unit: "count",
    binding: "reactivated_customers",
    driverOf: "ordering_customers",
    owner: "CRM Marketing",
  }),
  node({
    id: "average_order_value",
    label: "Average order value",
    description: "Net revenue divided by fulfilled orders, matching weekly facts.",
    unit: "eur",
    binding: "aov_eur",
    driverOf: "revenue_per_order",
    owner: "Commercial lead",
  }),
];

const goal: Goal = {
  id: "grow_net_revenue",
  label: "Grow net revenue",
  nodeId: "net_revenue",
  target: { kind: "relative", value: 0.1, baseline: "same_weeks_prior_year" },
  startDate: "2026-12-01",
  date: "2027-06-30",
  owner: "Commercial lead",
};

const email = (maxContactsPerMonth: number): LeverConstraint => ({ consentRequired: true, maxContactsPerMonth, priceChangeCapPct: 0 });
const price = (priceChangeCapPct: number): LeverConstraint => ({ consentRequired: false, maxContactsPerMonth: 0, priceChangeCapPct });

/** Planning figures for Kestrel (issue #41, slice 3.1). Invented for the portfolio data, and labelled as such. */
const RATE_CARD = { name: "Kestrel CRM rate card (synthetic planning figure)", date: "2026-12-01" };
const ACCOUNTS = { name: "Kestrel management accounts 2026 (synthetic planning figure)", date: "2026-11-30" };

const levers: Lever[] = [
  {
    id: "winback_email",
    label: "Win-back email",
    actionType: "email_campaign",
    nodeId: "reactivated_customers",
    sideEffects: [],
    costModel: "Cost per send, consent required",
    owner: "CRM Marketing",
    eventIds: ["EVT-BE-WINBACK", "EVT-BE-WINBACK-PAUSE"],
    sizing: { unit: "contacts_per_month", testedSize: 1 },
    cost: { perContactEur: 0.04, fixedEurPerMonth: 400, source: RATE_CARD },
    scope: {
      countries: ["NL", "BE", "DE"],
      constraintsByCountry: { NL: email(2), BE: email(2), DE: email(1) },
      roles: { propose: ["marketer"], approve: ["steward"], simulate: ["analyst"] },
    },
  },
  {
    id: "spring_email",
    label: "Seasonal email campaign",
    actionType: "email_campaign",
    nodeId: "repeat_orders",
    sideEffects: [],
    costModel: "Cost per send, consent required",
    owner: "CRM Marketing",
    eventIds: ["CMP-NL-SPRING-26"],
    sizing: { unit: "contacts_per_month", testedSize: 1 },
    cost: { perContactEur: 0.04, fixedEurPerMonth: 600, source: RATE_CARD },
    scope: {
      countries: ["NL", "BE", "DE"],
      constraintsByCountry: { NL: email(2), BE: email(2), DE: email(1) },
      roles: { propose: ["marketer"], approve: ["steward"], simulate: ["analyst"] },
    },
  },
  {
    id: "price_change",
    label: "Price change",
    actionType: "price_change",
    nodeId: "average_order_value",
    sideEffects: [{ nodeId: "orders_per_customer", direction: "down" }],
    costModel: "Margin effect of the price change",
    owner: "Commercial lead",
    eventIds: ["EVT-DE-PRICE"],
    sizing: { unit: "pct", testedSize: 15 },
    cost: { perContactEur: 0, fixedEurPerMonth: 250, source: RATE_CARD },
    scope: {
      countries: ["NL", "BE", "DE"],
      constraintsByCountry: { NL: price(10), BE: price(10), DE: price(5) },
      roles: { propose: ["steward"], approve: ["steward"], simulate: ["analyst"] },
    },
  },
  {
    // The decoy of the "what next" answer key: its one past use overlapped the Belgian win-back
    // programme, so a naive read credits it with the win-back's reactivations. Its true effect is zero.
    id: "points_promo",
    label: "Loyalty points promotion",
    actionType: "programme",
    nodeId: "repeat_orders",
    sideEffects: [],
    costModel: "Points handed out plus a mailing, consent required",
    owner: "CRM Marketing",
    eventIds: ["EVT-BE-POINTS"],
    sizing: { unit: "contacts_per_month", testedSize: 1 },
    cost: { perContactEur: 0.3, fixedEurPerMonth: 300, source: RATE_CARD },
    scope: {
      countries: ["NL", "BE", "DE"],
      constraintsByCountry: { NL: email(1), BE: email(1), DE: email(1) },
      roles: { propose: ["marketer"], approve: ["steward"], simulate: ["analyst"] },
    },
  },
];

export const S1: StrategyModel = {
  id: "s1-revenue",
  version: "1.0",
  label: "Revenue metric tree",
  description: "Default revenue tree and lever scope for Kestrel Outdoor. Lever editing ships in phase 2.",
  author: "Commercial lead",
  createdAt: "2026-12-21",
  parent: null,
  goal,
  measures: DEFAULT_MEASURES,
  nodes,
  levers,
  economics: { grossMarginPct: 45, source: ACCOUNTS },
};

export const SHIPPED_STRATEGY_VERSIONS: StrategyModel[] = [S1];
export const DEFAULT_STRATEGY = S1;
