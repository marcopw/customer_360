/**
 * Answer key for the behaviour planted in the data (ADR 0053). Each line is something an analyst should be
 * able to find in the shop, with the smallest size at which it still counts as findable. The eval gate fails
 * when a change to the generator washes one out, so the data cannot quietly go back to even shares.
 */
import { inTentBatch, isBlackFridayWeek } from "../data/behaviour";
import { AS_OF, DAY_MS } from "../data/random";
import type { PipelineOutput } from "../pipeline";
import type { OrderFact } from "../profile/order-facts";

export interface PatternCheck {
  id: string;
  /** What an analyst would say after finding it. */
  finding: string;
  ok: boolean;
  detail: string;
}

const share = <T,>(rows: T[], hit: (r: T) => boolean) => (rows.length ? rows.filter(hit).length / rows.length : 0);
const pc = (x: number) => `${(x * 100).toFixed(1)}%`;

export function checkPatterns(r: Pick<PipelineOutput, "orderFacts" | "lite" | "profiles"> & { warehouse: Pick<PipelineOutput["warehouse"], "clean"> }): PatternCheck[] {
  const placed = r.orderFacts.filter((o) => o.isPlaced === 1);
  const online = placed.filter((o) => o.channel !== "store");
  const { clean } = r.warehouse;
  const out: PatternCheck[] = [];
  /** A measure in one group against another, as a multiple. */
  const times = (id: string, finding: string, a: number, b: number, min: number) =>
    out.push({ id, finding, ok: b > 0 && a / b >= min, detail: `${pc(a)} against ${pc(b)} (×${(a / b).toFixed(1)}, at least ×${min})` });
  const month = (o: OrderFact) => Number(o.orderDate.slice(5, 7));
  const is = (c: string) => (o: OrderFact) => o.category === c;
  const inCity = (...cs: string[]) => (o: OrderFact) => cs.includes(o.city ?? "");
  const split = (rows: OrderFact[], f: (o: OrderFact) => boolean) => [rows.filter(f), rows.filter((o) => !f(o))] as const;

  const [bike, noBike] = split(placed, inCity("Utrecht", "Amsterdam", "Groningen", "Münster", "Gent"));
  times("cycling-cities", "Cycling sells in the bike cities: Amsterdam, Utrecht, Groningen, Gent and Münster", share(bike, is("cycling")), share(noBike, is("cycling")), 1.4);
  const [south, rest] = split(placed, inCity("München", "Nürnberg"));
  times("climbing-bavaria", "Climbing gear sells in Bavaria, close to the Alps", share(south, is("climbing")), share(rest, is("climbing")), 2.5);
  times("tents-season", "Tents are a May to July business", share(placed.filter((o) => month(o) >= 5 && month(o) <= 7), is("tents")), share(placed.filter((o) => month(o) >= 9 || month(o) <= 2), is("tents")), 2);
  times("jackets-season", "Jackets carry the autumn", share(placed.filter((o) => month(o) >= 9 && month(o) <= 11), is("jackets")), share(placed.filter((o) => month(o) >= 5 && month(o) <= 7), is("jackets")), 2);
  const year = (y: string) => placed.filter((o) => o.orderDate.startsWith(y));
  times("cycling-growth", "Cycling grows faster than the rest of the shop", share(year("2026"), is("cycling")), share([...year("2024"), ...year("2025")], is("cycling")), 1.2);
  times("app-growth", "The app takes over from the website", share(year("2026").filter((o) => o.channel !== "store"), (o) => o.channel === "app"), share(year("2024").filter((o) => o.channel !== "store"), (o) => o.channel === "app"), 1.2);

  // taste: does the category a customer bought most before say what comes next?
  const history = new Map<string, OrderFact[]>();
  for (const o of [...placed].sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.orderId.localeCompare(b.orderId))) history.set(o.profileId, [...(history.get(o.profileId) ?? []), o]);
  const overall = new Map<string, number>();
  for (const o of placed) overall.set(o.category, (overall.get(o.category) ?? 0) + 1 / placed.length);
  let tries = 0;
  let hits = 0;
  let byChance = 0;
  for (const os of history.values())
    for (let i = 2; i < os.length; i++) {
      const n = new Map<string, number>();
      for (const o of os.slice(0, i)) n.set(o.category, (n.get(o.category) ?? 0) + 1);
      const guess = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
      tries++;
      hits += Number(os[i].category === guess);
      byChance += overall.get(guess)!;
    }
  times("taste", "Customers have a taste: what they bought most before predicts the next order", hits / tries, byChance / tries, 1.6);
  const followed = (o: OrderFact) => history.get(o.profileId)!.some((x) => (x.category === "sleep" || x.category === "cooking") && x.orderId !== o.orderId && Date.parse(x.orderDate) - Date.parse(o.orderDate) > 0 && Date.parse(x.orderDate) - Date.parse(o.orderDate) <= 35 * DAY_MS);
  times("tent-then-sleep", "A tent is followed by a sleeping bag, mat or stove within five weeks", share(placed.filter(is("tents")), followed), share(placed.filter((o) => o.category !== "tents"), followed), 2.5);

  const returned = (o: OrderFact) => o.isReturned === 1;
  const fit = (o: OrderFact) => o.category === "footwear" || o.category === "jackets";
  times("returns-fit", "What has to fit comes back: footwear and jackets", share(online.filter(fit), returned), share(online.filter((o) => !fit(o)), returned), 2);
  times("returns-online", "Online orders come back more often than store orders", share(online, returned), share(placed.filter((o) => o.channel === "store"), returned), 1.7);
  times("returns-germany", "Germans send more back", share(online.filter((o) => o.country === "Germany"), returned), share(online.filter((o) => o.country === "Netherlands"), returned), 1.2);

  const reqOf = new Map(r.profiles.flatMap((p) => p.records.filter((x) => x.source === "support").map((x) => [x.key.slice(8), p.id] as const)));
  const faults = new Map<string, string[]>();
  for (const t of clean.support_tickets) if (t.category === "Product fault" && reqOf.has(t.requester_id)) faults.set(reqOf.get(t.requester_id)!, [...(faults.get(reqOf.get(t.requester_id)!) ?? []), t.created_at.slice(0, 10)]);
  const broke = (o: OrderFact) => (faults.get(o.profileId) ?? []).some((d) => d > o.orderDate && Date.parse(d) - Date.parse(o.orderDate) <= 125 * DAY_MS);
  const [batch, otherTents] = split(placed.filter(is("tents")), (o) => inTentBatch({ category: o.category, order_date: o.orderDate }));
  times("tent-batch", "Tents sold between May and July 2026 break: a bad batch", share(batch, broke), share(otherTents, broke), 2.5);

  const csat = (from: number, to: number) => {
    const xs = clean.support_tickets.filter((t) => t.csat !== null && t.csat >= 1 && t.csat <= 5 && t.first_response_hours >= from && t.first_response_hours < to).map((t) => t.csat!);
    return xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
  };
  const quick = csat(0, 2);
  const slow = csat(20, Infinity);
  out.push({ id: "slow-answers", finding: "A slow answer costs satisfaction", ok: quick - slow >= 0.8, detail: `CSAT ${quick.toFixed(2)} when answered within 2 hours, ${slow.toFixed(2)} after 20 hours or more (at least 0.8 apart)` });

  const source = new Map(clean.esp_subscribers.map((s) => [s.subscriber_id, s.signup_source]));
  const opens = (f: (s: string | undefined) => boolean) => {
    const rows = clean.email_events.filter((e) => f(source.get(e.subscriber_id)));
    return rows.filter((e) => e.type === "open").length / Math.max(1, rows.filter((e) => e.type === "sent").length);
  };
  times("competition-signups", "People who signed up to win something don't read the emails", opens((s) => s !== "competition"), opens((s) => s === "competition"), 1.4);

  const firstOpen = new Map<string, string>();
  for (const e of clean.email_events) if (e.type === "open") firstOpen.set(`${e.subscriber_id}|${e.campaign_id}`, e.ts);
  const clicks = clean.email_events.filter((e) => e.type === "click");
  const afterOpen = share(clicks, (e) => (firstOpen.get(`${e.subscriber_id}|${e.campaign_id}`) ?? "9") <= e.ts);
  out.push({ id: "click-after-open", finding: "Every click follows an open", ok: afterOpen === 1, detail: `${pc(afterOpen)} of ${clicks.length} clicks` });
  const windowStart = new Date(AS_OF.getTime() - 179 * DAY_MS).toISOString();
  const checkouts = new Set(clean.web_events.filter((e) => e.event === "checkout").map((e) => `${e.user_id}|${e.category}|${e.ts.slice(0, 10)}`));
  const recent = clean.shop_orders.filter((o) => o.channel !== "store" && o.order_date > windowStart && o.order_date <= AS_OF.toISOString());
  const visited = share(recent, (o) => checkouts.has(`${o.shop_customer_id}|${o.category}|${o.order_date.slice(0, 10)}`));
  out.push({ id: "order-after-checkout", finding: "Online orders have a checkout behind them, in the same category on the same day", ok: visited >= 0.9, detail: `${pc(visited)} of ${recent.length} online orders in the last 180 days (at least 90%)` });

  const discounted = (o: OrderFact) => o.discountEur > 0;
  const [bf, normal] = split(placed, (o) => isBlackFridayWeek(new Date(`${o.orderDate}T00:00:00Z`)));
  times("black-friday", "In Black Friday week most orders carry a discount", share(bf, discounted), share(normal, discounted), 2.5);
  const revenue = r.lite.map((p) => p.revenue).sort((a, b) => b - a);
  const top = revenue.slice(0, Math.ceil(revenue.length / 10)).reduce((s, x) => s + x, 0) / revenue.reduce((s, x) => s + x, 0);
  out.push({ id: "concentration", finding: "A tenth of the customers bring in almost half of the revenue", ok: top >= 0.4, detail: `${pc(top)} of revenue (at least 40%)` });

  const members = r.profiles.filter((p) => p.loyalty).map((p) => [p.orders.revenue, p.loyalty!.points] as const);
  const rank = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return xs.map((x) => (s.indexOf(x) + s.lastIndexOf(x)) / 2);
  };
  const [x, y] = [rank(members.map((m) => m[0])), rank(members.map((m) => m[1]))];
  const mean = (x.length - 1) / 2;
  const cov = x.reduce((s, v, i) => s + (v - mean) * (y[i] - mean), 0);
  const corr = cov / Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) * y.reduce((s, v) => s + (v - mean) ** 2, 0));
  out.push({ id: "points-follow-spend", finding: "Loyalty points follow what a member spent", ok: corr >= 0.6, detail: `rank correlation ${corr.toFixed(2)} (at least 0.6)` });
  return out;
}
