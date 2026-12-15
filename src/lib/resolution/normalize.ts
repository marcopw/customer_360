/** Standardisation functions shared by data quality checks and entity resolution. */
import { CITIES, NAME_PARTICLES, PLACE_SYNONYMS } from "../data/reference";

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

export function normEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const e = raw.trim().toLowerCase();
  return EMAIL_RE.test(e) ? e : null;
}

export function isValidEmailRaw(raw: string): boolean {
  return EMAIL_RE.test(raw.trim().toLowerCase());
}

/** Canonical email: removes +tags everywhere and dots for Gmail, so aliases compare equal. */
export function canonicalEmail(email: string | null): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  let l = local.split("+")[0];
  if (domain === "gmail.com" || domain === "googlemail.com") l = l.replace(/\./g, "");
  return `${l}@${domain === "googlemail.com" ? "gmail.com" : domain}`;
}

/** Lower-case ASCII fold: accents and umlauts dropped, ß to ss, Turkish dotless i to i. */
export function foldAscii(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

const MOBILE: { cc: string; lead: string; lengths: number[] }[] = [
  { cc: "31", lead: "6", lengths: [9] }, // NL 06-12345678
  { cc: "32", lead: "4", lengths: [9] }, // BE 0470 12 34 56
  { cc: "49", lead: "1", lengths: [10, 11] }, // DE 0151 23456789
];

/**
 * Dutch, Belgian and German mobile numbers to E.164 digits (31612345678, 32470123456,
 * 4915123456789), or null. Accepts national (06..., 04..., 01...) and international
 * (+31, 0031, 31) forms, with or without the "(0)" people insert after the country code.
 */
export function normPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\(0\)/g, "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  let cc: string | null = null;
  let rest = "";
  for (const m of MOBILE) {
    if (d.startsWith(m.cc) && d.length >= m.cc.length + 9) {
      cc = m.cc;
      rest = d.slice(m.cc.length).replace(/^0/, "");
      break;
    }
  }
  if (!cc && d.startsWith("0")) {
    rest = d.slice(1);
    cc = MOBILE.find((m) => rest.startsWith(m.lead) && m.lengths.includes(rest.length))?.cc ?? null;
  }
  if (!cc) return null;
  const m = MOBILE.find((x) => x.cc === cc)!;
  if (!rest.startsWith(m.lead) || !m.lengths.includes(rest.length)) return null;
  if (/0{7,}/.test(rest)) return null; // known placeholders such as 06-00000000
  return `${cc}${rest}`;
}

/**
 * Postcodes of the three countries in one canonical form: NL "1012 AB", BE "2000", DE "50667".
 * Country prefixes (NL-, B-, D-) are removed. Returns null for invalid formats and placeholders.
 */
export function normPostcode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toUpperCase().replace(/^(NL|BE|DE|B|D)\s*-\s*/, "").replace(/\s+/g, "");
  let m = s.match(/^([1-9]\d{3})([A-Z]{2})$/);
  if (m) return m[1] === "9999" && m[2] === "ZZ" ? null : `${m[1]} ${m[2]}`;
  m = s.match(/^([1-9]\d{3})$/);
  if (m) return m[1];
  m = s.match(/^(\d{5})$/);
  if (m) return m[1] === "00000" || m[1] === "99999" ? null : m[1];
  return null;
}

export function isValidPostcodeRaw(raw: string): boolean {
  return normPostcode(raw) !== null;
}

/** Country of a canonical postcode, from its shape. */
export function postcodeCountry(pc: string | null): "NL" | "BE" | "DE" | null {
  if (!pc) return null;
  return /^\d{4} [A-Z]{2}$/.test(pc) ? "NL" : /^\d{4}$/.test(pc) ? "BE" : /^\d{5}$/.test(pc) ? "DE" : null;
}

/** The area used for blocking: the four digits of a Dutch postcode, or the whole Belgian or German one, tagged by country. */
export function postcodeArea(pc: string | null): string | null {
  const c = postcodeCountry(pc);
  return c ? `${c}-${pc!.slice(0, c === "NL" ? 4 : pc!.length)}` : null;
}

/** Street with house number, folded for comparison: "Kerkstr. 12-A" and "KERKSTRAAT 12a" both become "kerkstr 12a". */
export function normStreet(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = foldAscii(raw)
    .replace(/(strasse|straat)\b/g, "str")
    .replace(/\bstr\./g, "str ")
    .replace(/(\w)str\./g, "$1str ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/(\d+)\s+([a-z])\b/g, "$1$2")
    .split(/\s+/)
    .filter(Boolean);
  return s.length ? s.join(" ") : null;
}

export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/([ '-])/)
    .map((p) => (p.length > 0 && /\p{L}/u.test(p[0]) ? p[0].toUpperCase() + p.slice(1) : p))
    .join("");
}

const PARTICLES = new Set(NAME_PARTICLES);

/**
 * Tidies a name for display. Text typed in one case (SMITH, de jong) is title-cased with
 * leading particles kept lower-case ("van der Meer"); mixed-case input is kept as typed,
 * because "Van Damme" (Belgian) and "van Dam" (Dutch) are both correct.
 */
export function normName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s) return null;
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s;
  const words = titleCase(s).split(" ");
  let i = 0;
  while (i < words.length - 1 && PARTICLES.has(words[i].toLowerCase())) {
    words[i] = words[i].toLowerCase();
    i++;
  }
  return words.join(" ");
}

