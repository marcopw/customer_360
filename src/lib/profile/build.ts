/**
 * Builds golden 360 profiles from identity clusters: survivorship for identity, then
 * behaviour joined from every system through the source keys in the cluster.
 */
import { NBA_RULES } from "./nba-rules";
import { AS_OF, daysBetween } from "../data/random";
import { eur } from "../money";
import { postcodeCountry } from "../resolution/normalize";
import { CAMPAIGNS, CATEGORIES, CITIES, COUNTRY_NAMES, STORES } from "../data/reference";
import type { SourceTables } from "../data/types";
import type { IdentityRecord } from "../resolution/records";
import { surviveIdentity } from "../resolution/survivorship";
import type { Profile, ProfileLite, Segment, TimelineEvent } from "./types";

const round2 = (x: number) => Math.round(x * 100) / 100;
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const catLabel = (id: string) => CATEGORIES.find((c) => c.id === id)?.label ?? id;

export function assignSegment(orders: number, recencyDays: number | null, firstOrderDays: number | null): Segment {
  if (!orders || recencyDays === null) return "Prospect";
  if (firstOrderDays !== null && firstOrderDays <= 90 && orders <= 2) return "New";
  if (recencyDays <= 90 && orders >= 6) return "Champion";
  if (recencyDays <= 180 && orders >= 3) return "Loyal";
  if (recencyDays > 365) return "Lapsed";
  if (recencyDays > 180 && orders >= 2) return "At risk";
  return "Promising";
}

const quintile = (value: number, sorted: number[]) => {
  if (!sorted.length) return 1;
  let lo = 0;
  while (lo < sorted.length && sorted[lo] <= value) lo++;
  return Math.min(5, Math.max(1, Math.ceil((lo / sorted.length) * 5)));
};

