/**
 * Dated events linked to golden profiles (ADR 0042): what happened to a customer and when, so a
 * question can put events in order ("bought within two weeks of opening an email").
 *
 * Nothing personal is carried over. Names, emails and phone numbers stay in staging, and so do the
 * source systems' own ids of a person (subscriber, requester, device), which would identify them.
 */
import { CAMPAIGNS, STORES } from "../data/reference";
import { eventCalendarRows } from "../data/causal";
import type { SourceTables } from "../data/types";
import type { Profile } from "./types";

export interface EmailEventFact {
  profileId: string | null;
  campaignId: string;
  campaignName: string | null;
  eventType: string;
  eventDate: string;
  eventAt: string;
}
export interface TicketFact {
  ticketId: string;
  profileId: string | null;
  openedDate: string;
  openedAt: string;
  channel: string;
  category: string;
  status: string;
  csat: number | null;
  firstResponseHours: number;
}
export interface WebEventFact {
  eventId: string;
  profileId: string | null;
  eventDate: string;
  eventAt: string;
  eventType: string;
  category: string | null;
  device: string;
}
export interface LoyaltyCardFact {
  profileId: string | null;
  joinedOn: string;
  tier: string;
  points: number;
  homeStore: string;
}
export interface EventFacts {
  email: EmailEventFact[];
  tickets: TicketFact[];
  web: WebEventFact[];
  /** One row per loyalty card. Not an event, but dated by its enrolment and linked the same way. */
  cards: LoyaltyCardFact[];
}

const day = (ts: string) => ts.slice(0, 10);

/** One row per source event that passed the contract checks. Events nobody can be linked to keep a null profile, so totals still match the source. */
export function buildEventFacts(tables: Pick<SourceTables, "email_events" | "support_tickets" | "web_events" | "loyalty_members">, profiles: Profile[]): EventFacts {
  const owner = new Map<string, string>();
  for (const p of profiles) for (const r of p.records) owner.set(r.key, p.id);
  const names = new Map<string, string>([...CAMPAIGNS.map((c): [string, string] => [c.id, c.name]), ...eventCalendarRows().map((e): [string, string] => [e.event_id, e.name])]);
  return {
    email: tables.email_events.map((e) => ({ profileId: owner.get(`esp:${e.subscriber_id}`) ?? null, campaignId: e.campaign_id, campaignName: names.get(e.campaign_id) ?? null, eventType: e.type, eventDate: day(e.ts), eventAt: e.ts })),
    tickets: tables.support_tickets.map((t) => ({
      ticketId: t.ticket_id,
      profileId: owner.get(`support:${t.requester_id}`) ?? null,
      openedDate: day(t.created_at),
      openedAt: t.created_at,
      channel: t.channel,
      category: t.category,
      status: t.status,
      csat: t.csat,
      firstResponseHours: t.first_response_hours,
    })),
    web: tables.web_events.map((e) => ({ eventId: e.event_id, profileId: e.user_id ? (owner.get(`shop:${e.user_id}`) ?? null) : null, eventDate: day(e.ts), eventAt: e.ts, eventType: e.event, category: e.category, device: e.device })),
    cards: tables.loyalty_members.map((m) => ({ profileId: owner.get(`loyalty:${m.member_no}`) ?? null, joinedOn: m.joined_on, tier: m.tier, points: m.points, homeStore: STORES.find((s) => s.id === m.home_store)?.name ?? m.home_store })),
  };
}