const CONCATENATED = ["vander", "vanden", "vande", "van", "ver", "ter", "ten", "von"];

/**
 * The comparison key of a surname: folded to ASCII, particles removed wherever they are
 * ("van der Meer", "Meer, van der", "vd Meer", "Vandermeer" all become "meer"; Müller and Mueller both "muller").
 */
export function surnameKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const tokens = foldAscii(raw)
    .replace(/[,]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !PARTICLES.has(t));
  // German umlauts are often typed as ae, oe, ue (Mueller for Müller): fold both to the plain vowel.
  let k = tokens.join("").replace(/[^a-z]/g, "").replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u");
  if (tokens.length === 1)
    for (const c of CONCATENATED)
      if (k.startsWith(c) && k.length - c.length >= 3 && c !== "ver") {
        k = k.slice(c.length);
        break;
      }
  return k || null;
}

const CITY_INDEX = new Map<string, string>();
for (const c of CITIES) CITY_INDEX.set(foldAscii(c.city), c.city);
for (const [canon, syns] of Object.entries(PLACE_SYNONYMS)) if (CITIES.some((c) => c.city === canon)) for (const x of syns) CITY_INDEX.set(foldAscii(x), canon);

/** Maps spellings such as "'s-Gravenhage", "The Hague", "Koeln" and "KOLN" to the canonical city. */
export function normCity(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const k = foldAscii(raw.trim()).replace(/^'/, "");
  return CITY_INDEX.get(k) ?? normName(raw);
}

/** Parses "MEER, Jan van der", "Meer van der, Jan" and "Jan van der Meer" into first and last name. */
export function splitFullName(raw: string | null | undefined): { first: string | null; last: string | null } {
  if (!raw) return { first: null, last: null };
  const s = raw.trim().replace(/\s+/g, " ");
  if (s.includes(",")) {
    const [lastPart, firstPart] = s.split(",").map((x) => x.trim());
    const fw = (firstPart ?? "").split(" ").filter(Boolean);
    const moved: string[] = [];
    while (fw.length > 1 && PARTICLES.has(fw[fw.length - 1].toLowerCase())) moved.unshift(fw.pop()!);
    const lw = lastPart.split(" ").filter(Boolean);
    const trailing: string[] = [];
    while (lw.length > 1 && PARTICLES.has(lw[lw.length - 1].toLowerCase())) trailing.unshift(lw.pop()!);
    const particles = [...moved, ...trailing].map((x) => x.toLowerCase());
    const core = normName(lw.join(" "));
    return { first: normName(fw.join(" ")), last: core ? [...particles, core].join(" ") : null };
  }
  const parts = s.split(" ");
  if (parts.length === 1) return { first: normName(parts[0]), last: null };
  let cut = parts.length - 1;
  for (let i = 1; i < parts.length - 1; i++)
    if (PARTICLES.has(parts[i].toLowerCase())) {
      cut = i;
      break;
    }
  return { first: normName(parts.slice(0, cut).join(" ")), last: normName(parts.slice(cut).join(" ")) };
}

/** Accepts YYYY-MM-DD and day-first DD-MM-YYYY, DD/MM/YYYY or DD.MM.YYYY; rejects impossible and placeholder dates. */
export function normDob(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let y: number, m: number, d: number;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const eu = raw.match(/^(\d{2})[-/.](\d{2})[-/.](\d{4})$/);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (eu) [y, m, d] = [Number(eu[3]), Number(eu[2]), Number(eu[1])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1910 || y > 2010) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function isTestIdentity(name: string | null | undefined, email: string | null | undefined): boolean {
  const n = (name ?? "").toLowerCase();
  return /\btest\b|training|dummy|proef/.test(n) || (email ?? "").toLowerCase().startsWith("test@");
}

/** Classic American Soundex, used for phonetic blocking on last names. */
export function soundex(s: string | null): string | null {
  if (!s) return null;
  const a = s.toUpperCase().replace(/[^A-Z]/g, "");
  if (!a) return null;
  const codes: Record<string, string> = {
    B: "1", F: "1", P: "1", V: "1",
    C: "2", G: "2", J: "2", K: "2", Q: "2", S: "2", X: "2", Z: "2",
    D: "3", T: "3", L: "4", M: "5", N: "5", R: "6",
  };
  let out = a[0];
  let prev = codes[a[0]] ?? "";
  for (let i = 1; i < a.length && out.length < 4; i++) {
    const c = codes[a[i]] ?? "";
    if (c && c !== prev) out += c;
    if (a[i] !== "H" && a[i] !== "W") prev = c;
  }
  return out.padEnd(4, "0");
}

/** Jaro-Winkler similarity in [0, 1]. */
export function jaroWinkler(a: string | null, b: string | null): number {
  if (!a || !b) return 0;
  const s1 = a.toLowerCase();
  const s2 = b.toLowerCase();
  if (s1 === s2) return 1;
  const range = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const m1 = new Array(s1.length).fill(false);
  const m2 = new Array(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, s2.length);
    for (let j = lo; j < hi; j++) {
      if (m2[j] || s1[i] !== s2[j]) continue;
      m1[i] = m2[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!m1[i]) continue;
    while (!m2[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }
  const jaro = (matches / s1.length + matches / s2.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, s1.length, s2.length) && s1[prefix] === s2[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function tokenJaccard(a: string | null, b: string | null): number {
  if (!a || !b) return 0;
  const A = new Set(a.split(" "));
  const B = new Set(b.split(" "));
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}
