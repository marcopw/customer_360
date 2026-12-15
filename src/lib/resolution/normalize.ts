/** Standardisation functions shared by data quality checks and entity resolution. */

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const POSTCODE_RE = /^([A-Z]{1,2}[0-9][0-9A-Z]?) ?([0-9][A-Z]{2})$/;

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

/** UK mobile to E.164 digits (447xxxxxxxxx) or null. */
export function normPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\(0\)/g, "").replace(/\D/g, "");
  if (d.startsWith("44")) d = d.slice(2);
  if (d.startsWith("0")) d = d.slice(1);
  if (d.length !== 10 || !d.startsWith("7")) return null;
  if (/^7000000000$/.test(d)) return null; // known placeholder
  return `44${d}`;
}

export function normPostcode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toUpperCase().replace(/\s+/g, "");
  const m = s.match(/^([A-Z]{1,2}[0-9][0-9A-Z]?)([0-9][A-Z]{2})$/);
  if (!m) return null;
  if (m[1] === "ZZ99") return null;
  return `${m[1]} ${m[2]}`;
}

export function isValidPostcodeRaw(raw: string): boolean {
  return POSTCODE_RE.test(raw.trim().toUpperCase());
}

export function postcodeOutward(pc: string | null): string | null {
  return pc ? pc.split(" ")[0] : null;
}

const ABBREV: Record<string, string> = { st: "street", rd: "road", ln: "lane", ave: "avenue", dr: "drive", cl: "close" };

export function normStreet(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => ABBREV[t] ?? t);
  return tokens.length ? tokens.join(" ") : null;
}

export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/([ '-])/)
    .map((p) => (p.length > 0 && /[a-z]/.test(p[0]) ? p[0].toUpperCase() + p.slice(1) : p))
    .join("");
}

export function normName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/\s+/g, " ");
  return s ? titleCase(s) : null;
}

/** Parses "SMITH, John" and "John Smith" into first and last name. */
export function splitFullName(raw: string | null | undefined): { first: string | null; last: string | null } {
  if (!raw) return { first: null, last: null };
  const s = raw.trim();
  if (s.includes(",")) {
    const [last, first] = s.split(",").map((x) => x.trim());
    return { first: normName(first), last: normName(last) };
  }
  const parts = s.split(/\s+/);
  if (parts.length === 1) return { first: normName(parts[0]), last: null };
  return { first: normName(parts.slice(0, -1).join(" ")), last: normName(parts[parts.length - 1]) };
}

/** Accepts YYYY-MM-DD or DD/MM/YYYY; rejects impossible and placeholder dates. */
export function normDob(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let y: number, m: number, d: number;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const uk = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (uk) [y, m, d] = [Number(uk[3]), Number(uk[2]), Number(uk[1])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1910 || y > 2010) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function isTestIdentity(name: string | null | undefined, email: string | null | undefined): boolean {
  const n = (name ?? "").toLowerCase();
  return /\btest\b|training|dummy/.test(n) || (email ?? "").toLowerCase().startsWith("test@");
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
