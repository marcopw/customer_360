/**
 * Synthetic data generator for Kestrel Outdoor.
 *
 * Step 1 creates "true" people in the Netherlands, Belgium and Germany (the hidden answer
 * key). Step 2 renders each person into the six source systems the way real systems capture
 * them: call names instead of formal names, surname particles written five ways, umlauts
 * typed as "ue", city names in another language, typos, alternate emails, guest checkouts,
 * stale addresses, missing fields and outright invalid values. Every planted defect is
 * counted so the data card can report it.
 */
import { foldAscii } from "../resolution/normalize";
import { browse, draftOrder, followUp, inTentBatch, journey, nearStore, PERSONA_TILT, pickDays, pickInterest, pickTraits, relevance, type Interest, type Traits, type Visit } from "./behaviour";
import { DE_CAMPAIGN_ID, DE_CAMPAIGN_SEND, NL_CAMPAIGN_ID, NL_CAMPAIGN_SEND, plantCausalStories } from "./causal";
import { AS_OF, DAY_MS, Rng, addDays, isoDate } from "./random";
import {
  CAMPAIGNS,
  CITIES,
  EMAIL_DOMAINS,
  FIRST_NAME_POOLS,
  FIRST_NAMES,
  INTERNATIONAL_NAMES,
  LAST_NAMES,
  STORES,
  NAME_PARTICLES,
  PLACE_SYNONYMS,
  STREET_NAMES,
  type Country,
} from "./reference";
import type {
  CrmContact,
  EmailEvent,
  EspSubscriber,
  GroundTruth,
  LoyaltyMember,
  Persona,
  ShopCustomer,
  ShopOrder,
  SourceTables,
  SupportTicket,
  TruePerson,
  WebEvent,
} from "./types";

export interface GenerateOptions {
  seed?: number;
  persons?: number;
}

interface Address {
  street: string;
  city: string;
  postcode: string;
  country: Country;
}

interface Person extends TruePerson {
  altEmail: string | null;
  address: Address;
  previousAddress: Address | null;
  consentEmail: boolean;
  signup: Date;
  traits: Traits;
  engagement: number;
}

const PERSONA_WEIGHTS: [Persona, number][] = [
  ["champion", 8],
  ["regular", 20],
  ["occasional", 27],
  ["lapsed", 18],
  ["new", 10],
  ["browser", 17],
];

