/**
 * The one calendar for period questions (R-TIME-1). Every period phrase resolves here against
 * the data's as-of date; no other file hard-codes a month boundary. Windows are inclusive and
 * compare the date part of an order date (YYYY-MM-DD). Unknown phrases resolve to nothing, so
 * the agent abstains instead of guessing a window.
 */
import { AS_OF } from "../data/random";

export interface Period {
  /** First day, inclusive, YYYY-MM-DD. */
  from: string;
  /** Last day, inclusive, YYYY-MM-DD. */
  to: string;
  /** The phrase as the business says it ("last month"), shown in every answer that uses it. */
  label: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
/** Whole days from a to b, inclusive. */
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** The as-of date (the last day with data), YYYY-MM-DD. */
export const AS_OF_DATE = iso(AS_OF);

function monthWindow(year: number, month: number, label: string): Period {
  return { from: iso(utc(year, month, 1)), to: iso(utc(year, month + 1, 0)), label };
}

/** Rolling windows the business has agreed on. Any other number of days is not a defined period. */
export const ROLLING_DAYS = [30, 90, 365] as const;

/** Every period phrase the agent understands, with its window. */
export function periodWindows(asOf: Date = AS_OF): Record<string, Period> {
  const y = asOf.getUTCFullYear();
  const m = asOf.getUTCMonth();
  const today = iso(asOf);
  const out: Record<string, Period> = {
    "last month": monthWindow(y, m - 1, "last month"),
    "this month": { from: iso(utc(y, m, 1)), to: today, label: "this month" },
    "last year": { from: iso(utc(y - 1, 0, 1)), to: iso(utc(y - 1, 11, 31)), label: "last year" },
    "this year": { from: iso(utc(y, 0, 1)), to: today, label: "this year" },
    "year to date": { from: iso(utc(y, 0, 1)), to: today, label: "year to date" },
  };
  // Calendar quarters (January to March, and so on). "This quarter" runs to the as-of date.
  const q = Math.floor(m / 3) * 3;
  out["this quarter"] = { from: iso(utc(y, q, 1)), to: today, label: "this quarter" };
  out["last quarter"] = { from: iso(utc(y, q - 3, 1)), to: iso(utc(y, q, 0)), label: "last quarter" };
  for (const n of ROLLING_DAYS) out[`last ${n} days`] = { from: addDays(today, -(n - 1)), to: today, label: `last ${n} days` };
  // A named month uses the as-of year once that month has started, otherwise the year before.
  const names = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const windows = names.map((name, month) => {
    const year = month <= m ? y : y - 1;
    if (year === y && month === m && today !== iso(utc(y, month + 1, 0))) return { from: iso(utc(year, month, 1)), to: today, label: name };
    return monthWindow(year, month, name);
  });
  for (const w of windows) out[w.label] = w;
  for (let i = 0; i < windows.length; i++) {
    for (let j = i + 1; j < windows.length; j++) {
      if (windows[j].from < windows[i].from) continue;
      const span = { from: windows[i].from, to: windows[j].to };
      out[`${names[i]} and ${names[j]}`] = { ...span, label: `${names[i]} and ${names[j]}` };
      out[`${names[i]} to ${names[j]}`] = { ...span, label: `${names[i]} to ${names[j]}` };
    }
  }
  return out;
}

/** The window of a period label, as a plan names it. Here "may" can only be the month. */
export const periodByLabel = (label: string, asOf: Date = AS_OF): Period | null => periodWindows(asOf)[label.toLowerCase().trim()] ?? resolvePeriod(label, asOf);

/**
 * The same windows in a few lines, for a language model (ADR 0046). Listing every pair of months took
 * over a quarter of the prompt. Months are a rule, and the server works out the dates.
 */
export function periodGuide(asOf: Date = AS_OF): string[] {
  const all = Object.values(periodWindows(asOf));
  const months = all.filter((p) => /^[a-z]+$/.test(p.label)).sort((a, b) => a.from.localeCompare(b.from));
  const fixed = all.filter((p) => /\b(month|quarter|year|days|date)\b/.test(p.label));
  return [
    ...fixed.map((p) => `- ${p.label}: from ${p.from} to ${p.to}`),
    `- one month by its name alone: ${months.map((p) => `${p.label} (${p.from.slice(0, 7)})`).join(", ")}`,
    `- two of those months of the same calendar year, the earlier one first: "march to may" or "march and may". Both run from the first day of the first month to the last day of the second, with every month in between`,
  ];
}

/** Phrases that mean the same window. */
const ALIASES: Record<string, string> = {
  "previous month": "last month",
  "previous quarter": "last quarter",
  "past quarter": "last quarter",
  "current quarter": "this quarter",
  "past month": "last month",
  "current month": "this month",
  "previous year": "last year",
  "past year": "last year",
  "current year": "this year",
  ytd: "year to date",
  "so far this year": "year to date",
};

/** Resolves a period phrase ("last month", "past 90 days") to its window, or null if it is not defined. */
export function resolvePeriod(phrase: string, asOf: Date = AS_OF): Period | null {
  const raw = phrase.toLowerCase().replace(/\s+/g, " ").trim();
  const p = raw.replace(/^(?:the|in the|during the|over the|in|during|over)\s+/, "").replace(/^past (\d+) days$/, "last $1 days");
  // bare "may" is a modal verb; it is a month only after "in", "during" or "over"
  if (p === "may" && !/^(?:in|during|over) may$/.test(raw) && !/^(?:in the|during the|over the) may$/.test(raw)) return null;
  const key = ALIASES[p] ?? p;
  return periodWindows(asOf)[key] ?? null;
}

/**
 * Finds a period phrase in tokens. Returns the window and the token span it covers, an
 * "unknown" marker for a period-like phrase with no agreed window ("last 45 days"), or null.
 */
export function findPeriod(tokens: string[], asOf: Date = AS_OF): { period: Period; start: number; end: number } | { unknown: string; start: number; end: number } | null {
  for (let i = 0; i < tokens.length; i++) {
    for (const len of [4, 3, 2, 1]) {
      const words = tokens.slice(i, i + len);
      if (words.length < len) continue;
      const phrase = words.join(" ");
      const period = resolvePeriod(phrase, asOf);
      if (period) return { period, start: i, end: i + len };
    }
    // "last 45 days", "past 2 weeks", "last week": period-like, but not agreed
    const t = tokens[i];
    if ((t === "last" || t === "past" || t === "previous" || t === "next") && tokens[i + 1]) {
      const n = tokens[i + 1];
      if (/^\d+$/.test(n) && /^(day|days|week|weeks|month|months|year|years)$/.test(tokens[i + 2] ?? "")) return { unknown: `${t} ${n} ${tokens[i + 2]}`, start: i, end: i + 3 };
      if (/^(week|weekend|season|summer|winter|spring|autumn|christmas)$/.test(n)) return { unknown: `${t} ${n}`, start: i, end: i + 2 };
    }
  }
  return null;
}

/**
 * The window a period is compared with: the previous calendar month for a calendar month,
 * otherwise the window of the same length immediately before.
 */
export function previousPeriod(p: Period): Period {
  const from = new Date(`${p.from}T00:00:00Z`);
  const isWholeMonth = from.getUTCDate() === 1 && p.to === iso(utc(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
  // A quarter (whole, or this quarter so far) is compared with the same days of the quarter before.
  const isQuarterStart = from.getUTCDate() === 1 && from.getUTCMonth() % 3 === 0;
  if (isQuarterStart && /quarter/.test(p.label)) {
    const qFrom = iso(utc(from.getUTCFullYear(), from.getUTCMonth() - 3, 1));
    const whole = p.to === iso(utc(from.getUTCFullYear(), from.getUTCMonth() + 3, 0));
    const to = whole ? iso(utc(from.getUTCFullYear(), from.getUTCMonth(), 0)) : addDays(qFrom, days(p.from, p.to) - 1);
    return { from: qFrom, to, label: whole ? "the quarter before" : "the same days of the quarter before" };
  }
  if (isWholeMonth) {
    const prev = monthWindow(from.getUTCFullYear(), from.getUTCMonth() - 1, "");
    return { ...prev, label: `the month before (${prev.from.slice(0, 7)})` };
  }
  const n = days(p.from, p.to);
  const to = addDays(p.from, -1);
  return { from: addDays(to, -(n - 1)), to, label: `the ${n} days before` };
}

/** Calendar months (YYYY-MM) that overlap a window, in order. */
export function monthsIn(p: Period): string[] {
  const out: string[] = [];
  const start = new Date(`${p.from}T00:00:00Z`);
  for (let d = utc(start.getUTCFullYear(), start.getUTCMonth(), 1); iso(d) <= p.to; d = utc(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) out.push(iso(d).slice(0, 7));
  return out;
}

/** "1 October to 31 October 2026", for answers. */
export function describeWindow(p: Period): string {
  const f = new Date(`${p.from}T00:00:00Z`);
  const t = new Date(`${p.to}T00:00:00Z`);
  const fmt = (d: Date, year: boolean) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  return `${fmt(f, f.getUTCFullYear() !== t.getUTCFullYear())} to ${fmt(t, true)}`;
}
