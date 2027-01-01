/**
 * How Kestrel's customers behave: what they like, when they buy, what they pay and what goes wrong.
 *
 * Earlier versions drew every order independently from flat lists, so each category had the same share
 * and no breakdown said anything. Here each person has an interest (hiker, cyclist, climber, young family,
 * festival camper, gift buyer) that follows from where they live and how old they are. The interest drives
 * categories, and season, price level, channel, returns, visits, email opens and support tickets follow
 * from the person and the order. The patterns that must stay findable are listed and checked in
 * ../evals/patterns.ts (ADR 0053).
 */
import { AS_OF, DAY_MS, type Rng } from "./random";
import { CATEGORIES, STORES, type Country } from "./reference";
import type { Persona, ShopOrder, WebEvent } from "./types";

export type Interest = "hiker" | "family" | "cyclist" | "climber" | "festival" | "gift";

/** Share of orders per category, in the order of CATEGORIES:
 *  tents, footwear, jackets, packs, sleep, climbing, cycling, cooking, kids, accessories */
const TASTE: Record<Interest, number[]> = {
  hiker: [3, 27, 23, 15, 6, 1, 1, 5, 1, 18],
  family: [11, 11, 10, 4, 12, 0.5, 5, 12, 26, 8.5],
  cyclist: [2, 3, 18, 5, 2, 0.5, 52, 2, 2, 13.5],
  climber: [4, 11, 15, 11, 4, 43, 2, 2, 0.5, 7.5],
  festival: [33, 3, 5, 9, 27, 0.5, 2, 12, 0.5, 8],
  gift: [1, 4, 8, 5, 3, 2, 5, 9, 23, 40],
};
const INTERESTS = Object.keys(TASTE) as Interest[];

/** Starting share of each interest, then what city and age do to it. */
const INTEREST_BASE: Record<Interest, number> = { hiker: 31, family: 22, cyclist: 17, climber: 8, festival: 11, gift: 11 };
const CITY_TILT: Record<string, Partial<Record<Interest, number>>> = {
  Amsterdam: { cyclist: 1.9, family: 0.7 },
  Utrecht: { cyclist: 2.4 },
  Groningen: { cyclist: 1.7, festival: 1.5 },
  Münster: { cyclist: 3.2 },
  Gent: { cyclist: 1.9 },
  Leuven: { cyclist: 1.5, climber: 2.2 },
  München: { climber: 7, hiker: 1.4, cyclist: 0.6 },
  Nürnberg: { climber: 6, hiker: 1.2 },
  Maastricht: { climber: 2.5, hiker: 1.5 },
  Köln: { climber: 1.7, gift: 1.3 },
  Arnhem: { hiker: 1.7 },
  Apeldoorn: { hiker: 1.7, family: 1.5 },
  Aachen: { hiker: 1.9 },
  Leeuwarden: { hiker: 1.5 },
  Nijmegen: { festival: 2, hiker: 1.3 },
  Antwerpen: { festival: 1.9, gift: 1.2 },
  Berlin: { festival: 2, cyclist: 1.2, family: 0.7 },
  Amersfoort: { family: 2 },
  Haarlem: { family: 1.6 },
  Breda: { family: 1.5 },
  Rotterdam: { family: 1.3, gift: 1.2 },
  Mechelen: { family: 1.7 },
  Bonn: { family: 1.5 },
};
/** People who pay more or less than average for the same category. */
const CITY_PRICE: Record<string, number> = { München: 1.18, Amsterdam: 1.08, Haarlem: 1.1, Düsseldorf: 1.1, Frankfurt: 1.1, Enschede: 0.9, Leeuwarden: 0.92, Rotterdam: 0.96 };

const ageTilt = (i: Interest, age: number): number => {
  const bell = (mid: number, width: number, floor: number) => floor + (1 - floor) * Math.exp(-(((age - mid) / width) ** 2));
  if (i === "hiker") return age < 30 ? 0.35 : age < 45 ? 0.8 : 1.6;
  if (i === "family") return 2.4 * bell(39, 9, 0.08);
  if (i === "festival") return 3.6 * bell(23, 6, 0.02);
  if (i === "climber") return 1.5 * bell(31, 11, 0.15);
  if (i === "cyclist") return 1.3 * bell(46, 18, 0.35);
  return age > 50 ? 1.4 : 0.8;
};

