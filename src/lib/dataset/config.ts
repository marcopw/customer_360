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
  /** Other words a question may use for it, e.g. "dutch". */
  words?: string[];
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
    { code: "NL", name: "Netherlands", inSentence: "the Netherlands", words: ["dutch"] },
    { code: "BE", name: "Belgium", words: ["belgian"] },
    { code: "DE", name: "Germany", words: ["german"] },
  ],
  eventKinds: [
    { kind: "campaign", label: "Campaign", nodes: ["repeat_orders", "placed_orders", "net_revenue", "ordering_customers"] },
    { kind: "programme_pause", label: "Programme pause", nodes: ["reactivated_customers"] },
    { kind: "price_change", label: "Price change", nodes: ["average_order_value", "revenue_per_order", "orders_per_customer", "placed_orders", "net_revenue"] },
    { kind: "promotion", label: "Promotion", nodes: ["repeat_orders", "placed_orders", "net_revenue", "ordering_customers"] },
  ],
};

let active: DatasetConfig = KESTREL_DATASET;

/** The dataset the app was built from. Kestrel unless an import (scripts/import.ts) switched it for its own run. */
export const activeDataset = (): DatasetConfig => active;

/** Runs fn with another dataset active, then restores the previous one. Used by the importer. */
export async function withDataset<T>(d: DatasetConfig, fn: () => Promise<T> | T): Promise<T> {
  const prev = active;
  active = d;
  try {
    return await fn();
  } finally {
    active = prev;
  }
}

/** The default dataset (Kestrel). Prefer activeDataset() in code that may run on imported data. */
export const DATASET: DatasetConfig = KESTREL_DATASET;

export const countryCodes = (d: DatasetConfig = active) => d.countries.map((c) => c.code);
export const countryName = (code: string, d: DatasetConfig = active) => d.countries.find((c) => c.code === code)?.name ?? code;
/** The country as a sentence names it ("the Netherlands"). */
export const countrySentence = (c: DatasetCountry) => c.inSentence ?? c.name;
export const countryCode = (name: string, d: DatasetConfig = active) => d.countries.find((c) => c.name === name)?.code ?? null;
export const kindNodes = (kind: string, d: DatasetConfig = active) => d.eventKinds.find((k) => k.kind === kind)?.nodes ?? [];
