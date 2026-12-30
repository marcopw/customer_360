/**
 * CSV import with column mapping (issue #30, slice 2.0b). Reads a company's own files, maps
 * their column names to the data contract, runs the consistency checks and returns the same
 * order facts, event calendar and feed volume the Kestrel pipeline produces. Nothing here
 * knows about Kestrel: countries, event kinds and status words come from the import config.
 */
import type { CampaignExposure } from "../profile/weekly-facts";
import { markHistory, type OrderFact } from "../profile/order-facts";
import type { SourceDailyVolume } from "../data/causal";
import { CONTRACT, ORDER_STATUSES, type ContractTable, type OrderStatus } from "./contract";
import type { DatasetConfig, DatasetCountry, EventKind } from "./config";
import type { Economics, Lever } from "../strategy/types";

export interface CsvOptions {
  delimiter?: string;
  /** "," for amounts like 12,50. */
  decimal?: "." | ",";
  dateFormat?: "YYYY-MM-DD" | "DD-MM-YYYY" | "MM/DD/YYYY" | "DD/MM/YYYY";
}

export interface TableMapping {
  file: string;
  /** Contract column → the company's column name. */
  columns: Record<string, string>;
}

export interface ImportConfig {
  id: string;
  label: string;
  /** Last day of data to use. Later rows are reported and left out. */
  asOf: string;
  csv?: CsvOptions;
  countries: DatasetCountry[];
  eventKinds?: EventKind[];
  tables: {
    orders: TableMapping & { status: Record<OrderStatus, string[]> };
    events?: TableMapping;
    campaign_exposures?: TableMapping & { holdoutValues?: string[] };
  };
  /**
   * The company's own levers, in the strategy model's shape (issue #41: an options memo without
   * code changes). Their countries and event ids are this dataset's. Left out, there is nothing to weigh.
   */
  levers?: Lever[];
  /** The company's gross margin, so an option can be set against its cost. Left out, no memo. */
  economics?: Economics;
}

export interface ImportCheck {
  id: string;
  table: string;
  label: string;
  severity: "error" | "warning";
  passed: boolean;
  /** Rows or items that failed. */
  count: number;
  examples: string[];
}

export interface ImportResult {
  config: ImportConfig;
  dataset: DatasetConfig;
  orders: OrderFact[];
  calendar: { event_id: string; name: string; kind: string; country: string | null; start_date: string; end_date: string; detail: string }[];
  exposures: CampaignExposure[];
  volume: SourceDailyVolume[];
  checks: ImportCheck[];
  /** False when an error check failed: the data cannot be used. */
  ok: boolean;
  rows: { read: number; used: number };
}

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((v) => v !== "")) rows.push(row);
  return rows;
}

export function parseDate(v: string, format: CsvOptions["dateFormat"] = "YYYY-MM-DD"): string | null {
  const s = v.trim();
  let y: string, m: string, d: string;
  const parts = s.slice(0, 10).split(/[-/.]/);
  if (parts.length !== 3) return null;
  if (format === "YYYY-MM-DD") [y, m, d] = parts;
  else if (format === "MM/DD/YYYY") [m, d, y] = parts;
  else [d, m, y] = parts;
  if (!/^\d{4}$/.test(y) || !/^\d{1,2}$/.test(m) || !/^\d{1,2}$/.test(d)) return null;
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso ? null : iso;
}

