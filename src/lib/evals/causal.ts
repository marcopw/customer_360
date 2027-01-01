/**
 * Answer-key checks for the planted causal stories. The eval gate fails if a story is
 * missing from the data or if the noise-only period overlaps a planted cause.
 */
import { BE_PAUSE_FROM, DE_DROP_SHARE, DE_PRICE_FROM, NL_CAMPAIGN_ID, NL_LIFT_FROM, NL_LIFT_TO, NOISE_FROM, NOISE_TO, HEADROOM_FROM, HEADROOM_TO } from "../data/causal";
import { COUNTRY_NAMES } from "../data/reference";
import type { CausalTruth, SourceDailyVolume } from "../data/causal";
import type { EmailEvent } from "../data/types";
import { personToProfile } from "../profile/person-map";
import type { OrderFact } from "../profile/order-facts";
import type { Profile } from "../profile/types";

export interface CausalCheck {
  id: string;
  ok: boolean;
  detail: string;
}

const placed = (orders: OrderFact[]) => orders.filter((o) => o.status !== "cancelled");
const inRange = (d: string, from: string, to: string) => d >= from && d <= to;

export function checkCausalAnswerKey(opts: {
  causal: CausalTruth;
  orders: OrderFact[];
  profiles: Profile[];
  recordToPerson: Record<string, string>;
  emailEvents?: EmailEvent[];
  volume?: SourceDailyVolume[];
  calendarIds?: string[];
}): CausalCheck[] {
  const { causal, orders, profiles, recordToPerson } = opts;
  const checks: CausalCheck[] = [];
  const ids = new Set(causal.stories.map((s) => s.id));
  for (const id of ["nl-spring-campaign", "be-winback-pause", "de-price-rise", "de-repeat-gap", "shop-feed-outage", "noise-control"]) {
    checks.push({ id: `story:${id}`, ok: ids.has(id) && causal.stories.find((s) => s.id === id)!.effectUnit.length > 0, detail: ids.has(id) ? `effect ${causal.stories.find((s) => s.id === id)!.effectSize} ${causal.stories.find((s) => s.id === id)!.effectUnit}` : "missing from the answer key" });
  }

  const map = personToProfile(profiles, recordToPerson);
  const holdoutProfiles = new Set(causal.holdout.filter((h) => h.holdout).map((h) => map.get(h.personId)).filter(Boolean) as string[]);
  const treatedProfiles = new Set(causal.holdout.filter((h) => !h.holdout).map((h) => map.get(h.personId)).filter(Boolean) as string[]);
  const nlWindow = placed(orders).filter((o) => o.country === COUNTRY_NAMES.NL && inRange(o.orderDate, NL_LIFT_FROM, NL_LIFT_TO));
  const earlier = new Map<string, string[]>();
  for (const o of placed(orders).slice().sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.orderId.localeCompare(b.orderId))) {
    earlier.set(o.profileId, [...(earlier.get(o.profileId) ?? []), o.orderId]);
  }
  const repeatCount = (group: Set<string>) =>
    nlWindow.filter((o) => {
      if (!group.has(o.profileId)) return false;
      const idsFor = earlier.get(o.profileId) ?? [];
      return idsFor.indexOf(o.orderId) > 0;
    }).length;
  const treatedRate = treatedProfiles.size ? repeatCount(treatedProfiles) / treatedProfiles.size : 0;
  const holdoutRate = holdoutProfiles.size ? repeatCount(holdoutProfiles) / holdoutProfiles.size : 0;
  const nlStory = causal.stories.find((s) => s.id === "nl-spring-campaign");
  checks.push({
    id: "nl-spring-campaign",
    ok: treatedProfiles.size >= 5 && holdoutProfiles.size >= 5 && treatedRate > holdoutRate && (nlStory?.effectSize ?? 0) > 0 && (nlStory?.effectSize ?? 1) < 0.5,
    detail: `treated ${treatedRate.toFixed(2)} vs holdout ${holdoutRate.toFixed(2)} April-May NL repeat orders per customer; planted uplift ${nlStory?.effectSize.toFixed(3)}`,
  });

  if (opts.emailEvents) {
    const sent = new Set(opts.emailEvents.filter((e) => e.campaign_id === NL_CAMPAIGN_ID && e.type === "sent").map((e) => e.subscriber_id));
    const holdoutSent = causal.holdout.filter((h) => h.holdout).some((h) =>
      Object.entries(recordToPerson).some(([k, p]) => p === h.personId && k.startsWith("esp:") && sent.has(k.slice(4))),
    );
    checks.push({ id: "nl-holdout-unsent", ok: !holdoutSent && sent.size > 0, detail: holdoutSent ? "a holdout customer received the campaign email" : `${sent.size} treated sends, holdout unsent` });
  }

  const be = placed(orders).filter((o) => o.country === COUNTRY_NAMES.BE);
  const reactivation = (from: string, to: string) => {
    const seen = new Map<string, string>();
    let n = 0;
    for (const o of be.slice().sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.orderId.localeCompare(b.orderId))) {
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
  // The second half holds the outdoor season's sales and Black Friday, so the fall is read against the other countries.
  const rest = placed(orders).filter((o) => o.country !== COUNTRY_NAMES.DE && o.country !== null && o.isFulfilled && o.orderDate >= "2026-01-01");
  const restBefore = rest.filter((o) => o.orderDate < DE_PRICE_FROM).length;
  const restAfter = rest.length - restBefore;
  const deChange = after.length / before.length;
  const restChange = restAfter / restBefore;
  checks.push({
    id: "de-price-rise",
    ok: aov(after) > aov(before) && deChange < restChange,
    detail: `DE AOV ${aov(before).toFixed(1)} -> ${aov(after).toFixed(1)}; orders Jul-Nov against Jan-Jun: DE ×${deChange.toFixed(2)}, other countries ×${restChange.toFixed(2)}`,
  });
  const deStory = causal.stories.find((s) => s.id === "de-price-rise");
  checks.push({
    id: "de-drop-share",
    ok: deStory?.dropShare === DE_DROP_SHARE,
    detail: deStory?.dropShare === DE_DROP_SHARE ? `DE drop share ${DE_DROP_SHARE}` : "DE drop share missing from the answer key",
  });

  const volumeRow = (d: string) => opts.volume?.find((v) => v.loadDate === d);
  const dayRows = (d: string) => volumeRow(d)?.rows ?? placed(orders).filter((o) => o.orderDate === d).length;
  const nearby = (dayRows("2026-06-07") + dayRows("2026-06-11")) / 2;
  const outageDates = ["2026-06-08", "2026-06-09", "2026-06-10"];
  const outageDays = outageDates.map(dayRows);
  const outageMean = outageDays.reduce((s, n) => s + n, 0) / outageDays.length;
  const zeroDaysPresent = !opts.volume || outageDates.every((d) => volumeRow(d)?.rows === 0);
  checks.push({
    id: "shop-feed-outage",
    ok: causal.withheldOrders.length > 0 && outageMean < nearby * 0.5 && zeroDaysPresent && !(opts.calendarIds ?? []).includes("EVT-FEED-OUTAGE"),
    detail: `outage days mean ${outageMean.toFixed(1)} vs nearby ${nearby.toFixed(1)}, withheld ${causal.withheldOrders.length}`,
  });

  // Headroom story: in the scoring window German orders per customer sit well below Dutch ones.
  const opc = (country: string) => {
    const rows = placed(orders).filter((o) => o.country === country && inRange(o.orderDate, HEADROOM_FROM, HEADROOM_TO));
    return rows.length / Math.max(1, new Set(rows.map((o) => o.profileId)).size);
  };
  const deOpc = opc(COUNTRY_NAMES.DE);
  const nlOpc = opc(COUNTRY_NAMES.NL);
  checks.push({
    id: "de-repeat-gap",
    ok: causal.withheldRepeats.length > 0 && deOpc < nlOpc * 0.85,
    detail: `Jan-Jun orders per customer DE ${deOpc.toFixed(2)} vs NL ${nlOpc.toFixed(2)}; ${causal.withheldRepeats.length} German repeat orders withheld`,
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