/** How much more or less of a category is sold per month, January to December. */
const SEASON: Record<string, number[]> = {
  tents: [0.3, 0.35, 0.8, 1.3, 1.9, 2.1, 1.8, 0.9, 0.5, 0.35, 0.4, 0.5],
  footwear: [0.8, 0.85, 1.3, 1.3, 1.1, 0.9, 0.85, 0.95, 1.3, 1.15, 0.9, 0.7],
  jackets: [1.1, 1, 0.9, 0.7, 0.5, 0.4, 0.4, 0.65, 1.3, 1.8, 1.9, 1.4],
  packs: [0.7, 0.7, 1, 1.2, 1.2, 1.3, 1.35, 1.1, 0.95, 0.9, 0.8, 0.8],
  sleep: [0.5, 0.5, 0.8, 1.2, 1.5, 1.8, 1.7, 1, 0.8, 0.7, 0.7, 0.8],
  climbing: [1.1, 1.1, 1.1, 1, 0.9, 0.85, 0.75, 0.9, 1.1, 1.15, 1.05, 1],
  cycling: [0.5, 0.6, 1.2, 1.6, 1.7, 1.5, 1.3, 1.1, 0.9, 0.7, 0.5, 0.4],
  cooking: [0.5, 0.5, 0.8, 1.2, 1.5, 1.6, 1.6, 1.1, 0.8, 0.6, 0.8, 1],
  kids: [0.6, 0.7, 0.9, 1.1, 1.2, 1, 0.9, 1.2, 1, 0.8, 1.2, 1.4],
  accessories: [0.8, 0.75, 0.8, 0.9, 0.9, 0.95, 0.95, 0.85, 0.85, 0.9, 1.3, 1.7],
};
/** Yearly growth of demand per category: cycling is taking off, tents are past their peak. */
const TREND: Record<string, number> = { cycling: 1.4, climbing: 1.2, accessories: 1.08, tents: 0.88, sleep: 0.95 };
const GROWTH_PER_YEAR = 1.04;

const yearsToNow = (d: Date) => (d.getTime() - AS_OF.getTime()) / (365.25 * DAY_MS);
/** Seasonal demand, sliding from mid-month to mid-month so the first of a month is no cliff. */
function season(category: string, d: Date): number {
  const s = SEASON[category];
  const m = d.getUTCMonth();
  const x = (d.getUTCDate() - 15) / 30;
  const other = s[(m + (x < 0 ? 11 : 1)) % 12];
  return s[m] * (1 - Math.abs(x)) + other * Math.abs(x);
}

const md = (d: Date) => d.toISOString().slice(5, 10);
const between = (d: Date, from: string, to: string) => md(d) >= from && md(d) <= to;
/** Friday after the fourth Thursday of November. */
function blackFriday(year: number): Date {
  const first = new Date(Date.UTC(year, 10, 1));
  return new Date(Date.UTC(year, 10, 1 + ((11 - first.getUTCDay()) % 7) + 21 + 1));
}
const daysFromBlackFriday = (d: Date) => Math.floor((Date.parse(d.toISOString().slice(0, 10)) - blackFriday(d.getUTCFullYear()).getTime()) / DAY_MS);
export const isBlackFridayWeek = (d: Date) => daysFromBlackFriday(d) >= -4 && daysFromBlackFriday(d) <= 3;
const isWinterSale = (d: Date) => between(d, "01-02", "01-24");
/** The July sale runs in the Netherlands and Belgium. Germany has none. */
const isSummerSale = (d: Date, country: Country) => country !== "DE" && between(d, "07-10", "07-31");
const isSeasonalSale = (d: Date, country: Country) => isWinterSale(d) || isSummerSale(d, country);

