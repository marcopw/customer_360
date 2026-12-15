/**
 * Comparison vectors in the style of Splink: each attribute comparison returns a discrete
 * level. Level -1 means "one side missing", which carries no evidence either way.
 */
import { FIRST_NAMES } from "../data/reference";
import type { IdentityRecord } from "./records";
import { foldAscii, jaroWinkler, postcodeArea, surnameKey, tokenJaccard } from "./normalize";

export interface ComparisonDef {
  id: string;
  label: string;
  levels: string[];
  compare: (a: IdentityRecord, b: IdentityRecord) => number;
}

const NICK_TO_CANON = new Map<string, string>();
for (const [canon, nicks] of Object.entries(FIRST_NAMES)) {
  NICK_TO_CANON.set(foldAscii(canon), foldAscii(canon));
  for (const n of nicks) if (!NICK_TO_CANON.has(foldAscii(n))) NICK_TO_CANON.set(foldAscii(n), foldAscii(canon));
}
export function canonicalFirstName(name: string | null): string | null {
  if (!name) return null;
  const n = foldAscii(name).split(" ")[0];
  return NICK_TO_CANON.get(n) ?? n;
}
export function isNickname(name: string | null): boolean {
  if (!name) return false;
  const n = foldAscii(name);
  return NICK_TO_CANON.has(n) && NICK_TO_CANON.get(n) !== n;
}

export const COMPARISONS: ComparisonDef[] = [
  {
    id: "first_name",
    label: "First name",
    levels: ["Exact", "Nickname of", "Very similar", "Similar", "Different"],
    compare: (a, b) => {
      if (!a.firstName || !b.firstName) return -1;
      const x = foldAscii(a.firstName);
      const y = foldAscii(b.firstName);
      if (x === y) return 0;
      if (canonicalFirstName(x) === canonicalFirstName(y)) return 1;
      const jw = jaroWinkler(x, y);
      return jw >= 0.92 ? 2 : jw >= 0.8 ? 3 : 4;
    },
  },
  {
    id: "last_name",
    label: "Last name",
    levels: ["Exact", "Very similar", "Similar", "Different"],
    compare: (a, b) => {
      // Compared on the surname key, so "van der Meer", "Meer, van der" and "Vandermeer" agree.
      const x = surnameKey(a.lastName);
      const y = surnameKey(b.lastName);
      if (!x || !y) return -1;
      if (x === y) return 0;
      const jw = jaroWinkler(x, y);
      return jw >= 0.92 ? 1 : jw >= 0.8 ? 2 : 3;
    },
  },
  {
    id: "email",
    label: "Email",
    levels: ["Exact", "Alias of", "Different"],
    compare: (a, b) => {
      if (!a.email || !b.email) return -1;
      if (a.email === b.email) return 0;
      if (a.emailCanon === b.emailCanon) return 1;
      // Same mailbox name on another domain is usually derived from the person's name
      // (jane.doe@x vs jane.doe@y), so it is treated as no evidence rather than agreement.
      if (a.email.split("@")[0] === b.email.split("@")[0]) return -1;
      return 2;
    },
  },
  {
    id: "phone",
    label: "Phone",
    levels: ["Exact", "Different"],
    compare: (a, b) => (!a.phone || !b.phone ? -1 : a.phone === b.phone ? 0 : 1),
  },
  {
    id: "address",
    label: "Address",
    levels: ["Same street and postcode", "Same postcode", "Same postcode area", "Different"],
    // Street and postcode are combined into one comparison: scoring them separately
    // double-counts the same evidence and over-links people who share a home.
    compare: (a, b) => {
      if (!a.postcode || !b.postcode) return -1;
      if (a.postcode === b.postcode) {
        if (a.street && b.street && tokenJaccard(a.street, b.street) >= 0.8) return 0;
        return 1;
      }
      return postcodeArea(a.postcode) === postcodeArea(b.postcode) ? 2 : 3;
    },
  },
  {
    id: "dob",
    label: "Date of birth",
    levels: ["Exact", "Day and month swapped", "Different"],
    compare: (a, b) => {
      if (!a.dob || !b.dob) return -1;
      if (a.dob === b.dob) return 0;
      const [y1, m1, d1] = a.dob.split("-");
      const [y2, m2, d2] = b.dob.split("-");
      return y1 === y2 && m1 === d2 && d1 === m2 ? 1 : 2;
    },
  },
];

/** True when two first names cannot belong to the same person (not equal, not nicknames, not typos). */
export function firstNamesConflict(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (canonicalFirstName(a) === canonicalFirstName(b)) return false;
  return jaroWinkler(a, b) < 0.8;
}

export function comparisonVector(a: IdentityRecord, b: IdentityRecord): number[] {
  return COMPARISONS.map((c) => c.compare(a, b));
}
