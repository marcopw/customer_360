import type { IdentitySource } from "../resolution/records";
import type { GoldenIdentity } from "../resolution/survivorship";

export type Segment = "Champion" | "Loyal" | "New" | "Promising" | "At risk" | "Lapsed" | "Prospect";

export const SEGMENTS: Segment[] = ["Champion", "Loyal", "New", "Promising", "At risk", "Lapsed", "Prospect"];

export const SEGMENT_DEFINITIONS: Record<Segment, string> = {
  Champion: "Ordered in the last 90 days and 6 or more orders in total",
  Loyal: "Ordered in the last 180 days and 3 or more orders",
  New: "First order in the last 90 days and no more than 2 orders",
  Promising: "Recent but infrequent buyers that do not fit another segment",
  "At risk": "Last order 181 to 365 days ago and 2 or more orders",
  Lapsed: "No order for more than 365 days",
  Prospect: "Known contact who has never ordered",
};

export interface TimelineEvent {
  ts: string;
  system: string;
  type: string;
  detail: string;
  /** What the source system recorded beyond the line, shown when the event is opened. Nothing personal. */
  facts: { label: string; value: string }[];
  /** A visit's steps in order, with the time of day (UTC). */
  steps?: { time: string; label: string }[];
}

export interface Profile {
  id: string;
  name: string;
  identity: GoldenIdentity;
  city: string | null;
  region: string | null;
  country: "NL" | "BE" | "DE" | null;
  age: number | null;
  records: { key: string; source: IdentitySource }[];
  sources: IdentitySource[];
  householdId: string;
  householdSize: number;
  orders: {
    count: number;
    revenue: number;
    aov: number;
    first: string | null;
    last: string | null;
    returns: number;
    fulfilled: number;
    byCategory: Record<string, number>;
    byChannel: Record<string, number>;
    shopAccounts: number;
  };
  loyalty: { tier: string; points: number; homeStore: string } | null;
  support: { tickets: number; open: number; avgCsat: number | null; lastTicket: string | null; lowCsat: boolean };
  email: { status: "subscribed" | "unsubscribed" | "bounced" | "none"; sent: number; opens: number; clicks: number; openRate: number; clickRate: number };
  web: { sessions: number; sessions30d: number; lastSeen: string | null; cartAdds: number; checkouts: number; topCategory: string | null };
  recencyDays: number | null;
  tenureDays: number;
  rfm: { r: number; f: number; m: number };
  segment: Segment;
  clv: { historical: number; predicted12m: number; total: number };
  churnRisk: number;
  churnBand: "low" | "medium" | "high";
  topCategory: string | null;
  nba: { action: string; reason: string; channel: string; rule: string; inputs: string[] };
  consent: { email: boolean; rule: string; conflict: boolean };
  dqFlags: string[];
  timeline: TimelineEvent[];
  /** Synthetic answer key, shown for transparency: real people inside this cluster. */
  truthPersons: string[];
}

export interface ProfileLite {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  segment: Segment;
  orders: number;
  revenue: number;
  clv: number;
  churnRisk: number;
  churnBand: Profile["churnBand"];
  recencyDays: number | null;
  topCategory: string | null;
  emailConsent: boolean;
  consentConflict: boolean;
  loyaltyTier: string | null;
  /** Points on all loyalty cards of the customer together. Null without a card. */
  loyaltyPoints: number | null;
  tickets: number;
  avgCsat: number | null;
  sources: IdentitySource[];
  records: number;
  householdSize: number;
  householdId: string;
  sessions30d: number;
  nba: string;
  nbaRule: string;
  postcode: string | null;
  age: number | null;
  fulfilledOrders: number;
  /** Orders with status returned (cancelled orders are excluded everywhere). */
  returns: number;
  aov: number;
  categories: string[];
  emailSent: number;
  emailOpens: number;
}
