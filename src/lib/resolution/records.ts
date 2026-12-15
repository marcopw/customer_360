/** Maps each source system's customer shape into one standardised identity record. */
import type { SourceTables } from "../data/types";
import { canonicalEmail, normCity, normDob, normEmail, normName, normPhone, normPostcode, normStreet, splitFullName } from "./normalize";

export type IdentitySource = "crm" | "shop" | "loyalty" | "support" | "esp";

export interface IdentityRecord {
  key: string;
  source: IdentitySource;
  sourceId: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  emailCanon: string | null;
  phone: string | null;
  street: string | null;
  city: string | null;
  postcode: string | null;
  dob: string | null;
  updatedAt: string;
  espStatus: "subscribed" | "unsubscribed" | "bounced" | null;
  acceptsMarketing: boolean | null;
}

export const SOURCE_LABEL: Record<IdentitySource, string> = {
  crm: "CRM",
  shop: "E-commerce",
  loyalty: "Loyalty",
  support: "Support",
  esp: "Email platform",
};

const base = (source: IdentitySource, sourceId: string, updatedAt: string): IdentityRecord => ({
  key: `${source}:${sourceId}`,
  source,
  sourceId,
  firstName: null,
  lastName: null,
  email: null,
  emailCanon: null,
  phone: null,
  street: null,
  city: null,
  postcode: null,
  dob: null,
  updatedAt,
  espStatus: null,
  acceptsMarketing: null,
});

export function buildIdentityRecords(t: SourceTables): IdentityRecord[] {
  const out: IdentityRecord[] = [];
  const withEmail = (r: IdentityRecord, raw: string | null) => {
    r.email = normEmail(raw);
    r.emailCanon = canonicalEmail(r.email);
    return r;
  };

  for (const c of t.crm_contacts) {
    const r = withEmail(base("crm", c.crm_id, c.updated_at), c.email);
    r.firstName = normName(c.first_name);
    r.lastName = normName(c.last_name);
    r.phone = normPhone(c.phone);
    r.street = normStreet(c.street);
    r.city = normCity(c.city);
    r.postcode = normPostcode(c.postcode);
    r.dob = normDob(c.birth_date);
    out.push(r);
  }
  for (const c of t.shop_customers) {
    const r = withEmail(base("shop", c.shop_customer_id, c.updated_at), c.email);
    r.firstName = normName(c.first_name);
    r.lastName = normName(c.last_name);
    r.phone = normPhone(c.phone);
    r.street = normStreet(c.ship_address1);
    r.city = normCity(c.ship_city);
    r.postcode = normPostcode(c.ship_zip);
    r.acceptsMarketing = c.accepts_marketing;
    out.push(r);
  }
  for (const m of t.loyalty_members) {
    const r = withEmail(base("loyalty", m.member_no, `${m.joined_on}T00:00:00Z`), m.email);
    const { first, last } = splitFullName(m.full_name);
    r.firstName = first;
    r.lastName = last;
    r.phone = normPhone(m.mobile);
    r.postcode = normPostcode(m.postcode);
    r.dob = normDob(m.dob);
    out.push(r);
  }
  const requesters = new Map<string, IdentityRecord>();
  for (const tk of t.support_tickets) {
    let r = requesters.get(tk.requester_id);
    if (!r) {
      r = withEmail(base("support", tk.requester_id, tk.created_at), tk.requester_email);
      const { first, last } = splitFullName(tk.requester_name);
      r.firstName = first;
      r.lastName = last;
      requesters.set(tk.requester_id, r);
      out.push(r);
    }
    if (!r.phone) r.phone = normPhone(tk.requester_phone);
    if (tk.created_at > r.updatedAt) r.updatedAt = tk.created_at;
  }
  for (const s of t.esp_subscribers) {
    const r = withEmail(base("esp", s.subscriber_id, s.consent_updated_at), s.email);
    r.firstName = normName(s.first_name);
    r.espStatus = s.consent_status;
    out.push(r);
  }
  return out;
}
