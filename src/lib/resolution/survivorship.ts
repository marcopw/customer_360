/**
 * Survivorship: picks each golden attribute from the cluster's records using explicit,
 * documented rules, and records which source won so every value has lineage.
 */
import { canonicalFirstName, isNickname } from "./compare";
import type { IdentityRecord, IdentitySource } from "./records";

export interface AttributeLineage {
  value: string | null;
  source: IdentitySource | null;
  sourceKey: string | null;
  rule: string;
  candidates: number;
}

export interface GoldenIdentity {
  firstName: AttributeLineage;
  lastName: AttributeLineage;
  email: AttributeLineage;
  phone: AttributeLineage;
  street: AttributeLineage;
  city: AttributeLineage;
  postcode: AttributeLineage;
  dob: AttributeLineage;
  emailConsent: { value: boolean; rule: string; conflict: boolean; sourceKey: string | null };
}

const TRUST: Record<IdentitySource, number> = { crm: 5, shop: 4, loyalty: 3, support: 2, esp: 1 };

export const SURVIVORSHIP_RULES: { attribute: string; rule: string }[] = [
  { attribute: "First name", rule: "Formal name beats nickname; then most trusted source (CRM > E-commerce > Loyalty > Support > Email)" },
  { attribute: "Last name", rule: "Most frequent spelling across records; ties go to the most trusted source" },
  { attribute: "Email", rule: "E-commerce login email (verified at checkout), else most recently updated record" },
  { attribute: "Phone", rule: "Most frequent normalised number" },
  { attribute: "Address", rule: "Most recently updated record with a complete address (street, city and postcode move together)" },
  { attribute: "Date of birth", rule: "CRM, then Loyalty; impossible or placeholder dates were already nulled" },
  { attribute: "Email consent", rule: "Email platform is the system of record; any unsubscribe or bounce wins (most restrictive)" },
];

const none = (rule: string): AttributeLineage => ({ value: null, source: null, sourceKey: null, rule, candidates: 0 });

function pick(records: IdentityRecord[], get: (r: IdentityRecord) => string | null, rank: (a: IdentityRecord, b: IdentityRecord) => number, rule: string): AttributeLineage {
  const withValue = records.filter((r) => get(r));
  if (!withValue.length) return none(rule);
  const best = [...withValue].sort(rank)[0];
  return { value: get(best), source: best.source, sourceKey: best.key, rule, candidates: new Set(withValue.map(get)).size };
}

function mostFrequent(records: IdentityRecord[], get: (r: IdentityRecord) => string | null, rule: string): AttributeLineage {
  const counts = new Map<string, IdentityRecord[]>();
  for (const r of records) {
    const v = get(r);
    if (!v) continue;
    counts.set(v, [...(counts.get(v) ?? []), r]);
  }
  if (!counts.size) return none(rule);
  const [value, rs] = [...counts.entries()].sort((a, b) => b[1].length - a[1].length || TRUST[b[1][0].source] - TRUST[a[1][0].source])[0];
  const winner = [...rs].sort((a, b) => TRUST[b.source] - TRUST[a.source])[0];
  return { value, source: winner.source, sourceKey: winner.key, rule, candidates: counts.size };
}

export function surviveIdentity(records: IdentityRecord[]): GoldenIdentity {
  const byTrust = (a: IdentityRecord, b: IdentityRecord) => TRUST[b.source] - TRUST[a.source];
  const byRecency = (a: IdentityRecord, b: IdentityRecord) => b.updatedAt.localeCompare(a.updatedAt);

  const firstName = pick(
    records,
    (r) => r.firstName,
    (a, b) => Number(isNickname(a.firstName)) - Number(isNickname(b.firstName)) || byTrust(a, b),
    SURVIVORSHIP_RULES[0].rule,
  );
  // If only nicknames were captured, promote to the formal name we know they abbreviate.
  if (firstName.value && isNickname(firstName.value)) {
    const canon = canonicalFirstName(firstName.value)!;
    firstName.value = canon[0].toUpperCase() + canon.slice(1);
    firstName.rule += " (expanded from nickname)";
  }
  const lastName = mostFrequent(records, (r) => r.lastName, SURVIVORSHIP_RULES[1].rule);
  const email = pick(
    records,
    (r) => r.email,
    (a, b) => Number(b.source === "shop") - Number(a.source === "shop") || byRecency(a, b),
    SURVIVORSHIP_RULES[2].rule,
  );
  const phone = mostFrequent(records, (r) => r.phone, SURVIVORSHIP_RULES[3].rule);
  const addressRec = [...records].filter((r) => r.postcode).sort((a, b) => Number(!!b.street) - Number(!!a.street) || byRecency(a, b))[0];
  const addr = (v: string | null, rule = SURVIVORSHIP_RULES[4].rule): AttributeLineage =>
    addressRec ? { value: v, source: addressRec.source, sourceKey: addressRec.key, rule, candidates: new Set(records.map((r) => r.postcode).filter(Boolean)).size } : none(rule);
  const dob = pick(
    records.filter((r) => r.source === "crm" || r.source === "loyalty"),
    (r) => r.dob,
    byTrust,
    SURVIVORSHIP_RULES[5].rule,
  );

  const esp = records.filter((r) => r.source === "esp");
  const restrictive = esp.find((r) => r.espStatus === "unsubscribed" || r.espStatus === "bounced");
  const subscribed = esp.find((r) => r.espStatus === "subscribed");
  const shopOptIn = records.some((r) => r.source === "shop" && r.acceptsMarketing);
  let emailConsent: GoldenIdentity["emailConsent"];
  if (restrictive)
    emailConsent = { value: false, rule: `Email platform shows ${restrictive.espStatus}; most restrictive status wins`, conflict: shopOptIn, sourceKey: restrictive.key };
  else if (subscribed) emailConsent = { value: true, rule: "Subscribed in the email platform", conflict: false, sourceKey: subscribed.key };
  else emailConsent = { value: false, rule: "No record in the email platform, so no provable consent", conflict: false, sourceKey: null };

  return {
    firstName,
    lastName,
    email,
    phone,
    street: addr(addressRec?.street ?? null),
    city: addr(addressRec?.city ?? null),
    postcode: addr(addressRec?.postcode ?? null),
    dob,
    emailConsent,
  };
}
