/**
 * Answer-key checks for the planted causal stories. The eval gate fails if a story is
 * missing from the data or if the noise-only period overlaps a planted cause.
 */
import { BE_PAUSE_FROM, DE_PRICE_FROM, NL_LIFT_FROM, NL_LIFT_TO, NOISE_FROM, NOISE_TO, OUTAGE_FROM } from "../data/causal";
import { COUNTRY_NAMES } from "../data/reference";
import type { CausalTruth } from "../data/causal";
import type { OrderFact } from "../profile/order-facts";
import type { Profile } from "../profile/types";
import { weekStart } from "../profile/weekly-facts";

export interface CausalCheck {
  id: string;
  ok: boolean;
  detail: string;
}

const placed = (orders: OrderFact[]) => orders.filter((o) => o.status !== "cancelled");
const inRange = (d: string, from: string, to: string) => d >= from && d <= to;

function personToProfile(profiles: Profile[], recordToPerson: Record<string, string>) {
  const map = new Map<string, string>();
  for (const p of profiles) {
    for (const r of p.records) {
      const person = recordToPerson[r.key];
      if (person && !map.has(person)) map.set(person, p.id);
    }
    for (const person of p.truthPersons) if (!map.has(person)) map.set(person, p.id);
  }
  return map;
}

export function checkCausalAnswerKey(opts: {
  causal: CausalTruth;
  orders: OrderFact[];
  profiles: Profile[];
  recordToPerson: Record<string, string>;
}): CausalCheck[] {
  const { causal, orders, profiles, recordToPerson } = opts;
  const checks: CausalCheck[] = [];
  const ids = new Set(causal.stories.map((s) => s.id));
  for (const id of ["nl-spring-campaign", "be-winback-pause", "de-price-rise", "shop-feed-outage", "noise-control"]) {
    checks.push({ id: `story:${id}`, ok: ids.has(id), detail: ids.has(id) ? "present" : "missing from the answer key" });
  }

  const map = personToProfile(profiles, recordToPerson);
  const holdoutProfiles = new Set(causal.holdout.filter((h) => h.holdout).map((h) => map.get(h.personId)).filter(Boolean) as string[]);
  const treatedProfiles = new Set(causal.holdout.filter((h) => !h.holdout).map((h) => map.get(h.personId)).filter(Boolean) as string[]);
  const nlWindow = placed(orders).filter((o) => o.country === COUNTRY_NAMES.NL && inRange(o.orderDate, NL_LIFT_FROM, NL_LIFT_TO));
  const repeatCount = (ids: Set<string>) => {
    const hist = new Map<string, number>();
    for (const o of placed(orders).filter((x) => ids.has(x.profileId)).sort((a, b) => a.orderDate.localeCompare(b.orderDate))) {
      hist.set(o.profileId, (hist.get(o.profileId) ?? 0) + 1);
    }
    return nlWindow.filter((o) => ids.has(o.profileId) && (hist.get(o.profileId) ?? 0) > 1).length;
  };
  const treatedRate = treatedProfiles.size ? repeatCount(treatedProfiles) / treatedProfiles.size : 0;
  const holdoutRate = holdoutProfiles.size ? repeatCount(holdoutProfiles) / holdoutProfiles.size : 0;
  checks.push({
    id: "nl-spring-campaign",
    ok: treatedProfiles.size >= 5 && holdoutProfiles.size >= 5 && treatedRate > holdoutRate,
    detail: `treated ${treatedRate.toFixed(2)} vs holdout ${holdoutRate.toFixed(2)} April-May NL orders per customer`,
  });

  const be = placed(orders).filter((o) => o.country === COUNTRY_NAMES.BE);
  const reactivation = (from: string, to: string) => {
    const seen = new Map<string, string>();
    let n = 0;
    for (const o of be.slice().sort((a, b) => a.orderDate.localeCompare(b.orderDate))) {
      const prev = seen.get(o.profileId);
      if (prev && inRange(o.orderDate, from, to) && (Date.parse(`${o.orderDate}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`)) / 86_400_000 >= 180) n++;
      seen.set(o.profileId, o.orderDate);
    }
    return n;
  };
  const beBefore = reactivation("2026-03-01", "2026-08-31");
  const beAfter = reactivation(BE_PAUSE_FROM, "2026-11-30");
  checks.push({
    id: "be-winback-pause",
    ok: beBefore > beAfter,
    detail: `BE reactivations Mar-Aug ${beBefore}, Sep-Nov ${beAfter}`,
  });

  const de = placed(orders).filter((o) => o.country === COUNTRY_NAMES.DE && o.isFulfilled);
  const aov = (rows: OrderFact[]) => (rows.length ? rows.reduce((s, o) => s + o.netEur, 0) / rows.length : 0);
  const before = de.filter((o) => o.orderDate < DE_PRICE_FROM && o.orderDate >= "2026-01-01");
  const after = de.filter((o) => o.orderDate >= DE_PRICE_FROM);
  const weeks = (rows: OrderFact[]) => new Set(rows.map((o) => weekStart(o.orderDate))).size || 1;
  const freqBefore = before.length / weeks(before);
  const freqAfter = after.length / weeks(after);
  checks.push({
    id: "de-price-rise",
    ok: aov(after) > aov(before) && freqAfter < freqBefore,
    detail: `DE AOV ${aov(before).toFixed(1)} -> ${aov(after).toFixed(1)}; orders/week ${freqBefore.toFixed(1)} -> ${freqAfter.toFixed(1)}`,
  });

  const outageWeek = weekStart(OUTAGE_FROM);
  const weekOrders = (week: string) => placed(orders).filter((o) => weekStart(o.orderDate) === week).length;
  const adjacent = (weekOrders("2026-06-01") + weekOrders("2026-06-15")) / 2;
  checks.push({
    id: "shop-feed-outage",
    ok: causal.withheldOrders.length > 0 && weekOrders(outageWeek) < adjacent * 0.7,
    detail: `outage week ${weekOrders(outageWeek)} orders, adjacent mean ${adjacent.toFixed(1)}, withheld ${causal.withheldOrders.length}`,
  });

  const noiseOverlap = causal.stories.filter((s) => s.cause && s.from <= NOISE_TO && s.to >= NOISE_FROM);
  const noise = causal.stories.find((s) => s.id === "noise-control");
  checks.push({
    id: "noise-control",
    ok: noise?.cause === null && noiseOverlap.length === 0,
    detail: noiseOverlap.length ? `causes overlap noise: ${noiseOverlap.map((s) => s.id).join(", ")}` : "January 2026 has no planted cause",
  });

  return checks;
}
