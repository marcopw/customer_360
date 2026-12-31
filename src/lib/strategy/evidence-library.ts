/**
 * Evidence library (issue #56, slice 4.4). Campaigns measured against a random holdout (the measure
 * operator, ADR 0039) become evidence for the lever they ran. It lives in code, the same for every
 * visitor (Marco, 2026-12-30): a visitor can't run a real campaign, so nothing is added in the browser.
 *
 * A measured result applies to the country it was measured in. There it replaces estimates from other
 * countries' past uses: simulate, the options memo and the test design read a country's own test first.
 */
export interface LibraryEntry {
  /** Event-calendar id of the measured campaign. */
  eventId: string;
  leverId: string;
  /** Country code the result applies to. */
  country: string;
  /** The as-of date of the data it was measured on. */
  measuredOn: string;
  /** What the measure said, in words, for the Campaigns tab and reviews. */
  finding: string;
}

export const EVIDENCE_LIBRARY: LibraryEntry[] = [
  {
    eventId: "CMP-DE-AUTUMN-26",
    leverId: "spring_email",
    country: "DE",
    measuredOn: "2026-11-30",
    finding: "No effect: -0.058 repeat orders per customer (-0.376 to 0.261) against a 40% random holdout.",
  },
];

let active: LibraryEntry[] = EVIDENCE_LIBRARY;

/**
 * Run with another library, to show what the options were before a result entered it (the weekly
 * brief's "what we learned", slice 4.5). Build time only: the swap is not safe across concurrent requests.
 */
export async function withLibrary<T>(library: LibraryEntry[], run: () => Promise<T>): Promise<T> {
  const before = active;
  active = library;
  try {
    return await run();
  } finally {
    active = before;
  }
}

/** Library entries for a lever in one country. */
export const libraryFor = (leverId: string, countryCode: string | null, library: LibraryEntry[] = active) =>
  countryCode ? library.filter((e) => e.leverId === leverId && e.country === countryCode) : [];