function calendarWeight(d: Date, country: Country): number {
  let w = 1;
  const bf = daysFromBlackFriday(d);
  if (bf >= 0 && bf <= 3) w *= 2.6;
  else if (bf >= -4 && bf < 0) w *= 1.5;
  if (isWinterSale(d)) w *= 1.05;
  if (isSummerSale(d, country)) w *= 1.12;
  if (country === "DE" ? between(d, "12-05", "12-19") : between(d, "11-25", "12-04")) w *= 1.3;
  if (between(d, "12-24", "12-27")) w *= 0.35;
  return w * [1.16, 1.14, 0.98, 0.94, 0.9, 0.86, 1.04][d.getUTCDay()];
}

export interface Traits {
  interest: Interest;
  /** Weight per category, this person's own variation on the interest. */
  taste: Record<string, number>;
  /** Price level against the average customer, log scale. */
  priceLevel: number;
  /** Buys in the sales, rarely in between. */
  dealSeeker: boolean;
  appShare: number;
  storeShare: number;
  returnFactor: number;
  age: number;
  phone: "ios_app" | "android_app";
  /** Share of web visits on a phone instead of a computer. */
  mobileShare: number;
  signupSource: string;
  leadSource: string;
}

export function pickInterest(rng: Rng, city: string, age: number): Interest {
  return rng.weighted(INTERESTS.map((i) => [i, INTEREST_BASE[i] * (CITY_TILT[city]?.[i] ?? 1) * ageTilt(i, age)] as const));
}

export const PERSONA_TILT: Record<Interest, Partial<Record<Persona, number>>> = {
  hiker: { champion: 1.2, regular: 1.15 },
  family: { regular: 1.35, lapsed: 0.8 },
  cyclist: { champion: 1.35, new: 1.5 },
  climber: { champion: 1.3, regular: 1.2, lapsed: 0.7 },
  festival: { champion: 0.15, regular: 0.5, occasional: 1.4, lapsed: 1.7 },
  gift: { champion: 0.3, regular: 0.6, occasional: 1.7, lapsed: 1.2 },
};

export function pickTraits(rng: Rng, p: { interest: Interest; city: string; age: number; persona: Persona }): Traits {
  const taste: Record<string, number> = {};
  CATEGORIES.forEach((c, i) => (taste[c.id] = TASTE[p.interest][i] * Math.exp(rng.normal(0, 0.55))));
  const hasStore = STORES.some((s) => s.city === p.city);
  const young = p.age < 30 ? 0.62 : p.age < 45 ? 0.42 : p.age < 60 ? 0.2 : 0.07;
  const dealBase = { festival: 0.35, gift: 0.35, family: 0.18, cyclist: 0.1, hiker: 0.1, climber: 0.08 }[p.interest];
  return {
    interest: p.interest,
    taste,
    priceLevel: rng.normal(0, 0.3) + Math.log(CITY_PRICE[p.city] ?? 1) + (p.age < 30 ? -0.22 : p.age > 50 ? 0.1 : 0) + (p.interest === "climber" || p.interest === "cyclist" ? 0.12 : p.interest === "festival" ? -0.35 : 0),
    dealSeeker: rng.chance(dealBase + (p.persona === "occasional" || p.persona === "lapsed" ? 0.12 : 0)),
    appShare: Math.min(0.95, Math.max(0.01, young + rng.normal(0, 0.15))),
    storeShare: hasStore ? Math.min(0.9, Math.max(0, (p.age < 30 ? 0.14 : p.age < 60 ? 0.24 : 0.42) + rng.normal(0, 0.14))) : 0.05,
    returnFactor: Math.exp(rng.normal(-0.15, 0.55)),
    age: p.age,
    phone: rng.chance(p.age < 45 ? 0.58 : 0.45) ? "ios_app" : "android_app",
    mobileShare: p.age < 30 ? 0.8 : p.age < 45 ? 0.6 : p.age < 60 ? 0.4 : 0.2,
    signupSource: rng.weighted([["checkout", 46], ["footer form", 21], ["store tablet", hasStore ? 20 : 2], ["competition", p.interest === "gift" || p.interest === "festival" ? 26 : 9]] as const),
    leadSource: rng.weighted([
      ["Website", 42],
      ["Store event", hasStore ? 22 : 5],
      ["Referral", p.persona === "champion" ? 34 : p.persona === "regular" ? 20 : 9],
      ["Partner", p.interest === "climber" ? 38 : 8],
      ["Trade show", p.interest === "cyclist" ? 20 : 6],
    ] as const),
  };
}