export function parseNumber(v: string, decimal: "." | "," = "."): number | null {
  let s = v.trim().replace(/[€\s]/g, "");
  if (s === "") return null;
  s = decimal === "," ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

class Checks {
  list: ImportCheck[] = [];
  add(id: string, table: string, label: string, severity: ImportCheck["severity"], failed: string[]) {
    this.list.push({ id, table, label, severity, passed: failed.length === 0, count: failed.length, examples: failed.slice(0, 5) });
  }
}

/** Reads one mapped table: header check, then rows as contract-named records. */
function readTable(spec: ContractTable, mapping: TableMapping, text: string, csv: CsvOptions, checks: Checks): Record<string, string>[] | null {
  const rows = parseCsv(text, csv.delimiter ?? ",");
  const header = (rows[0] ?? []).map((h) => h.trim());
  const missing: string[] = [];
  for (const col of spec.columns) {
    const source = mapping.columns[col.name];
    if (!source) {
      if (col.required) missing.push(`${col.name} is not mapped`);
    } else if (!header.includes(source)) missing.push(`${col.name} is mapped to "${source}", which is not in the file's header`);
  }
  checks.add(`${spec.table}.columns`, spec.table, "Required columns are mapped and present", "error", missing);
  if (missing.length) return null;
  const index = Object.fromEntries(Object.entries(mapping.columns).map(([k, v]) => [k, header.indexOf(v)]));
  return rows.slice(1).map((r) => Object.fromEntries(Object.entries(index).map(([k, i]) => [k, i >= 0 ? (r[i] ?? "").trim() : ""])));
}

/** Maps, checks and converts. `files` holds each mapped file's text by file name. */
export function importDataset(config: ImportConfig, files: Record<string, string>): ImportResult {
  const csv = config.csv ?? {};
  const checks = new Checks();
  const dataset: DatasetConfig = { id: config.id, label: config.label, currency: "EUR", weekStart: "monday", countries: config.countries, eventKinds: config.eventKinds ?? [] };
  const spec = (t: ContractTable["table"]) => CONTRACT.find((c) => c.table === t)!;
  const empty = (): ImportResult => ({ config, dataset, orders: [], calendar: [], exposures: [], volume: [], checks: checks.list, ok: false, rows: { read: 0, used: 0 } });

  // Orders
  const om = config.tables.orders;
  const text = files[om.file];
  if (text == null) {
    checks.add("orders.file", "orders", "The orders file can be read", "error", [`${om.file} not found`]);
    return empty();
  }
  const raw = readTable(spec("orders"), om, text, csv, checks);
  if (!raw) return empty();

  const statusOf = new Map<string, OrderStatus>();
  for (const s of ORDER_STATUSES) for (const word of om.status[s] ?? []) statusOf.set(word.toLowerCase(), s);
  const countryNames = new Set(config.countries.map((c) => c.name));
  const bad = { date: [] as string[], amount: [] as string[], negative: [] as string[], status: [] as string[], country: [] as string[], future: [] as string[], dup: [] as string[], customer: [] as string[] };
  const seen = new Set<string>();
  const orders: OrderFact[] = [];
  raw.forEach((r, i) => {
    const line = `row ${i + 2}`;
    const date = parseDate(r.order_date, csv.dateFormat);
    const amount = parseNumber(r.net_amount, csv.decimal);
    const status = statusOf.get(r.status.toLowerCase());
    if (!r.order_id) return void bad.dup.push(`${line}: no order id`);
    if (seen.has(r.order_id)) return void bad.dup.push(`${line}: ${r.order_id}`);
    seen.add(r.order_id);
    if (!r.customer_id) return void bad.customer.push(`${line}: ${r.order_id}`);
    if (!date) return void bad.date.push(`${line}: "${r.order_date}"`);
    if (amount == null) return void bad.amount.push(`${line}: "${r.net_amount}"`);
    if (!status) return void bad.status.push(`${line}: "${r.status}"`);
    if (date > config.asOf || date < "2000-01-01") return void bad.future.push(`${line}: ${date}`);
    if (amount < 0) bad.negative.push(`${line}: ${amount}`);
    const known = countryNames.has(r.country);
    if (!known) bad.country.push(`${line}: "${r.country}"`);
    const items = r.items ? parseNumber(r.items, csv.decimal) : 1;
    const channel = (["web", "app", "store"] as const).find((c) => c === r.channel?.toLowerCase()) ?? "web";
    orders.push({
      orderId: r.order_id,
      profileId: r.customer_id,
      orderDate: date,
      orderMonth: date.slice(0, 7),
      channel,
      storeId: null,
      storeName: channel === "store" ? "Store" : "Online",
      category: r.category || "Unknown",
      items: items ?? 1,
      totalEur: amount,
      discountEur: 0,
      status,
      netEur: status === "fulfilled" ? Math.round(amount * 100) / 100 : 0,
      isFulfilled: status === "fulfilled" ? 1 : 0,
      isReturned: status === "returned" ? 1 : 0,
      isPlaced: status === "cancelled" ? 0 : 1,
      isRepeat: 0,
      isReactivation: 0,
      country: known ? r.country : null,
      region: null,
      city: null,
      segment: r.segment || "All customers",
      loyaltyTier: null,
      emailConsent: false,
    });
  });
  const share = (n: number) => n / Math.max(1, raw.length);
  const tooMany = (n: number) => (share(n) > 0.01 ? "error" : "warning");
  checks.add("orders.keys", "orders", "Order ids are present and unique (duplicates are left out)", tooMany(bad.dup.length), bad.dup);
  checks.add("orders.customer", "orders", "Every order has a customer id", tooMany(bad.customer.length), bad.customer);
  checks.add("orders.dates", "orders", `Order dates read as ${csv.dateFormat ?? "YYYY-MM-DD"}`, tooMany(bad.date.length), bad.date);
  checks.add("orders.amounts", "orders", "Amounts are numbers", tooMany(bad.amount.length), bad.amount);
  checks.add("orders.status", "orders", "Every status maps to fulfilled, cancelled or returned", tooMany(bad.status.length), bad.status);
  checks.add("orders.range", "orders", `Order dates fall between 2000 and the as-of date (${config.asOf})`, "warning", bad.future);
  checks.add("orders.negative", "orders", "No negative amounts", "warning", bad.negative);
  checks.add("orders.country", "orders", "Every country is in the dataset config (others count in All only)", tooMany(bad.country.length), bad.country);

  markHistory(orders);
  orders.sort((a, b) => a.orderId.localeCompare(b.orderId));

  // Feed volume and gaps: days with no orders between the first order and as-of.
  const perDay = new Map<string, number>();
  for (const o of orders) perDay.set(o.orderDate, (perDay.get(o.orderDate) ?? 0) + 1);
  const days = [...perDay.keys()].sort();
  const volume: SourceDailyVolume[] = [];
  if (days.length) for (let d = days[0]; d <= config.asOf; d = addDays(d, 1)) volume.push({ sourceTable: "orders", loadDate: d, rows: perDay.get(d) ?? 0 });
  checks.add("orders.gaps", "orders", "No days without orders (a gap usually means a missing file, not a quiet day)", "warning", volume.filter((v) => v.rows === 0).map((v) => v.loadDate));
  const weeks = days.length ? (Date.parse(`${config.asOf}T00:00:00Z`) - Date.parse(`${days[0]}T00:00:00Z`)) / (7 * DAY) : 0;
  checks.add("orders.history", "orders", "At least 60 weeks of history, so every period has a same-weeks-last-year comparison", "warning", weeks >= 60 ? [] : [`${Math.floor(weeks)} weeks`]);

  // Events
  const calendar: ImportResult["calendar"] = [];
  const em = config.tables.events;
  if (em && files[em.file] != null) {
    const rows = readTable(spec("events"), em, files[em.file], csv, checks) ?? [];
    const kinds = new Set((config.eventKinds ?? []).map((k) => k.kind));
    const codes = new Set(config.countries.map((c) => c.code));
    const problems: string[] = [];
    rows.forEach((r, i) => {
      const start = parseDate(r.start_date, csv.dateFormat);
      const end = r.end_date ? parseDate(r.end_date, csv.dateFormat) : start;
      if (!r.event_id || !start || !end) return void problems.push(`row ${i + 2}: id or dates unreadable`);
      if (!kinds.has(r.kind)) return void problems.push(`row ${i + 2}: kind "${r.kind}" is not in the config`);
      if (r.country && !codes.has(r.country)) return void problems.push(`row ${i + 2}: country "${r.country}" is not in the config`);
      calendar.push({ event_id: r.event_id, name: r.name, kind: r.kind, country: r.country || null, start_date: start, end_date: end, detail: r.name });
    });
    checks.add("events.rows", "events", "Events have an id, a known kind, a known country and readable dates", "warning", problems);
  }

  // Campaign exposures
  const exposures: CampaignExposure[] = [];
  const xm = config.tables.campaign_exposures;
  if (xm && files[xm.file] != null) {
    const rows = readTable(spec("campaign_exposures"), xm, files[xm.file], csv, checks) ?? [];
    const holdout = new Set((xm.holdoutValues ?? ["true", "1", "yes"]).map((v) => v.toLowerCase()));
    const ids = new Set(calendar.map((e) => e.event_id));
    const countryOf = new Map(orders.map((o) => [o.profileId, o.country]));
    const unknown: string[] = [];
    for (const r of rows) {
      if (!ids.has(r.campaign_id)) unknown.push(r.campaign_id);
      const h = holdout.has(r.holdout.toLowerCase());
      exposures.push({ campaignId: r.campaign_id, profileId: r.customer_id, country: countryOf.get(r.customer_id) ?? null, holdout: h, treated: !h });
    }
    checks.add("campaign_exposures.campaigns", "campaign_exposures", "Every exposure names a campaign in the events file", "warning", [...new Set(unknown)]);
  }

  const ok = checks.list.every((c) => c.passed || c.severity === "warning");
  return { config, dataset, orders, calendar, exposures, volume, checks: checks.list, ok, rows: { read: raw.length, used: orders.length } };
}