export function buildProfiles(
  tables: SourceTables,
  records: IdentityRecord[],
  clusterOf: Int32Array,
  recordToPerson: Record<string, string>,
): Profile[] {
  const clusters = new Map<number, IdentityRecord[]>();
  records.forEach((r, i) => {
    const list = clusters.get(clusterOf[i]) ?? [];
    list.push(r);
    clusters.set(clusterOf[i], list);
  });

  const ordersByShop = groupBy(tables.shop_orders, (o) => o.shop_customer_id);
  const ticketsByReq = groupBy(tables.support_tickets, (t) => t.requester_id);
  const emailBySub = groupBy(tables.email_events, (e) => e.subscriber_id);
  const webByUser = groupBy(
    tables.web_events.filter((e) => e.user_id),
    (e) => e.user_id!,
  );
  const loyaltyById = new Map(tables.loyalty_members.map((m) => [m.member_no, m]));

  const profiles: Profile[] = [];
  let seq = 0;
  // Stable order: clusters sorted by their smallest record key.
  const ordered = [...clusters.values()].sort((a, b) => minKey(a).localeCompare(minKey(b)));
  for (const recs of ordered) {
    const id = `K-${String(++seq).padStart(5, "0")}`;
    const identity = surviveIdentity(recs);
    const ids = (src: string) => recs.filter((r) => r.source === src).map((r) => r.sourceId);
    const shopIds = ids("shop");

    // ---- orders ----
    const orders = shopIds.flatMap((s) => ordersByShop.get(s) ?? []);
    const fulfilled = orders.filter((o) => o.status === "fulfilled");
    const revenue = round2(fulfilled.reduce((s, o) => s + o.total_eur - o.discount_eur, 0));
    const dates = orders.filter((o) => o.status !== "cancelled").map((o) => o.order_date).sort();
    const byCategory: Record<string, number> = {};
    const byChannel: Record<string, number> = {};
    for (const o of fulfilled) {
      byCategory[o.category] = round2((byCategory[o.category] ?? 0) + o.total_eur - o.discount_eur);
      byChannel[o.channel] = (byChannel[o.channel] ?? 0) + 1;
    }
    const orderCount = dates.length;
    const recencyDays = dates.length ? daysBetween(dates[dates.length - 1], AS_OF) : null;
    const firstDays = dates.length ? daysBetween(dates[0], AS_OF) : null;

    // ---- loyalty ----
    const loy = ids("loyalty")
      .map((x) => loyaltyById.get(x))
      .filter((m) => m !== undefined)
      .sort((a, b) => b.points - a.points)[0];

    // ---- support ----
    const tickets = ids("support").flatMap((r) => ticketsByReq.get(r) ?? []);
    const csats = tickets.map((t) => t.csat).filter((c): c is number => c !== null && c >= 1 && c <= 5);
    const avgCsat = csats.length ? round2(csats.reduce((s, x) => s + x, 0) / csats.length) : null;
    const lowCsat = csats.some((c) => c <= 2);
    const openTickets = tickets.filter((t) => t.status !== "solved").length;

    // ---- email ----
    const evs = ids("esp").flatMap((s) => emailBySub.get(s) ?? []);
    const sent = evs.filter((e) => e.type === "sent").length;
    const opens = evs.filter((e) => e.type === "open").length;
    const clicks = evs.filter((e) => e.type === "click").length;
    const espStatuses = recs.filter((r) => r.source === "esp").map((r) => r.espStatus);
    const emailStatus = espStatuses.includes("unsubscribed")
      ? "unsubscribed"
      : espStatuses.includes("bounced")
        ? "bounced"
        : espStatuses.includes("subscribed")
          ? "subscribed"
          : "none";

    // ---- web ----
    const web = shopIds.flatMap((s) => webByUser.get(s) ?? []);
    const sessionStarts = web.filter((e) => e.event === "page_view" || e.event === "app_open");
    const lastSeen = web.length ? web.reduce((m, e) => (e.ts > m && e.ts <= AS_OF.toISOString() ? e.ts : m), "") || null : null;
    const sessions30d = sessionStarts.filter((e) => daysBetween(e.ts, AS_OF) <= 30 && daysBetween(e.ts, AS_OF) >= 0).length;
    const webCats = countBy(web.filter((e) => e.category), (e) => e.category!);

    // ---- scores ----
    const tenureDays = Math.max(1, ...recs.map((r) => daysBetween(r.updatedAt, AS_OF)), firstDays ?? 0);
    const churnRisk =
      orderCount === 0
        ? 0.5
        : sigmoid(-2.4 + 0.0075 * (recencyDays ?? 0) - 0.22 * Math.min(orderCount, 10) + (lowCsat ? 0.9 : 0) + (emailStatus === "unsubscribed" ? 0.5 : 0) - (sessions30d > 0 ? 0.5 : 0));
    const yearsActive = Math.max(0.5, (firstDays ?? 0) / 365);
    const aov = orderCount ? round2(revenue / Math.max(1, fulfilled.length)) : 0;
    const predicted12m = round2((fulfilled.length / yearsActive) * aov * (1 - churnRisk));
    const topCategory = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0]?.[0] ?? Object.entries(webCats).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const segment = assignSegment(orderCount, recencyDays, firstDays);

    const first = identity.firstName.value ?? "";
    const last = identity.lastName.value ?? "";
    const city = identity.city.value ?? cityFromPostcode(identity.postcode.value);
    const dob = identity.dob.value;

    const dqFlags: string[] = [];
    if (identity.emailConsent.conflict) dqFlags.push("Consent conflict: checkout opt-in contradicts an email unsubscribe");
    if (new Set(recs.map((r) => r.postcode).filter(Boolean)).size > 1) dqFlags.push("Multiple postcodes across systems (possible move)");
    if (recs.filter((r) => r.source === "shop").length > 1) dqFlags.push("Several web shop accounts (guest checkout duplicates)");
    if (recs.filter((r) => r.source === "crm").length > 1) dqFlags.push("Duplicate CRM contacts");
    if (!identity.email.value) dqFlags.push("No valid email on any system");

    const profile: Profile = {
      id,
      name: `${first} ${last}`.trim() || "(unnamed)",
      identity,
      city,
      region: CITIES.find((c) => c.city === city)?.region ?? null,
      country: CITIES.find((c) => c.city === city)?.country ?? postcodeCountry(identity.postcode.value),
      age: dob ? Math.floor(daysBetween(dob, AS_OF) / 365.25) : null,
      records: recs.map((r) => ({ key: r.key, source: r.source })),
      sources: [...new Set(recs.map((r) => r.source))],
      householdId: "",
      householdSize: 1,
      orders: {
        count: orderCount,
        revenue,
        aov,
        first: dates[0] ?? null,
        last: dates[dates.length - 1] ?? null,
        returns: orders.filter((o) => o.status === "returned").length,
        fulfilled: fulfilled.length,
        byCategory,
        byChannel,
        shopAccounts: shopIds.length,
      },
      loyalty: loy ? { tier: loy.tier, points: loy.points, homeStore: STORES.find((s) => s.id === loy.home_store)?.name ?? loy.home_store } : null,
      support: { tickets: tickets.length, open: openTickets, avgCsat, lastTicket: tickets.map((t) => t.created_at).sort().pop() ?? null, lowCsat },
      email: { status: emailStatus, sent, opens, clicks, openRate: sent ? round2(opens / sent) : 0, clickRate: sent ? round2(clicks / sent) : 0 },
      web: {
        sessions: sessionStarts.length,
        sessions30d,
        lastSeen,
        cartAdds: web.filter((e) => e.event === "add_to_cart").length,
        checkouts: web.filter((e) => e.event === "checkout").length,
        topCategory: Object.entries(webCats).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      },
      recencyDays,
      tenureDays,
      rfm: { r: 0, f: 0, m: 0 },
      segment,
      clv: { historical: revenue, predicted12m, total: round2(revenue + predicted12m) },
      churnRisk: round2(churnRisk),
      churnBand: churnRisk >= 0.6 ? "high" : churnRisk >= 0.3 ? "medium" : "low",
      topCategory,
      nba: { action: "", reason: "", channel: "", rule: "", inputs: [] },
      consent: { email: identity.emailConsent.value, rule: identity.emailConsent.rule, conflict: identity.emailConsent.conflict },
      dqFlags,
      timeline: buildTimeline(orders, tickets, evs, web, loy?.joined_on ?? null),
      truthPersons: [...new Set(recs.map((r) => recordToPerson[r.key]).filter(Boolean))],
    };
    profiles.push(profile);
  }

  // RFM quintiles across buyers
  const buyers = profiles.filter((p) => p.orders.count > 0);
  const rs = buyers.map((p) => -(p.recencyDays ?? 9999)).sort((a, b) => a - b);
  const fs = buyers.map((p) => p.orders.count).sort((a, b) => a - b);
  const ms = buyers.map((p) => p.orders.revenue).sort((a, b) => a - b);
  for (const p of buyers) p.rfm = { r: quintile(-(p.recencyDays ?? 9999), rs), f: quintile(p.orders.count, fs), m: quintile(p.orders.revenue, ms) };

  // Households: same normalised street + postcode
  const hh = groupBy(
    profiles.filter((p) => p.identity.postcode.value && p.identity.street.value),
    (p) => `${p.identity.street.value}|${p.identity.postcode.value}`,
  );
  let hseq = 0;
  for (const members of hh.values()) {
    const hid = `HH-${String(++hseq).padStart(5, "0")}`;
    for (const m of members) {
      m.householdId = hid;
      m.householdSize = members.length;
    }
  }
  for (const p of profiles) if (!p.householdId) p.householdId = `HH-${String(++hseq).padStart(5, "0")}`;

  const clvP90 = [...profiles.map((p) => p.clv.total)].sort((a, b) => a - b)[Math.floor(profiles.length * 0.9)];
  for (const p of profiles) p.nba = nextBestAction(p, clvP90);
  return profiles;
}