/** Demand for a category on a day, apart from who is asking: season times the long-term trend. */
const climate = (c: string, d: Date) => season(c, d) * (TREND[c] ?? 1) ** yearsToNow(d);

/** Share of each interest among Kestrel's customers, roughly. */
const MARKET: Record<Interest, number> = { hiker: 0.3, family: 0.23, cyclist: 0.18, climber: 0.08, festival: 0.1, gift: 0.11 };
/**
 * The range is built to sell all year: jackets carry the autumn as tents carry the summer. So the mix of
 * categories swings hard with the season and the total only a little. A total that swung as hard would
 * also explain every planted campaign away.
 */
const allYear = (d: Date) => {
  let level = 0;
  for (const i of INTERESTS) CATEGORIES.forEach((c, k) => (level += (MARKET[i] * TASTE[i][k] * climate(c.id, d)) / 100));
  return 1 / level ** 0.3;
};

interface DayRow {
  date: Date;
  climate: number[];
  calendar: Record<Country, number>;
  /** How much a deal seeker is drawn by the day. */
  sale: Record<Country, number>;
}
/** One row per day before the as-of date, filled on first use: every customer reads the same calendar. */
const CALENDAR: DayRow[] = [];
function dayRow(ago: number): DayRow {
  return (CALENDAR[ago] ??= (() => {
    const date = new Date(AS_OF.getTime() - ago * DAY_MS);
    const g = GROWTH_PER_YEAR ** yearsToNow(date) * allYear(date);
    const pull = (c: Country) => (isBlackFridayWeek(date) ? 7 : isSeasonalSale(date, c) ? 3 : 0.5);
    const calendar = { NL: g * calendarWeight(date, "NL"), BE: g * calendarWeight(date, "BE"), DE: g * calendarWeight(date, "DE") };
    return { date, climate: CATEGORIES.map((c) => climate(c.id, date)), calendar, sale: { NL: pull("NL"), BE: pull("BE"), DE: pull("DE") } };
  })());
}

/** Purchase days between minAgo and maxAgo days back, drawn from the person's own demand in that window, oldest first. */
export function pickDays(rng: Rng, t: Traits, country: Country, minAgo: number, maxAgo: number, count: number): Date[] {
  const taste = CATEGORIES.map((c) => t.taste[c.id]);
  const days: [Date, number][] = [];
  for (let ago = minAgo; ago <= Math.max(minAgo, maxAgo); ago++) {
    const row = dayRow(ago);
    let w = 0;
    for (let i = 0; i < taste.length; i++) w += taste[i] * row.climate[i];
    days.push([row.date, w * row.calendar[country] * (t.dealSeeker ? row.sale[country] : 1)]);
  }
  return Array.from({ length: count }, () => rng.weighted(days)).sort((a, b) => a.getTime() - b.getTime());
}

/** 149 becomes 149.95, 23.4 becomes 23.95, as on a price tag. */
const priceTag = (x: number) => (x < 30 ? Math.floor(x) + 0.95 : x < 100 ? Math.round(x / 5) * 5 - 0.05 : Math.round(x / 10) * 10 - 0.05);

export type OrderDraft = Pick<ShopOrder, "order_date" | "channel" | "store_id" | "category" | "items" | "total_eur" | "discount_eur" | "status">;

const EVENING: [number, number][] = [[7, 2], [8, 4], [9, 6], [10, 7], [11, 7], [12, 8], [13, 7], [14, 5], [15, 5], [16, 5], [17, 6], [18, 7], [19, 11], [20, 15], [21, 14], [22, 7]];
const OPENING: [number, number][] = [[10, 6], [11, 9], [12, 11], [13, 13], [14, 14], [15, 14], [16, 13], [17, 9]];

/** A moment on the day of d: shop hours in a store, mostly evenings online. */
export function atTime(rng: Rng, d: Date, where: "store" | "online"): Date {
  const h = rng.weighted(where === "store" ? OPENING : EVENING);
  return new Date(Date.parse(`${d.toISOString().slice(0, 10)}T00:00:00Z`) + (h * 3600 + rng.int(0, 3599)) * 1000);
}

