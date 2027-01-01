/**
 * The unified timeline of one customer: one line per event, and the facts behind it for when a
 * visitor opens it. Only what the source systems recorded; events are never linked as cause and
 * effect, because the data does not support that (ADR 0052).
 */
import { eventCalendarRows } from "../data/causal";
import { AS_OF } from "../data/random";
import { CAMPAIGNS, CATEGORIES, STORES } from "../data/reference";
import type { EmailEvent, LoyaltyMember, ShopOrder, SupportTicket, WebEvent } from "../data/types";
import { eur, num, pct } from "../money";
import type { TimelineEvent } from "./types";

/** A pause longer than this starts a new visit. The source has no session id; 30 minutes is the usual web analytics rule. */
const VISIT_GAP_MS = 30 * 60_000;

const STEP_LABELS: Record<WebEvent["event"], string> = {
  page_view: "Opened the site",
  app_open: "Opened the app",
  product_view: "Viewed a product",
  search: "Searched",
  add_to_cart: "Added to basket",
  checkout: "Reached checkout",
};

const catLabel = (id: string) => CATEGORIES.find((c) => c.id === id)?.label ?? id;
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
const ms = (ts: string) => new Date(ts).getTime();

/** "3 hours", "2 days": how long after the send something happened. */
function elapsed(from: string, to: string): string {
  const hours = (ms(to) - ms(from)) / 3_600_000;
  if (hours < 1) return "less than an hour";
  const [n, unit] = hours < 48 ? [Math.round(hours), "hour"] : [Math.round(hours / 24), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** Splits one customer's web events into visits: same account and device, no pause over 30 minutes. */
export function splitVisits(web: WebEvent[]): WebEvent[][] {
  const open = new Map<string, WebEvent[]>();
  const visits: WebEvent[][] = [];
  for (const e of [...web].sort((a, b) => a.ts.localeCompare(b.ts))) {
    const key = `${e.user_id}|${e.device}`;
    const current = open.get(key);
    if (current && ms(e.ts) - ms(current[current.length - 1].ts) <= VISIT_GAP_MS) current.push(e);
    else {
      const visit = [e];
      open.set(key, visit);
      visits.push(visit);
    }
  }
  return visits;
}

/** Campaigns with at least one open. For the others, an email without an open says nothing about the customer. */
export const campaignsWithOpens = (emails: EmailEvent[]): Set<string> => new Set(emails.filter((e) => e.type === "open").map((e) => e.campaign_id));

const campaignNames = new Map<string, string>([...CAMPAIGNS.map((c): [string, string] => [c.id, c.name]), ...eventCalendarRows().map((e): [string, string] => [e.event_id, e.name])]);

function orderEvent(o: ShopOrder): TimelineEvent {
  const facts = [
    { label: "Order", value: o.order_id },
    { label: "Items", value: num(o.items) },
    { label: "Discount", value: o.discount_eur > 0 ? `${eur(o.discount_eur, 2)} (${pct(o.discount_eur / o.total_eur, 0)})` : "none" },
    o.status === "fulfilled" ? { label: "After discount", value: eur(o.total_eur - o.discount_eur, 2) } : { label: "Counts as revenue", value: `no, ${o.status}` },
  ];
  if (o.channel === "store") facts.push({ label: "Store", value: STORES.find((s) => s.id === o.store_id)?.name ?? "unknown" });
  return { ts: o.order_date, system: "E-commerce", type: o.status === "fulfilled" ? "Order" : `Order ${o.status}`, detail: `${catLabel(o.category)}, ${eur(o.total_eur, 2)} via ${o.channel}`, facts };
}

function ticketEvent(t: SupportTicket): TimelineEvent {
  const score = t.csat !== null && t.csat >= 1 && t.csat <= 5 ? t.csat : null;
  return {
    ts: t.created_at,
    system: "Support",
    type: "Ticket",
    detail: `${t.category} by ${t.channel}${score ? `, CSAT ${score}` : ""}`,
    facts: [
      { label: "Ticket", value: t.ticket_id },
      { label: "Status", value: t.status },
      { label: "First response", value: `after ${num(t.first_response_hours, 1)} hours` },
      { label: "Satisfaction", value: score ? `${score} out of 5` : t.csat === null ? "not rated" : "no valid score" },
    ],
  };
}

function emailEvents(emails: EmailEvent[], tracked: Set<string>): TimelineEvent[] {
  const of = (e: EmailEvent, type: EmailEvent["type"]) => emails.find((x) => x.type === type && x.campaign_id === e.campaign_id && x.subscriber_id === e.subscriber_id);
  const out: TimelineEvent[] = [];
  for (const e of emails) {
    const detail = campaignNames.get(e.campaign_id) ?? "Preference centre";
    const line = { ts: e.ts, system: "Email", type: capital(e.type), detail };
    if (e.type === "sent") {
      // An email with a later event is shown by that event, which names the send time.
      if (of(e, "open") || of(e, "click") || of(e, "bounce")) continue;
      const known = tracked.has(e.campaign_id);
      out.push({ ...line, detail: known ? `${detail}, not opened` : detail, facts: [{ label: "Opened", value: known ? "no" : "not recorded for this campaign" }] });
      continue;
    }
    const sent = of(e, "sent");
    const facts = sent ? [{ label: "Sent", value: `${sent.ts.slice(0, 10)} ${sent.ts.slice(11, 16)}` }] : [];
    if (sent && e.type === "open") facts.push({ label: "Opened", value: `after ${elapsed(sent.ts, e.ts)}` }, { label: "Clicked", value: of(e, "click") ? "yes" : "no" });
    if (sent && e.type === "click") facts.push({ label: "Clicked", value: `after ${elapsed(sent.ts, e.ts)}` });
    out.push({ ...line, facts });
  }
  return out;
}

function visitEvent(visit: WebEvent[]): TimelineEvent {
  const categories = [...new Set(visit.flatMap((e) => (e.category ? [catLabel(e.category)] : [])))];
  const did = (event: WebEvent["event"]) => visit.some((e) => e.event === event);
  const reached = did("checkout") ? ", reached checkout" : did("add_to_cart") ? ", added to basket" : "";
  return {
    ts: visit[0].ts,
    system: "Web and app",
    type: "Visit",
    detail: `${visit[0].device.replace("_", " ").replace("ios", "iOS").replace("android", "Android")}${categories.length ? `, browsed ${categories.join(" and ").toLowerCase()}` : ""}${reached}`,
    facts: [],
    steps: visit.map((e) => ({ time: e.ts.slice(11, 16), label: `${STEP_LABELS[e.event]}${e.category ? ` in ${catLabel(e.category)}` : ""}` })),
  };
}

export function buildTimeline(
  orders: ShopOrder[],
  tickets: SupportTicket[],
  emails: EmailEvent[],
  web: WebEvent[],
  loyalty: LoyaltyMember | undefined,
  tracked: Set<string>,
): TimelineEvent[] {
  const now = AS_OF.toISOString();
  const ev: TimelineEvent[] = [
    ...orders.map(orderEvent),
    ...tickets.map(ticketEvent),
    ...emailEvents(emails, tracked),
    ...splitVisits(web.filter((w) => w.ts <= now)).map(visitEvent),
  ];
  if (loyalty)
    ev.push({
      ts: `${loyalty.joined_on}T12:00:00Z`,
      system: "Loyalty",
      type: "Joined",
      detail: "Enrolled in Kestrel Rewards",
      facts: [
        { label: "Tier today", value: loyalty.tier },
        { label: "Points on this card today", value: num(loyalty.points) },
        { label: "Home store", value: STORES.find((s) => s.id === loyalty.home_store)?.name ?? loyalty.home_store },
      ],
    });
  return ev.filter((e) => e.ts <= now).sort((a, b) => b.ts.localeCompare(a.ts));
}