export { NBA_RULES };

export function nextBestAction(p: Profile, highValueClv: number): Profile["nba"] {
  const cat = p.topCategory ? catLabel(p.topCategory).toLowerCase() : "new season kit";
  const channel = p.consent.email ? "Email" : p.web.sessions30d > 0 ? "App push" : "Store or paid social";
  const base = [`Segment: ${p.segment}`, `Email consent: ${p.consent.email ? "yes" : "no"}`];
  const out = (rule: string, action: string, reason: string, ch: string, inputs: string[]): Profile["nba"] => ({ action, reason, channel: ch, rule, inputs });
  if (p.support.open > 0 && p.support.lowCsat)
    return out("R1", "Service recovery call", "Open ticket and a low satisfaction score: fix the issue before any marketing", "Customer service", [`Open tickets: ${p.support.open}`, "Low CSAT: yes"]);
  switch (p.segment) {
    case "Champion":
      return out("R2", `Early access to the new ${cat} range`, "Top recency and frequency; reward rather than discount", channel, [...base, `Top category: ${cat}`]);
    case "Loyal":
      return p.loyalty
        ? out("R3", "Loyalty tier upgrade nudge", `${p.loyalty.tier} member buying regularly`, channel, [...base, `Loyalty tier: ${p.loyalty.tier}`])
        : out("R4", "Invite to the loyalty programme", "Regular buyer without a loyalty card", channel, [...base, "Loyalty member: no"]);
    case "At risk":
      return p.clv.total >= highValueClv
        ? out("R5", "Personal win-back offer, 15% off", "High lifetime value and 6 to 12 months since the last order", channel, [...base, `Lifetime value: ${Math.round(p.clv.total)} (top 10% from ${Math.round(highValueClv)})`])
        : out("R6", `Win-back content: ${cat} care guide`, "Purchases slowing down; re-engage without margin cost", channel, [...base, `Lifetime value: ${Math.round(p.clv.total)} (below top 10% at ${Math.round(highValueClv)})`]);
    case "Lapsed":
      return out("R7", "Reactivation journey", "No order for over a year", p.consent.email ? "Email" : "Paid social (customer match)", [...base, `Days since last order: ${p.recencyDays ?? "never"}`]);
    case "New":
      return out("R8", `Onboarding series for ${cat}`, "First order in the last 90 days; second order is the key milestone", channel, [...base, `Top category: ${cat}`]);
    case "Prospect":
      return p.web.cartAdds > 0
        ? out("R9", "Abandoned basket reminder", "Added to basket but never ordered", channel, [...base, `Basket adds: ${p.web.cartAdds}`])
        : out("R10", "Welcome offer on first order", "Known contact who has not bought yet", channel, [...base, "Basket adds: 0"]);
    default:
      return out("R11", `Cross-sell around ${cat}`, "Recent buyer with one or two orders", channel, [...base, `Orders: ${p.orders.count}`]);
  }
}