export function generate(opts: GenerateOptions = {}): { tables: SourceTables; truth: GroundTruth } {
  const seed = opts.seed ?? 20261214;
  const rng = new Rng(seed);
  // Three random streams, so a change to one layer leaves the others alone: who people are (rng), what they
  // like and when they buy (when), and what they pay and do around it (brng). The two numbers pick a draw in
  // which every planted story can be seen in a sample this small; most draws hide one or two (ADR 0053).
  const when = new Rng(seed ^ 82);
  const brng = new Rng(seed ^ 38);
  const n = opts.persons ?? 1500;
  const defects: Record<string, number> = {};
  const plant = (k: string) => (defects[k] = (defects[k] ?? 0) + 1);

  // ---------- helpers that imitate how humans and systems mangle identity data ----------
  const typo = (s: string): string => {
    if (s.length < 4) return s;
    const i = rng.int(1, s.length - 2);
    const op = rng.int(0, 2);
    if (op === 0) return s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2); // swap
    if (op === 1) return s.slice(0, i) + s.slice(i + 1); // drop
    const letters = "aeiourstnl";
    return s.slice(0, i) + rng.pick(letters.split("")) + s.slice(i + 1); // replace
  };
  const nickname = (first: string): string => {
    const nicks = FIRST_NAMES[first] ?? [];
    return nicks.length ? rng.pick(nicks) : first;
  };
  /** Splits "van der Meer" into its particles and core name. */
  const splitParticles = (last: string): { particles: string; core: string } => {
    const w = last.split(" ");
    let i = 0;
    while (i < w.length - 1 && NAME_PARTICLES.includes(w[i].toLowerCase())) i++;
    return { particles: w.slice(0, i).join(" ").toLowerCase(), core: w.slice(i).join(" ") };
  };
  /** The ways one surname with particles ends up in different systems. */
  const surnameVariant = (last: string): string => {
    const { particles, core } = splitParticles(last);
    if (!particles) return last;
    plant("name_particle_variant");
    return rng.weighted<string>([
      [`${particles.split(" ").map((x) => x[0].toUpperCase() + x.slice(1)).join(" ")} ${core}`, 3], // Van Der Meer
      [particles === "van der" || particles === "van den" ? `vd ${core}` : `${particles} ${core}`.toUpperCase(), 2], // vd Meer
      [`${particles.replace(/ /g, "")}${core.toLowerCase()}`.replace(/^./, (c) => c.toUpperCase()), 2], // Vandermeer
      [core, 2], // particle dropped
    ]);
  };
  /** Umlauts typed on a keyboard without them: Müller becomes Mueller or Muller. */
  const umlautVariant = (name: string): string => {
    if (!/[äöüßÄÖÜ]/.test(name)) return name;
    plant("umlaut_transliteration");
    return rng.chance(0.7)
      ? name.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue").replace(/ß/g, "ss")
      : foldAscii(name).replace(/^./, (c) => c.toUpperCase());
  };
  const phoneFormat = (digits: string, country: Country): string => {
    const rest = digits.slice(1);
    if (country === "NL")
      return rng.weighted<string>([
        [`${digits.slice(0, 2)}-${digits.slice(2)}`, 4],
        [`${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`, 2],
        [digits, 3],
        [`+31 6 ${digits.slice(2)}`, 3],
        [`+31(0)${rest}`, 1],
        [`0031${rest}`, 1],
      ]);
    if (country === "BE")
      return rng.weighted<string>([
        [`${digits.slice(0, 4)} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8)}`, 4],
        [`${digits.slice(0, 4)}/${digits.slice(4, 6)}.${digits.slice(6, 8)}.${digits.slice(8)}`, 2],
        [`+32 ${rest.slice(0, 3)} ${rest.slice(3, 5)} ${rest.slice(5, 7)} ${rest.slice(7)}`, 3],
        [`0032${rest}`, 1],
        [digits, 2],
      ]);
    return rng.weighted<string>([
      [`${digits.slice(0, 4)} ${digits.slice(4)}`, 4],
      [`${digits.slice(0, 4)}-${digits.slice(4)}`, 2],
      [`+49 ${rest.slice(0, 3)} ${rest.slice(3)}`, 3],
      [`+49 (0)${rest.slice(0, 3)} ${rest.slice(3)}`, 1],
      [`0049${rest}`, 1],
      [digits, 2],
    ]);
  };
  const postcodeFormat = (pc: string, country: Country): string =>
    country === "NL"
      ? rng.weighted<string>([
          [pc, 7],
          [pc.replace(" ", ""), 2],
          [pc.toLowerCase(), 1],
          [`NL-${pc}`, 1],
        ])
      : rng.weighted<string>([
          [pc, 8],
          [`${country === "BE" ? "B" : "D"}-${pc}`, 2],
        ]);
  const streetFormat = (street: string): string => {
    if (!rng.chance(0.35)) return street;
    const out = street.replace(/straat\b/, "str.").replace(/straße\b/, rng.chance(0.5) ? "str." : "strasse").replace(/(\d+)([a-z])$/i, "$1-$2");
    return rng.chance(0.3) ? out.toUpperCase() : out;
  };
  /** City as typed in a form: sometimes the English or old spelling ("The Hague", "Koeln"). */
  const cityFormat = (city: string): string => {
    const syn = PLACE_SYNONYMS[city];
    if (syn && rng.chance(0.18)) {
      plant("city_alias");
      const v = rng.pick(syn.filter((x) => x.length > 3));
      return v === "s-gravenhage" ? "'s-Gravenhage" : v.replace(/\b\w/g, (c) => c.toUpperCase());
    }
    return rng.chance(0.05) ? city.toUpperCase() : city;
  };
  const countryFormat = (c: Country): string | null =>
    rng.weighted<string | null>([
      [c, 12],
      [{ NL: "Netherlands", BE: "Belgium", DE: "Germany" }[c], 4],
      [{ NL: "Nederland", BE: "België", DE: "Deutschland" }[c], 3],
      [{ NL: "The Netherlands", BE: "Belgique", DE: "GER" }[c], 1],
      [null, 1],
    ]);
  const emailVariant = (email: string): string => {
    const r = rng.next();
    if (r < 0.08) {
      plant("email_case_or_whitespace");
      return rng.chance(0.5) ? email[0].toUpperCase() + email.slice(1) : ` ${email} `;
    }
    if (r < 0.1 && email.endsWith("@gmail.com")) {
      plant("gmail_alias");
      const [local] = email.split("@");
      return `${local.replace(".", "")}+kestrel@gmail.com`;
    }
    return email;
  };
  const dateBetween = (from: Date, to: Date): Date => new Date(from.getTime() + rng.next() * (to.getTime() - from.getTime()));
  const ts = (d: Date) => d.toISOString().slice(0, 19) + "Z";

  const makeEmail = (first: string, last: string, country: Country): string => {
    const f = foldAscii(first).replace(/[^a-z]/g, "");
    const l = foldAscii(last).replace(/[^a-z]/g, "");
    const core = foldAscii(splitParticles(last).core).replace(/[^a-z]/g, "");
    const local = rng.weighted<string>([
      [`${f}.${l}`, 4],
      [`${f}${core}${rng.int(1, 99)}`, 3],
      [`${f[0]}${l}`, 2],
      [`${f}.${core}`, 2],
      [`${foldAscii(nickname(first)).replace(/[^a-z]/g, "")}${rng.int(70, 99)}`, 1],
    ]);
    return `${local}@${rng.pick(EMAIL_DOMAINS[country])}`;
  };
  const makeAddress = (country?: Country): Address => {
    const pool = country ? CITIES.filter((x) => x.country === country) : CITIES;
    const c = rng.weighted(pool.map((x) => [x, x.weight] as const));
    const n = rng.int(c.postcodeRange[0], c.postcodeRange[1]);
    const letters = "ABCDEGHJKLMNPRSTVWXZ".split("");
    const postcode = c.country === "NL" ? `${n} ${rng.pick(letters)}${rng.pick(letters)}` : String(n).padStart(c.country === "DE" ? 5 : 4, "0");
    const no = `${rng.int(1, 180)}${rng.chance(0.08) ? rng.pick(["a", "b", "c"]) : ""}`;
    const street = rng.pick(STREET_NAMES[c.country]);
    return { street: street.startsWith("Rue") || street.startsWith("Avenue") ? `${street} ${no}` : `${street} ${no}`, city: c.city, postcode, country: c.country };
  };
  const makePhone = (country: Country) =>
    country === "NL" ? `06${rng.int(10, 99)}${rng.int(100000, 999999)}` : country === "BE" ? `04${rng.pick(["70", "75", "77", "78", "79", "85", "86", "93", "94", "96"])}${rng.int(100000, 999999)}` : `01${rng.pick(["51", "52", "57", "60", "62", "70", "71", "76"])}${rng.int(10000000, 99999999)}`;

  // ---------- step 1: true people and households ----------
  const ageOf = (dob: string) => Math.floor((AS_OF.getTime() - Date.parse(dob)) / (365.25 * DAY_MS));
  const people: Person[] = [];
  const usedEmails = new Set<string>();
  let household = 0;
  for (let i = 0; i < n; i++) {
    const partnerOf = i > 10 && rng.chance(0.12) ? people[rng.int(0, people.length - 1)] : null;
    const address = partnerOf ? partnerOf.address : makeAddress();
    const bornAround = (mid: number, sd: number) => isoDate(addDays(AS_OF, -Math.round(Math.min(80, Math.max(18.5, rng.normal(mid, sd))) * 365.25)));
    // most customers are between 25 and 65; partners are close in age
    const dob = partnerOf ? bornAround(ageOf(partnerOf.dob), 3.5) : rng.chance(0.34) ? bornAround(29, 6) : bornAround(49, 13);
    const age = ageOf(dob);
    const pool = FIRST_NAME_POOLS[address.country][age >= 48 ? "older" : "younger"];
    const pickFirst = () => (rng.chance(0.09) ? rng.pick(INTERNATIONAL_NAMES) : rng.pick(pool));
    let first = pickFirst();
    if (partnerOf) while (first === partnerOf.firstName) first = pickFirst();
    const last = partnerOf && rng.chance(0.7) ? partnerOf.lastName : rng.pick(LAST_NAMES[address.country]);
    const interest: Interest = partnerOf && when.chance(0.6) ? partnerOf.traits.interest : pickInterest(when, address.city, age);
    const persona = rng.weighted(PERSONA_WEIGHTS.map(([k, w]) => [k, w * (PERSONA_TILT[interest][k] ?? 1)] as const));
    const traits = pickTraits(when, { interest, city: address.city, age, persona });
    const signup =
      persona === "new"
        ? dateBetween(addDays(AS_OF, -110), addDays(AS_OF, -5))
        : dateBetween(new Date("2019-01-15"), new Date("2025-10-01"));
    const id = `P${String(i + 1).padStart(5, "0")}`;
    let email = makeEmail(first, last, address.country);
    while (usedEmails.has(email)) email = makeEmail(first, last, address.country);
    usedEmails.add(email);
    let altEmail = rng.chance(0.28) ? makeEmail(first, last, address.country) : null;
    while (altEmail && (usedEmails.has(altEmail) || altEmail === email)) altEmail = makeEmail(first, last, address.country);
    if (altEmail) usedEmails.add(altEmail);
    people.push({
      id,
      firstName: first,
      lastName: last,
      dob,
      email,
      altEmail,
      phone: makePhone(address.country),
      householdId: partnerOf ? partnerOf.householdId : `H${String(++household).padStart(5, "0")}`,
      city: address.city,
      country: address.country,
      persona,
      address,
      previousAddress: rng.chance(0.1) ? makeAddress(rng.chance(0.85) ? address.country : undefined) : null,
      // people who only wanted to win a prize unsubscribe more often
      consentEmail: rng.chance(traits.signupSource === "competition" ? 0.5 : 0.76),
      signup,
      traits,
      engagement: { champion: 0.55, regular: 0.38, occasional: 0.22, lapsed: 0.08, new: 0.45, browser: 0.25 }[persona] * (traits.signupSource === "competition" ? 0.45 : 1.08),
    });
  }

  // systems number their records in the order they arrive
  people.sort((a, b) => a.signup.getTime() - b.signup.getTime());

  const recordToPerson: Record<string, string> = {};
  const seq = { crm: 0, shop: 100000, order: 500000, loyalty: 300000, ticket: 80000, zdUser: 0, esp: 0, web: 0 };

  // ---------- CRM (Salesforce-like) ----------
  const crm: CrmContact[] = [];
  const pushCrm = (p: Person, dup: boolean) => {
    const id = `CRM-${String(++seq.crm).padStart(5, "0")}`;
    recordToPerson[`crm:${id}`] = p.id;
    const created = dateBetween(addDays(p.signup, -200), p.signup);
    let updated = dateBetween(created, AS_OF);
    const useOld = p.previousAddress && (dup || rng.chance(0.5));
    const addr = useOld ? p.previousAddress! : p.address;
    if (useOld) plant("stale_address");
    let first: string | null = dup && rng.chance(0.6) ? nickname(p.firstName) : p.firstName;
    let last: string | null = p.lastName;
    if (dup && rng.chance(0.4)) {
      last = typo(p.lastName);
      plant("name_typo");
    } else if (rng.chance(dup ? 0.5 : 0.2)) last = surnameVariant(p.lastName);
    if (rng.chance(0.015)) {
      [first, last] = [last, first];
      plant("swapped_names");
    }
    let email: string | null = emailVariant(dup && p.altEmail ? p.altEmail : p.email);
    if (rng.chance(0.06)) {
      email = null;
      plant("crm_missing_email");
    } else if (rng.chance(0.015)) {
      email = rng.pick(["n.v.t.", "geen", "n/a", `${foldAscii(p.firstName)}@`]);
      plant("crm_invalid_email");
    }
    let birth: string | null = rng.chance(0.7) ? p.dob : null;
    if (birth && rng.chance(0.008)) {
      birth = "1900-01-01";
      plant("placeholder_birth_date");
    }
    if (rng.chance(0.005)) {
      updated = addDays(created, -rng.int(1, 30));
      plant("updated_before_created");
    }
    crm.push({
      crm_id: id,
      first_name: first,
      last_name: last,
      email,
      phone: rng.chance(0.8) ? phoneFormat(p.phone, p.country) : null,
      street: streetFormat(addr.street),
      city: cityFormat(addr.city),
      postcode: rng.chance(0.04) ? (plant("crm_missing_postcode"), null) : postcodeFormat(addr.postcode, addr.country),
      country: countryFormat(addr.country),
      birth_date: birth,
      lead_source: p.traits.leadSource,
      created_at: ts(created),
      updated_at: ts(updated),
    });
  };
  for (const p of people) {
    if (!rng.chance(p.persona === "browser" ? 0.55 : 0.82)) continue;
    pushCrm(p, false);
    if (rng.chance(0.09)) {
      plant("crm_duplicate_contact");
      pushCrm(p, true);
    }
  }

  // ---------- Shop customers and orders (Shopify-like) ----------
  const shopCustomers: ShopCustomer[] = [];
  const orders: ShopOrder[] = [];
  const shopIdsByPerson = new Map<string, string[]>();
  const pushShop = (p: Person, guest: boolean): string => {
    const id = `SH-${++seq.shop}`;
    recordToPerson[`shop:${id}`] = p.id;
    const created = guest ? dateBetween(p.signup, AS_OF) : p.signup;
    const email = guest && p.altEmail ? p.altEmail : p.email;
    shopCustomers.push({
      shop_customer_id: id,
      email: emailVariant(email),
      first_name: umlautVariant(guest && rng.chance(0.3) ? p.firstName.toLowerCase() : p.firstName),
      last_name: guest && rng.chance(0.15) ? (plant("name_typo"), typo(p.lastName)) : rng.chance(0.4) ? umlautVariant(guest && rng.chance(0.3) ? surnameVariant(p.lastName) : p.lastName) : p.lastName,
      phone: rng.chance(guest ? 0.5 : 0.75) ? phoneFormat(p.phone, p.country) : null,
      ship_address1: streetFormat(p.address.street),
      ship_city: cityFormat(p.address.city),
      ship_zip: postcodeFormat(p.address.postcode, p.address.country),
      ship_country: p.address.country,
      // marketing flag captured at checkout; can contradict the ESP unsubscribe (planted below)
      accepts_marketing: p.consentEmail ? rng.chance(0.9) : rng.chance(0.4),
      created_at: ts(created),
      updated_at: ts(dateBetween(created, AS_OF)),
    });
    const list = shopIdsByPerson.get(p.id) ?? [];
    list.push(id);
    shopIdsByPerson.set(p.id, list);
    return id;
  };

  const orderPlan = (p: Person): Date[] => {
    const span = (minAgo: number, maxAgo: number, count: number) => pickDays(when, p.traits, p.country, minAgo, maxAgo, count);
    const earliest = Math.floor((AS_OF.getTime() - p.signup.getTime()) / DAY_MS);
    const cap = (d: number) => Math.max(1, Math.min(d, earliest));
    // nobody's history starts on the same day: a shop that grew, not a shop that was switched on
    const history = when.int(640, 1060);
    switch (p.persona) {
      // a few buy every other week, most champions come by every month or two
      case "champion":
        return [...span(1, cap(history), 6 + Math.min(34, Math.round(Math.exp(when.normal(1.75, 0.65))))), ...span(2, 55, 1)];
      case "regular":
        return [...span(30, cap(history), when.weighted([[1, 1], [2, 4], [3, 4], [4, 3], [5, 2], [7, 1]])), ...span(10, 170, 1)];
      case "occasional":
        return span(when.int(40, 170), cap(when.int(300, 700)), when.weighted([[1, 5], [2, 4], [3, 2]]));
      case "lapsed": {
        const since = Math.min(when.int(370, 640), cap(1100));
        return span(since, cap(1100), when.weighted([[1, 3], [2, 3], [3, 2], [4, 1], [6, 1]]));
      }
      case "new":
        return span(1, cap(100), when.weighted([[1, 3], [2, 2]]));
      default:
        return [];
    }
  };

  const personById = new Map(people.map((p) => [p.id, p]));
  for (const p of people) {
    const dates = orderPlan(p).sort((a, b) => a.getTime() - b.getTime());
    if (dates.length === 0 && !rng.chance(0.4)) continue;
    const main = pushShop(p, false);
    const accounts = [main];
    if (dates.length > 1 && rng.chance(0.16)) {
      plant("guest_checkout_duplicate");
      accounts.push(pushShop(p, true));
    }
    const place = (d: Date, category?: string) => {
      const draft = draftOrder(brng, when, p, p.traits, d, { category });
      orders.push({ order_id: `ORD-${++seq.order}`, shop_customer_id: accounts.length > 1 && brng.chance(0.4) ? accounts[1] : main, ...draft });
      return draft;
    };
    for (const d of dates) {
      const first = place(d);
      const next = followUp(when, first.category);
      const at = next && addDays(d, next.days);
      if (next && at && at <= AS_OF) place(at, next.category);
    }
  }
  // Scout groups and schools buy for twenty people at once: a handful of orders worth thousands.
  for (const p of brng.sample(people.filter((x) => x.country === "NL" && x.traits.interest === "family" && x.persona === "regular"), 4)) {
    const o = draftOrder(brng, when, p, p.traits, addDays(new Date("2025-03-10T00:00:00Z"), brng.int(0, 90)), { category: brng.pick(["tents", "sleep", "cooking"]), onlineOnly: true });
    const people20 = brng.int(8, 16);
    const unit = brng.pick([39.95, 64.95, 89.95, 129.95]);
    orders.push({ order_id: `ORD-${++seq.order}`, shop_customer_id: shopIdsByPerson.get(p.id)![0], ...o, items: people20, total_eur: Math.round(people20 * unit * 100) / 100, discount_eur: Math.round(people20 * unit * 10) / 100, status: "fulfilled" });
  }

  // ---------- Loyalty / POS ----------
  const loyalty: LoyaltyMember[] = [];
  for (const p of people) {
    const pJoin = { champion: 0.85, regular: 0.6, occasional: 0.35, lapsed: 0.45, new: 0.3, browser: 0.12 }[p.persona];
    if (!rng.chance(pJoin)) continue;
    const id = `LY-${++seq.loyalty}`;
    recordToPerson[`loyalty:${id}`] = p.id;
    const first = rng.chance(0.25) ? nickname(p.firstName) : p.firstName;
    // The till writes "MEER, Jan van der": core surname first in capitals, particles after the first name.
    const { particles, core } = splitParticles(p.lastName);
    const name = rng.chance(0.5) ? `${core.toUpperCase()}, ${first}${particles ? ` ${particles}` : ""}` : `${first} ${p.lastName}`;
    let dob: string | null = rng.chance(0.6) ? `${p.dob.slice(8, 10)}-${p.dob.slice(5, 7)}-${p.dob.slice(0, 4)}` : null;
    if (dob && rng.chance(0.01)) {
      dob = `31-02-${p.dob.slice(0, 4)}`;
      plant("impossible_dob");
    }
    const email = rng.chance(0.3) ? (plant("loyalty_missing_email"), null) : emailVariant(p.email);
    loyalty.push({
      member_no: id,
      full_name: name,
      email,
      mobile: rng.chance(0.85) ? phoneFormat(p.phone, p.country) : null,
      postcode: ((a) => postcodeFormat(a.postcode, a.country))(p.previousAddress && rng.chance(0.3) ? p.previousAddress : p.address),
      dob,
      home_store: (STORES.find((s) => s.city === p.city) ?? nearStore(rng, p.country)).id,
      // filled in below, once every order is known
      tier: "Bronze",
      points: 0,
      joined_on: isoDate(dateBetween(p.signup, AS_OF)),
    });
  }
  for (let i = 0; i < 8; i++) {
    plant("test_account");
    loyalty.push({
      member_no: `LY-${++seq.loyalty}`,
      full_name: rng.pick(["TEST USER", "Test Test", "KASSA TRAINING"]),
      email: "test@kestrel-outdoor.nl",
      mobile: "0600000000",
      postcode: "9999 ZZ",
      dob: null,
      home_store: rng.pick(STORES).id,
      tier: "Bronze",
      points: 0,
      joined_on: isoDate(dateBetween(new Date("2024-01-01"), AS_OF)),
    });
  }

  // ---------- ESP subscribers and email events (Braze-like) ----------
  const esp: EspSubscriber[] = [];
  const emailEvents: EmailEvent[] = [];
  const audience: { sub: EspSubscriber; person: Person; from: Date; until: Date | null }[] = [];
  const pushEsp = (p: Person, email: string) => {
    const id = `ESP-${String(++seq.esp).padStart(6, "0")}`;
    recordToPerson[`esp:${id}`] = p.id;
    let status: EspSubscriber["consent_status"] = p.consentEmail ? "subscribed" : "unsubscribed";
    if (rng.chance(0.03)) {
      status = "bounced";
      plant("bounced_address");
    }
    let addr: string | null = emailVariant(email);
    if (rng.chance(0.01)) {
      addr = addr.replace("@", "");
      plant("esp_invalid_email");
    }
    const signup = dateBetween(p.signup, addDays(p.signup, 60) > AS_OF ? AS_OF : addDays(p.signup, 60));
    let consentAt = status === "subscribed" ? signup : dateBetween(signup, AS_OF);
    // most people leave right after an email they did not want
    const sends = CAMPAIGNS.filter((c) => !c.countries || c.countries.includes(p.country)).map((c) => new Date(`${c.date}T09:00:00Z`)).filter((d) => d > signup);
    if (status === "unsubscribed" && sends.length && rng.chance(0.45)) consentAt = new Date(rng.pick(sends).getTime() + rng.int(4, 2000) * 60_000);
    const sub: EspSubscriber = {
      subscriber_id: id,
      email: addr,
      first_name: rng.chance(0.8) ? (rng.chance(0.2) ? nickname(p.firstName) : p.firstName) : null,
      consent_status: status,
      consent_updated_at: ts(consentAt),
      signup_source: p.traits.signupSource,
    };
    esp.push(sub);
    audience.push({ sub, person: p, from: signup, until: status === "subscribed" ? null : consentAt });
    if (status === "unsubscribed") emailEvents.push({ subscriber_id: id, campaign_id: "CMP-NONE", type: "unsubscribe", ts: ts(consentAt) });
  };
  for (const p of people) {
    if (!rng.chance(p.persona === "browser" ? 0.6 : 0.78)) continue;
    pushEsp(p, p.email);
    if (p.altEmail && rng.chance(0.3)) {
      plant("esp_duplicate_subscriber");
      pushEsp(p, p.altEmail);
    }
  }

  const truth: GroundTruth = {
    persons: people.map((p) => ({
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      dob: p.dob,
      email: p.email,
      phone: p.phone,
      householdId: p.householdId,
      city: p.city,
      country: p.country,
      persona: p.persona,
    })),
    recordToPerson,
    plantedDefects: defects,
    causal: { stories: [], holdout: [], campaigns: [], withheldOrders: [], withheldRepeats: [] },
  };

  const tables: SourceTables = {
    crm_contacts: rng.shuffle(crm),
    shop_customers: rng.shuffle(shopCustomers),
    shop_orders: orders.sort((a, b) => a.order_date.localeCompare(b.order_date)),
    loyalty_members: rng.shuffle(loyalty),
    support_tickets: [],
    esp_subscribers: rng.shuffle(esp),
    email_events: emailEvents,
    web_events: [],
  };
  // ---------- step 3: what happened in the business (campaigns, a price rise, a feed outage) ----------
  // Runs on the clean orders. Everything below follows from the orders that are left, so a visit, an email
  // click or a ticket belongs to something that took place.
  truth.causal = plantCausalStories(tables, truth, seed, (personId, d) => {
    const p = personById.get(personId)!;
    return draftOrder(brng, when, p, p.traits, d, { onlineOnly: true });
  });
  // Order numbers count up with time. Orders lost in the outage keep theirs, so the gap shows in the numbers.
  const delivered = [...tables.shop_orders, ...truth.causal.withheldOrders].sort((a, b) => a.order_date.localeCompare(b.order_date) || a.order_id.localeCompare(b.order_id));
  let orderNo = 500000;
  for (const o of delivered) o.order_id = `ORD-${(orderNo += brng.weighted([[1, 8], [2, 2], [3, 1]]))}`;
  truth.causal.withheldRepeats.forEach((o, i) => (o.order_id = `NEVER-${String(i + 1).padStart(4, "0")}`));

  const ordersOf = new Map<string, ShopOrder[]>();
  for (const o of delivered) {
    const pid = recordToPerson[`shop:${o.shop_customer_id}`];
    ordersOf.set(pid, [...(ordersOf.get(pid) ?? []), o]);
  }

  // ---------- Loyalty balance: a point per euro over two years, less what was spent at the till ----------
  const memberOrders = (m: LoyaltyMember) => ordersOf.get(recordToPerson[`loyalty:${m.member_no}`]) ?? [];
  for (const m of loyalty) {
    const since = isoDate(addDays(AS_OF, -730));
    const spent = memberOrders(m).filter((o) => o.status === "fulfilled" && o.order_date >= since).reduce((s, o) => s + o.total_eur - o.discount_eur, 0);
    if (!recordToPerson[`loyalty:${m.member_no}`]) continue;
    m.tier = spent >= 1400 ? "Gold" : spent >= 450 ? "Silver" : "Bronze";
    m.points = Math.round((spent * { Gold: 1.5, Silver: 1.2, Bronze: 1 }[m.tier] + 50) * (brng.chance(0.45) ? 1 : brng.float(0.05, 0.9)));
  }

  // ---------- Support tickets (Zendesk-like); identity = requester ----------
  const tickets: SupportTicket[] = [];
  for (const p of people) {
    const history = (ordersOf.get(p.id) ?? []).filter((o) => o.order_date >= ts(addDays(AS_OF, -700)) && o.status !== "cancelled");
    const badTent = history.find(inTentBatch);
    const sentBack = history.filter((o) => o.status === "returned");
    const pT = (badTent ? 0.3 : 0) + (sentBack.length ? 0.15 : 0) + 0.85 * { champion: 0.5, regular: 0.35, occasional: 0.2, lapsed: 0.35, new: 0.3, browser: 0.08 }[p.persona];
    if (!rng.chance(pT)) continue;
    const count = rng.weighted<number>([
      [1, 6],
      [2, 3],
      [3, 1],
      [4, 1],
    ]);
    const requesters: { id: string; email: string | null; name: string; phone: string | null }[] = [];
    const makeRequester = (useAlt: boolean) => {
      const id = `ZD-U-${String(++seq.zdUser).padStart(5, "0")}`;
      recordToPerson[`support:${id}`] = p.id;
      let email: string | null = useAlt && p.altEmail ? p.altEmail : p.email;
      if (rng.chance(0.05)) {
        email = typo(email.split("@")[0]) + "@" + email.split("@")[1];
        plant("support_email_typo");
      }
      if (rng.chance(0.12)) email = null; // phone-only requester
      const r = {
        id,
        email,
        name: rng.chance(0.3) ? p.firstName.toLowerCase() : `${rng.chance(0.3) ? nickname(p.firstName) : p.firstName} ${rng.chance(0.25) ? surnameVariant(p.lastName) : p.lastName}`,
        phone: email === null || rng.chance(0.4) ? phoneFormat(p.phone, p.country) : null,
      };
      requesters.push(r);
      return r;
    };
    makeRequester(false);
    if (count > 1 && p.altEmail && rng.chance(0.3)) makeRequester(true);
    for (let t = 0; t < count; t++) {
      const r = rng.pick(requesters);
      // what the ticket is about follows from what the person ordered
      const online = history.filter((o) => o.channel !== "store");
      const fits = history.filter((o) => ["footwear", "jackets", "kids"].includes(o.category));
      const category =
        badTent && t === 0 && brng.chance(0.6)
          ? "Product fault"
          : brng.weighted([
              ["Delivery", online.length ? 34 : 2],
              ["Returns", sentBack.length ? 40 : history.length ? 6 : 0],
              ["Product fault", history.length ? 9 : 0],
              ["Sizing advice", fits.length ? 15 : 6],
              ["Payment", online.length ? 8 : 2],
              ["Account", 10],
              ["Loyalty points", 5],
            ] as const);
      const about = category === "Delivery" || category === "Payment" ? online : category === "Returns" && sentBack.length ? sentBack : category === "Sizing advice" ? fits : category === "Product fault" && badTent && t === 0 ? [badTent] : category === "Account" || category === "Loyalty points" ? [] : history;
      // parcels go wrong in the peak before Christmas more than in spring
      const order = about.length ? brng.weighted(about.map((o) => [o, category === "Delivery" && ["11", "12"].includes(o.order_date.slice(5, 7)) ? 2.5 : 1] as const)) : null;
      const [from, to] = ({ Delivery: [1, 9], Returns: [4, 21], "Product fault": [6, 120], "Sizing advice": [-4, 5], Payment: [0, 2] } as Record<string, [number, number]>)[category] ?? [0, 30];
      const at = order ? new Date(Date.parse(order.order_date) + brng.float(from, to) * DAY_MS) : dateBetween(addDays(AS_OF, -700), AS_OF);
      // the phone line and the chat close in the evening
      const day = at > AS_OF ? addDays(AS_OF, -brng.int(0, 3)) : at;
      const created = new Date(Date.parse(`${isoDate(day)}T00:00:00Z`) + (brng.weighted([[8, 5], [9, 9], [10, 10], [11, 9], [12, 7], [13, 7], [14, 8], [15, 8], [16, 8], [17, 5], [19, 4], [20, 4], [21, 2]]) * 3600 + brng.int(0, 3599)) * 1000);
      const channel = r.email ? (brng.chance(p.traits.age < 40 ? 0.55 : 0.25) ? ("chat" as const) : ("email" as const)) : ("phone" as const);
      const busy = (created.getUTCMonth() >= 10 ? 2.3 : created.getUTCMonth() === 6 ? 1.4 : 1) * ([0, 6].includes(created.getUTCDay()) ? 1.6 : 1);
      const wait = channel === "phone" ? brng.float(0.1, 0.4) * busy : channel === "chat" ? Math.exp(brng.normal(-0.7, 0.7)) * busy : Math.exp(brng.normal(2.1, 0.65)) * busy;
      // a slow answer costs more satisfaction than the problem itself, except for a broken product
      const mood = 4.75 - ({ "Product fault": 1.25, Delivery: 0.55, Returns: 0.45, Payment: 0.4 }[category as string] ?? 0) - Math.min(2.4, wait / 17) - (p.persona === "lapsed" ? 0.55 : 0) + brng.normal(0, 0.75);
      let csat: number | null = brng.chance(0.58) ? Math.max(1, Math.min(5, Math.round(mood))) : null;
      if (rng.chance(0.01)) {
        csat = rng.pick([0, 6, 10]);
        plant("csat_out_of_range");
      }
      tickets.push({
        ticket_id: `T-${++seq.ticket}`,
        requester_id: r.id,
        requester_name: r.name,
        requester_email: r.email,
        requester_phone: r.phone,
        created_at: ts(created),
        channel,
        category,
        status: created.getTime() > AS_OF.getTime() - 10 * DAY_MS ? rng.pick(["open", "pending"] as const) : "solved",
        csat,
        first_response_hours: Math.round(Math.max(0.1, wait) * 10) / 10,
      });
    }
  }

  tables.support_tickets = tickets.sort((a, b) => a.created_at.localeCompare(b.created_at));
  tables.support_tickets.forEach((t, i) => (t.ticket_id = `T-${80001 + i}`));

  // ---------- Email sends, opens and clicks ----------
  const respondedTo = new Map(truth.causal.campaigns.map((c) => [c.id, new Set(c.responders)]));
  const visits: { person: Person; visit: Visit; account?: string }[] = [];
  const react = (sub: EspSubscriber, p: Person, campaignId: string, sent: Date, topics: string[]) => {
    const bought = respondedTo.get(campaignId)?.has(p.id) ?? false;
    const keen = relevance(p.traits, topics);
    if (!brng.chance(bought ? 0.95 : Math.min(0.92, (p.engagement + 0.1) * keen))) return;
    // half the opens come within a few hours, the tail takes days
    const opened = new Date(sent.getTime() + Math.exp(brng.normal(5.3, 1.35)) * 60_000);
    if (opened > AS_OF) return;
    emailEvents.push({ subscriber_id: sub.subscriber_id, campaign_id: campaignId, type: "open", ts: ts(opened) });
    if (!brng.chance(bought ? 0.85 : Math.min(0.7, p.engagement * 0.75 * keen))) return;
    const clicked = new Date(opened.getTime() + brng.int(8, 420) * 1000);
    if (clicked > AS_OF) return;
    emailEvents.push({ subscriber_id: sub.subscriber_id, campaign_id: campaignId, type: "click", ts: ts(clicked) });
    const visit = browse(brng, p.traits, clicked, topics.length ? brng.pick(topics) : undefined);
    visits.push({ person: p, visit: { ...visit, at: new Date(clicked.getTime() + brng.int(2, 9) * 1000) } });
  };
  for (const a of audience) {
    for (const c of CAMPAIGNS) {
      const sent = new Date(`${c.date}T09:00:00Z`);
      if (sent < a.from || (a.until && sent > a.until)) continue;
      if (c.countries && !c.countries.includes(a.person.country)) continue;
      const last = (ordersOf.get(a.person.id) ?? []).filter((o) => o.order_date < ts(sent)).at(-1);
      if (c.inactiveDays && (!last || last.order_date >= ts(addDays(sent, -c.inactiveDays)))) continue;
      emailEvents.push({ subscriber_id: a.sub.subscriber_id, campaign_id: c.id, type: "sent", ts: ts(sent) });
      if (a.sub.consent_status === "bounced") emailEvents.push({ subscriber_id: a.sub.subscriber_id, campaign_id: c.id, type: "bounce", ts: ts(new Date(sent.getTime() + brng.int(1, 90) * 1000)) });
      else react(a.sub, a.person, c.id, sent, c.topics);
    }
  }
  // the two campaigns with a holdout were sent while planting; people read those emails too
  for (const [id, sent, topics] of [[NL_CAMPAIGN_ID, NL_CAMPAIGN_SEND, ["footwear", "tents", "cycling"]], [DE_CAMPAIGN_ID, DE_CAMPAIGN_SEND, ["jackets", "footwear"]]] as const) {
    const to = new Set(emailEvents.filter((e) => e.campaign_id === id && e.type === "sent").map((e) => e.subscriber_id));
    for (const a of audience) if (to.has(a.sub.subscriber_id)) react(a.sub, a.person, id, new Date(`${sent}T09:00:00Z`), [...topics]);
  }
  tables.email_events = emailEvents.sort((a, b) => a.ts.localeCompare(b.ts));

  // ---------- Web and app events (Segment-like), kept for 180 days ----------
  const web: WebEvent[] = [];
  const windowStart = addDays(AS_OF, -180);
  const sessionsByPersona: Record<Persona, number> = { champion: 17, regular: 8, occasional: 4, lapsed: 1.2, new: 7, browser: 7 };
  for (const p of people) {
    const ds = pickDays(brng, p.traits, p.country, 0, 180, Math.round(brng.poisson(sessionsByPersona[p.persona]) * Math.exp(brng.normal(-0.1, 0.45))));
    for (const d of ds) visits.push({ person: p, visit: browse(brng, p.traits, d) });
    for (const o of ordersOf.get(p.id) ?? []) {
      if (o.channel === "store" || o.order_date < ts(windowStart) || o.order_date > ts(AS_OF)) continue;
      for (const visit of journey(brng, p.traits, o)) visits.push({ person: p, visit, account: o.shop_customer_id });
    }
  }
  const anonOf = new Map(people.map((p) => [p.id, `anon-${p.id.slice(1)}-${brng.int(100, 999)}`]));
  for (const { person: p, visit, account } of visits) {
    if (visit.at < windowStart) continue;
    const ids = shopIdsByPerson.get(p.id);
    const buys = account && visit.events.at(-1) === "checkout";
    const loggedIn = buys ? account : ids && brng.chance(0.7) ? (account ?? brng.pick(ids)) : null;
    let at = visit.at.getTime();
    visit.events.forEach((event) => {
      if (at <= AS_OF.getTime())
        web.push({ event_id: "", anonymous_id: anonOf.get(p.id)!, user_id: loggedIn, event, category: event === "page_view" || event === "app_open" ? null : visit.category, device: visit.device, ts: ts(new Date(at)) });
      at += (buys ? brng.int(20, 45) : Math.round(Math.exp(brng.normal(3.9, 0.9))) + 3) * 1000;
    });
  }
  web.sort((a, b) => a.ts.localeCompare(b.ts));
  web.forEach((e, i) => (e.event_id = `EV-${String(i + 1).padStart(7, "0")}`));
  for (const e of rng.sample(web, Math.round(web.length * 0.01))) {
    web.push({ ...e });
    plant("duplicate_event");
  }
  for (const e of rng.sample(web, Math.round(web.length * 0.004))) {
    e.ts = ts(addDays(AS_OF, rng.int(1, 3)));
    plant("clock_skew_event");
  }
  tables.web_events = web.sort((a, b) => a.ts.localeCompare(b.ts));

  // ---------- planted order defects, last: they are faults in the extract, not in what happened ----------
  const shipped = tables.shop_orders;
  for (const o of shipped) {
    const r = rng.next();
    if (r < 0.006) {
      o.total_eur = -Math.abs(o.total_eur);
      plant("negative_order_total");
    } else if (r < 0.01) {
      o.order_date = o.order_date.replace(/^\d{4}/, "2027").replace("-02-29", "-02-28"); // the wrong year
      plant("future_order_date");
    } else if (r < 0.015) {
      o.shop_customer_id = `SH-${rng.int(900000, 999999)}`;
      plant("orphan_order");
    }
  }
  const dupOrders = rng.sample(shipped, Math.round(shipped.length * 0.004)).map((o) => ({ ...o }));
  dupOrders.forEach(() => plant("duplicate_order_row"));
  tables.shop_orders = [...shipped, ...dupOrders].sort((a, b) => a.order_date.localeCompare(b.order_date));
  return { tables, truth };
}
