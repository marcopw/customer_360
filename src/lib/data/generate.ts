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
import { plantCausalStories } from "./causal";
import { AS_OF, DAY_MS, Rng, addDays, isoDate } from "./random";
import {
  CAMPAIGNS,
  CANONICAL_FIRST,
  CATEGORIES,
  CITIES,
  EMAIL_DOMAINS,
  FIRST_NAMES,
  LAST_NAMES,
  LEAD_SOURCES,
  STORES,
  NAME_PARTICLES,
  PLACE_SYNONYMS,
  STREET_NAMES,
  type Country,
  TICKET_CATEGORIES,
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
  favourite: string[];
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
  const rng = new Rng(opts.seed ?? 20261214);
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
  const people: Person[] = [];
  const usedEmails = new Set<string>();
  let household = 0;
  for (let i = 0; i < n; i++) {
    const partnerOf = i > 10 && rng.chance(0.12) ? people[rng.int(0, people.length - 1)] : null;
    let first = rng.pick(CANONICAL_FIRST);
    if (partnerOf) while (first === partnerOf.firstName) first = rng.pick(CANONICAL_FIRST);
    const address = partnerOf ? partnerOf.address : makeAddress();
    const last = partnerOf && rng.chance(0.7) ? partnerOf.lastName : rng.pick(LAST_NAMES[address.country]);
    const persona = rng.weighted(PERSONA_WEIGHTS);
    const signup =
      persona === "new"
        ? dateBetween(addDays(AS_OF, -110), addDays(AS_OF, -5))
        : dateBetween(new Date("2019-01-15"), new Date("2025-10-01"));
    const dob = isoDate(dateBetween(new Date("1950-01-01"), new Date("2005-12-31")));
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
      consentEmail: rng.chance(0.72),
      signup,
      favourite: rng.sample(
        CATEGORIES.map((c) => c.id),
        2,
      ),
      engagement: { champion: 0.55, regular: 0.38, occasional: 0.22, lapsed: 0.08, new: 0.45, browser: 0.25 }[persona],
    });
  }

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
      lead_source: rng.pick(LEAD_SOURCES),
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
    const span = (minAgo: number, maxAgo: number, count: number) =>
      Array.from({ length: count }, () => addDays(AS_OF, -rng.int(minAgo, maxAgo))).sort((a, b) => a.getTime() - b.getTime());
    const earliest = Math.floor((AS_OF.getTime() - p.signup.getTime()) / DAY_MS);
    const cap = (d: number) => Math.max(1, Math.min(d, earliest));
    switch (p.persona) {
      case "champion": {
        const ds = span(1, cap(720), rng.int(8, 18));
        ds.push(addDays(AS_OF, -rng.int(2, 55)));
        return ds;
      }
      case "regular": {
        const ds = span(30, cap(700), rng.int(2, 6));
        ds.push(addDays(AS_OF, -rng.int(10, 170)));
        return ds;
      }
      case "occasional":
        return span(120, cap(420), rng.int(1, 3));
      case "lapsed":
        return span(Math.min(400, cap(1100)), cap(1100), rng.int(2, 6));
      case "new":
        return span(1, cap(100), rng.int(1, 2));
      default:
        return [];
    }
  };

  for (const p of people) {
    const dates = orderPlan(p);
    if (dates.length === 0 && !rng.chance(0.4)) continue;
    const main = pushShop(p, false);
    const accounts = [main];
    if (dates.length > 1 && rng.chance(0.16)) {
      plant("guest_checkout_duplicate");
      accounts.push(pushShop(p, true));
    }
    for (const d of dates) {
      const catId = rng.chance(0.65) ? rng.pick(p.favourite) : rng.pick(CATEGORIES).id;
      const cat = CATEGORIES.find((c) => c.id === catId)!;
      const items = rng.weighted<number>([
        [1, 6],
        [2, 3],
        [3, 1],
      ]);
      const total = Math.round(cat.avgPrice * items * Math.exp(rng.normal(0, 0.35)) * 100) / 100;
      const channel = rng.weighted<ShopOrder["channel"]>([
        ["web", 5],
        ["app", 3],
        ["store", 2],
      ]);
      const status = rng.weighted<ShopOrder["status"]>([
        ["fulfilled", 90],
        ["returned", 7],
        ["cancelled", 3],
      ]);
      orders.push({
        order_id: `ORD-${++seq.order}`,
        shop_customer_id: accounts.length > 1 && rng.chance(0.4) ? accounts[1] : main,
        order_date: ts(new Date(d.getTime() + rng.int(8, 20) * 3_600_000)),
        channel,
        store_id: channel === "store" ? (STORES.find((s) => s.city === p.city) ?? rng.pick(STORES)).id : null,
        category: catId,
        items,
        total_eur: total,
        discount_eur: rng.chance(0.25) ? Math.round(total * 0.15 * 100) / 100 : 0,
        status,
      });
    }
  }
  // planted order defects
  for (const o of orders) {
    const r = rng.next();
    if (r < 0.006) {
      o.total_eur = -Math.abs(o.total_eur);
      plant("negative_order_total");
    } else if (r < 0.01) {
      o.order_date = ts(addDays(AS_OF, rng.int(30, 400)));
      plant("future_order_date");
    } else if (r < 0.015) {
      o.shop_customer_id = `SH-${rng.int(900000, 999999)}`;
      plant("orphan_order");
    }
  }
  const dupOrders = rng.sample(orders, Math.round(orders.length * 0.004)).map((o) => ({ ...o }));
  dupOrders.forEach(() => plant("duplicate_order_row"));
  orders.push(...dupOrders);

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
    const tier = p.persona === "champion" ? "Gold" : p.persona === "regular" ? rng.pick(["Silver", "Gold"] as const) : rng.pick(["Bronze", "Silver"] as const);
    loyalty.push({
      member_no: id,
      full_name: name,
      email,
      mobile: rng.chance(0.85) ? phoneFormat(p.phone, p.country) : null,
      postcode: ((a) => postcodeFormat(a.postcode, a.country))(p.previousAddress && rng.chance(0.3) ? p.previousAddress : p.address),
      dob,
      home_store: (STORES.find((s) => s.city === p.city) ?? rng.pick(STORES)).id,
      tier,
      points: rng.int(0, tier === "Gold" ? 9000 : 2500),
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

  // ---------- Support tickets (Zendesk-like); identity = requester ----------
  const tickets: SupportTicket[] = [];
  for (const p of people) {
    const pT = { champion: 0.5, regular: 0.35, occasional: 0.2, lapsed: 0.35, new: 0.3, browser: 0.08 }[p.persona];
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
      const created = dateBetween(addDays(AS_OF, -700), AS_OF);
      let csat: number | null = rng.chance(0.6) ? rng.weighted<number>([[5, 5], [4, 4], [3, 2], [2, 1], [1, 1]]) : null;
      if (p.persona === "lapsed" && csat !== null && rng.chance(0.5)) csat = rng.pick([1, 2]);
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
        channel: r.email ? rng.pick(["email", "chat"] as const) : "phone",
        category: rng.pick(TICKET_CATEGORIES),
        status: created.getTime() > AS_OF.getTime() - 10 * DAY_MS ? rng.pick(["open", "pending"] as const) : "solved",
        csat,
        first_response_hours: Math.round(Math.max(0.2, rng.normal(9, 7)) * 10) / 10,
      });
    }
  }

  // ---------- ESP subscribers and email events (Braze-like) ----------
  const esp: EspSubscriber[] = [];
  const emailEvents: EmailEvent[] = [];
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
    const consentAt = status === "subscribed" ? signup : dateBetween(signup, AS_OF);
    esp.push({
      subscriber_id: id,
      email: addr,
      first_name: rng.chance(0.8) ? (rng.chance(0.2) ? nickname(p.firstName) : p.firstName) : null,
      consent_status: status,
      consent_updated_at: ts(consentAt),
      signup_source: rng.pick(["checkout", "footer form", "store tablet", "competition"]),
    });
    for (const c of CAMPAIGNS) {
      const cd = new Date(`${c.date}T09:00:00Z`);
      if (cd < signup) continue;
      if (status !== "subscribed" && cd > consentAt) continue;
      emailEvents.push({ subscriber_id: id, campaign_id: c.id, type: "sent", ts: ts(cd) });
      if (status === "bounced") {
        emailEvents.push({ subscriber_id: id, campaign_id: c.id, type: "bounce", ts: ts(cd) });
        continue;
      }
      if (rng.chance(p.engagement + 0.1)) {
        emailEvents.push({ subscriber_id: id, campaign_id: c.id, type: "open", ts: ts(addDays(cd, rng.float(0, 3))) });
        if (rng.chance(p.engagement)) emailEvents.push({ subscriber_id: id, campaign_id: c.id, type: "click", ts: ts(addDays(cd, rng.float(0, 3))) });
      }
    }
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

  // ---------- Web and app events (Segment-like) ----------
  const web: WebEvent[] = [];
  const sessionsByPersona: Record<Persona, number> = { champion: 22, regular: 10, occasional: 4, lapsed: 1, new: 9, browser: 7 };
  for (const p of people) {
    const ids = shopIdsByPerson.get(p.id);
    const anon = `anon-${p.id.slice(1)}-${rng.int(100, 999)}`;
    const sessions = rng.poisson(sessionsByPersona[p.persona]);
    for (let s = 0; s < sessions; s++) {
      const start = dateBetween(addDays(AS_OF, p.persona === "lapsed" ? -420 : -180), AS_OF);
      const device = rng.weighted<WebEvent["device"]>([
        ["desktop", 4],
        ["mobile", 3],
        ["ios_app", 2],
        ["android_app", 1],
      ]);
      const loggedIn = ids && rng.chance(0.7) ? rng.pick(ids) : null;
      const cat = rng.chance(0.7) ? rng.pick(p.favourite) : rng.pick(CATEGORIES).id;
      const steps: WebEvent["event"][] = [device.endsWith("app") ? "app_open" : "page_view", "product_view"];
      if (rng.chance(0.5)) steps.push("search");
      if (rng.chance(0.3)) steps.push("add_to_cart");
      if (steps.includes("add_to_cart") && rng.chance(0.45)) steps.push("checkout");
      steps.forEach((ev, k) => {
        web.push({
          event_id: `EV-${String(++seq.web).padStart(7, "0")}`,
          anonymous_id: anon,
          user_id: loggedIn,
          event: ev,
          category: ev === "page_view" || ev === "app_open" ? null : cat,
          device,
          ts: ts(new Date(start.getTime() + k * rng.int(20, 240) * 1000)),
        });
      });
    }
  }
  for (const e of rng.sample(web, Math.round(web.length * 0.01))) {
    web.push({ ...e });
    plant("duplicate_event");
  }
  for (const e of rng.sample(web, Math.round(web.length * 0.004))) {
    e.ts = ts(addDays(AS_OF, rng.int(1, 3)));
    plant("clock_skew_event");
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
    support_tickets: tickets.sort((a, b) => a.created_at.localeCompare(b.created_at)),
    esp_subscribers: rng.shuffle(esp),
    email_events: emailEvents.sort((a, b) => a.ts.localeCompare(b.ts)),
    web_events: web.sort((a, b) => a.ts.localeCompare(b.ts)),
  };
  truth.causal = plantCausalStories(tables, truth, opts.seed ?? 20261214);
  return { tables, truth };
}