/** Base return rate per category: what has to fit comes back. */
const RETURNS: Record<string, number> = { footwear: 0.15, jackets: 0.12, kids: 0.08, tents: 0.05, packs: 0.05, sleep: 0.04, cycling: 0.04, climbing: 0.025, cooking: 0.015, accessories: 0.015 };
/** A batch of tents with a weak pole, sold in early summer 2026. */
export const TENT_BATCH = { from: "2026-05-04", to: "2026-07-26" };
export const inTentBatch = (o: { category: string; order_date: string }) => o.category === "tents" && o.order_date.slice(0, 10) >= TENT_BATCH.from && o.order_date.slice(0, 10) <= TENT_BATCH.to;

/**
 * One order by this person on this day. What is bought and whether it is kept comes from the `when` stream, the
 * same one the order dates come from; channel, price and discount come from `rng`. So a change to prices leaves
 * every order count, and the stories that rest on counts, as they were.
 */
export function draftOrder(rng: Rng, when: Rng, p: { city: string; country: Country }, t: Traits, d: Date, opts: { category?: string; onlineOnly?: boolean } = {}): OrderDraft {
  const category = opts.category ?? when.weighted(Object.entries(t.taste).map(([c, w]) => [c, w * climate(c, d)] as const));
  const ref = CATEGORIES.find((c) => c.id === category)!;
  const storeDay = [0.3, 0.6, 0.8, 0.9, 1, 1.2, 2][d.getUTCDay()];
  const store = !opts.onlineOnly && rng.chance(Math.min(0.95, t.storeShare * storeDay));
  // the app was small in 2024 and keeps growing
  const app = Math.min(0.97, t.appShare * 1.35 ** (yearsToNow(d) + 0.4));
  const channel: ShopOrder["channel"] = store ? "store" : rng.chance(app) ? "app" : "web";
  const many = category === "accessories" || category === "cooking" || category === "kids";
  const lines = rng.weighted<number>(many ? [[1, 45], [2, 28], [3, 15], [4, 8], [5, 4]] : category === "footwear" ? [[1, 80], [2, 18], [3, 2]] : [[1, 72], [2, 20], [3, 6], [4, 2]]);
  let total = 0;
  for (let i = 0; i < lines; i++) {
    // the priciest item makes the order; what goes along with it is cheaper
    const rung = Math.max(0, Math.min(5, 2.85 + t.priceLevel * 1.9 - (i && !many ? 1.3 : 0) + rng.normal(0, 0.85)));
    const lo = Math.floor(rung);
    const base = ref.prices[lo] + (rung - lo) * ((ref.prices[lo + 1] ?? ref.prices[lo]) - ref.prices[lo]);
    total += priceTag(base);
  }
  total = Math.round(total * 100) / 100;
  const seasonal = isSeasonalSale(d, p.country);
  const sale = isBlackFridayWeek(d) ? 0.72 : seasonal ? 0.45 : t.dealSeeker ? 0.25 : 0.07;
  const pct = rng.chance(sale) ? rng.pick(isBlackFridayWeek(d) ? [20, 20, 25, 30] : seasonal ? [10, 15, 20, 30] : [10, 10, 15]) : 0;
  const iso = atTime(rng, d, store ? "store" : "online").toISOString().slice(0, 19) + "Z";
  let back = RETURNS[category] * t.returnFactor * (p.country === "DE" ? 1.5 : 1) * (store ? 0.3 : 1) * (category === "footwear" && lines > 1 ? 1.9 : 1);
  if (inTentBatch({ category, order_date: iso })) back += 0.14;
  const r = when.next();
  const cancel = store ? 0.004 : 0.034;
  const status: ShopOrder["status"] = r < cancel ? "cancelled" : r < cancel + Math.min(0.6, back) ? "returned" : "fulfilled";
  return {
    order_date: iso,
    channel,
    store_id: store ? (STORES.find((s) => s.city === p.city) ?? nearStore(rng, p.country)).id : null,
    category,
    items: lines,
    total_eur: total,
    discount_eur: Math.round(total * pct) / 100,
    status,
  };
}

