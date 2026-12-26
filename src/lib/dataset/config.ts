/**
 * Dataset config (issue #30, slice 2.0a). Everything that differs from one company's data to
 * the next lives here, not in constants: the countries and their names, and which tree nodes
 * each kind of calendar event can move. Kestrel is the default. A company's own data gets its
 * own config, written next to its column mapping (slice 2.0b).
 */
export interface DatasetCountry {
  /** Short code used in the strategy model and the UI, e.g. "NL". */
  code: string;
  /** The value in the data's country column, e.g. "Netherlands". */
  name: string;
  /** How a sentence names it, when that differs from the name, e.g. "the Netherlands". */
  inSentence?: string;
}

export interface EventKind {
  kind: string;
  label: string;
  /** Tree nodes an event of this kind can move. The why playbook only names it for these. */
  nodes: string[];
}

export interface DatasetConfig {
  id: string;
  label: string;
  currency: "EUR";
  /** Weeks start on Monday (ISO). Kept explicit so a dataset can say so. */
  weekStart: "monday";
  countries: DatasetCountry[];
  eventKinds: EventKind[];
}

export const KESTREL_DATASET: DatasetConfig = {
  id: "kestrel",
  label: "Kestrel Outdoor B.V. (synthetic)",
  currency: "EUR",
  weekStart: "monday",
  countries: [
    { code: "NL", name: "Netherlands", inSentence: "the Netherlands" },
    { code: "BE", name: "Belgium" },
    { code: "DE", name: "Germany" },
  ],
  eventKinds: [
    { kind: "campaign", label: "Campaign", nodes: ["repeat_orders", "placed_orders", "net_revenue", "ordering_customers"] },
    { kind: "programme_pause", label: "Programme pause", nodes: ["reactivated_customers"] },
    { kind: "price_change", label: "Price change", nodes: ["average_order_value", "revenue_per_order", "orders_per_customer", "placed_orders", "net_revenue"] },
  ],
};

/** The active dataset. One place to switch when another company's data is imported. */
export const DATASET: DatasetConfig = KESTREL_DATASET;

export const countryCodes = (d: DatasetConfig = DATASET) => d.countries.map((c) => c.code);
export const countryName = (code: string, d: DatasetConfig = DATASET) => d.countries.find((c) => c.code === code)?.name ?? code;
/** The country as a sentence names it ("the Netherlands"). */
export const countrySentence = (c: DatasetCountry) => c.inSentence ?? c.name;
export const countryCode = (name: string, d: DatasetConfig = DATASET) => d.countries.find((c) => c.name === name)?.code ?? null;
export const kindNodes = (kind: string, d: DatasetConfig = DATASET) => d.eventKinds.find((k) => k.kind === kind)?.nodes ?? [];