function buildTimeline(
  orders: SourceTables["shop_orders"],
  tickets: SourceTables["support_tickets"],
  emails: SourceTables["email_events"],
  web: SourceTables["web_events"],
  loyaltyJoined: string | null,
): TimelineEvent[] {
  const ev: TimelineEvent[] = [];
  for (const o of orders)
    ev.push({ ts: o.order_date, system: "E-commerce", type: o.status === "fulfilled" ? "Order" : `Order ${o.status}`, detail: `${catLabel(o.category)}, ${eur(o.total_eur, 2)} via ${o.channel}` });
  for (const t of tickets) ev.push({ ts: t.created_at, system: "Support", type: "Ticket", detail: `${t.category} by ${t.channel}${t.csat ? `, CSAT ${t.csat}` : ""}` });
  for (const e of emails)
    if (e.type !== "sent")
      ev.push({ ts: e.ts, system: "Email", type: e.type[0].toUpperCase() + e.type.slice(1), detail: CAMPAIGNS.find((c) => c.id === e.campaign_id)?.name ?? "Preference centre" });
  const days = new Set<string>();
  for (const w of web) {
    const d = w.ts.slice(0, 10);
    if (days.has(d) || w.ts > AS_OF.toISOString()) continue;
    days.add(d);
    ev.push({ ts: w.ts, system: "Web and app", type: "Visit", detail: `${w.device.replace("_", " ")}${w.category ? `, browsed ${catLabel(w.category).toLowerCase()}` : ""}` });
  }
  if (loyaltyJoined) ev.push({ ts: `${loyaltyJoined}T12:00:00Z`, system: "Loyalty", type: "Joined", detail: "Enrolled in Kestrel Rewards" });
  return ev
    .filter((e) => e.ts <= AS_OF.toISOString())
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, 30);
}

function cityFromPostcode(pc: string | null): string | null {
  const country = postcodeCountry(pc);
  if (!country) return null;
  const n = Number(pc!.slice(0, country === "NL" ? 4 : pc!.length));
  return CITIES.find((c) => c.country === country && n >= c.postcodeRange[0] && n <= c.postcodeRange[1])?.city ?? null;
}

function minKey(recs: IdentityRecord[]) {
  return recs.reduce((m, r) => (r.key < m ? r.key : m), recs[0].key);
}

export function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const l = m.get(k);
    if (l) l.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function countBy<T>(items: T[], key: (t: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) out[key(it)] = (out[key(it)] ?? 0) + 1;
  return out;
}

export function toLite(p: Profile): ProfileLite {
  return {
    id: p.id,
    name: p.name,
    email: p.identity.email.value,
    phone: p.identity.phone.value,
    city: p.city,
    region: p.region,
    country: p.country ? COUNTRY_NAMES[p.country] : null,
    segment: p.segment,
    orders: p.orders.count,
    revenue: p.orders.revenue,
    clv: p.clv.total,
    churnRisk: p.churnRisk,
    churnBand: p.churnBand,
    recencyDays: p.recencyDays,
    topCategory: p.topCategory,
    emailConsent: p.consent.email,
    consentConflict: p.consent.conflict,
    loyaltyTier: p.loyalty?.tier ?? null,
    tickets: p.support.tickets,
    avgCsat: p.support.avgCsat,
    sources: p.sources,
    records: p.records.length,
    householdSize: p.householdSize,
    householdId: p.householdId,
    sessions30d: p.web.sessions30d,
    nba: p.nba.action,
    nbaRule: p.nba.rule,
    postcode: p.identity.postcode.value,
    age: p.age,
    fulfilledOrders: p.orders.fulfilled,
    returns: p.orders.returns,
    aov: p.orders.aov,
    categories: Object.keys(p.orders.byCategory).sort(),
    emailSent: p.email.sent,
    emailOpens: p.email.opens,
  };
}