/** A store in the customer's own country. */
export function nearStore(rng: Rng, country: Country) {
  const cities: Record<Country, string[]> = { NL: ["Amsterdam", "Rotterdam", "Utrecht", "Den Haag", "Eindhoven", "Groningen"], BE: ["Antwerpen", "Gent", "Brussel"], DE: ["Köln", "Berlin", "Hamburg"] };
  return STORES.find((s) => s.city === rng.pick(cities[country])) ?? STORES[0];
}

/** What people come back for within weeks: a tent needs mats and a stove, boots need wax and socks. */
const GOES_WITH: Record<string, [string, number][]> = {
  tents: [["sleep", 0.34], ["cooking", 0.22]],
  cycling: [["accessories", 0.2]],
  footwear: [["accessories", 0.13]],
  climbing: [["climbing", 0.14]],
};
export function followUp(rng: Rng, category: string): { category: string; days: number } | null {
  for (const [c, p] of GOES_WITH[category] ?? []) if (rng.chance(p)) return { category: c, days: rng.int(3, 32) };
  return null;
}

/** How much a person cares about an email on these topics: about 1 on average. */
export function relevance(t: Traits, topics: string[]): number {
  if (!topics.length) return 0.9;
  const total = Object.values(t.taste).reduce((s, x) => s + x, 0);
  const share = topics.reduce((s, c) => s + t.taste[c], 0) / total;
  return Math.min(1.7, 0.45 + 1.5 * share);
}

const steps = (rng: Rng, device: WebEvent["device"], views: number, search: boolean): WebEvent["event"][] => [
  device.endsWith("app") ? "app_open" : "page_view",
  ...(search ? (["search"] as const) : []),
  ...Array.from({ length: views }, () => "product_view" as const),
];
export type Visit = { at: Date; device: WebEvent["device"]; category: string; events: WebEvent["event"][] };

const deviceFor = (rng: Rng, t: Traits, channel?: ShopOrder["channel"]): WebEvent["device"] =>
  channel === "app" || (!channel && rng.chance(t.appShare * 0.8)) ? t.phone : rng.chance(t.mobileShare) ? "mobile" : "desktop";

/** Looking around without buying. Some fill a basket and leave it, a few stop at the checkout. */
export function browse(rng: Rng, t: Traits, d: Date, category?: string): Visit {
  const device = deviceFor(rng, t);
  const cat = category ?? rng.weighted(Object.entries(t.taste).map(([c, w]) => [c, w * season(c, d)] as const));
  const events = steps(rng, device, rng.weighted([[1, 5], [2, 3], [3, 2], [5, 1]]), rng.chance(0.38));
  // on a small screen more people give up at the checkout
  if (rng.chance(0.24)) {
    events.push("add_to_cart");
    if (rng.chance(device === "mobile" ? 0.2 : 0.11)) events.push("checkout");
  }
  return { at: atTime(rng, d, "online"), device, category: cat, events };
}

/** The visits behind one online order: some looking around, then the checkout just before the order. */
export function journey(rng: Rng, t: Traits, o: OrderDraft): Visit[] {
  const end = Date.parse(o.order_date);
  const out: Visit[] = [];
  const dear = o.total_eur > 250 ? 1.6 : 1;
  for (let i = rng.weighted([[0, 4 / dear], [1, 4], [2, 3 * dear], [4, 1 * dear]]); i > 0; i--) {
    const device = deviceFor(rng, t);
    const day = new Date(end - Math.ceil(rng.next() ** 1.7 * 16) * DAY_MS);
    const events = steps(rng, device, rng.int(1, 4), rng.chance(0.4));
    if (rng.chance(0.3)) events.push("add_to_cart");
    out.push({ at: atTime(rng, day, "online"), device, category: o.category, events });
  }
  const device = deviceFor(rng, t, o.channel);
  const last = [...steps(rng, device, rng.int(1, 3), rng.chance(0.2)), "add_to_cart" as const, "checkout" as const];
  out.push({ at: new Date(end - last.length * rng.int(45, 130) * 1000), device, category: o.category, events: last });
  return out;
}
