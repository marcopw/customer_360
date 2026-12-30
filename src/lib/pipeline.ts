/**
 * End-to-end pipeline: generate -> contract checks -> standardise -> match -> cluster ->
 * survive -> profile -> evaluate. Pure function; scripts/pipeline.ts writes its output.
 */
import { profileTable, type TableProfile } from "./models/profile-schema";
import { generate } from "./data/generate";
import { AS_OF } from "./data/random";
import type { SourceTables, TableName } from "./data/types";
import { CONTRACTS } from "./quality/contracts";
import { runQuality, type CheckFailure, type QualityReport } from "./quality/engine";
import { runMonitor, type MonitorResult } from "./quality/monitor";
import { clusterPairs, evaluateClusters, SWEEP_THRESHOLDS, type LinkageMetrics } from "./resolution/cluster";
import { COMPARISONS } from "./resolution/compare";
import { BLOCKING_RULES, runLinkage, type ModelParams } from "./resolution/model";
import { buildIdentityRecords, type IdentityRecord, type IdentitySource } from "./resolution/records";
import { SURVIVORSHIP_RULES } from "./resolution/survivorship";
import { buildProfiles, groupBy, toLite } from "./profile/build";
import type { CausalTruth, SourceDailyVolume } from "./data/causal";
import { eventCalendarRows, shopOrderDailyVolume } from "./data/causal";
import { buildMeasureFacts, type MeasureFact } from "./strategy/measures";
import { DEFAULT_STRATEGY } from "./strategy/versions";
import { buildOrderFacts, type OrderFact } from "./profile/order-facts";
import { buildEventFacts, type EventFacts } from "./profile/event-facts";
import { personToProfile } from "./profile/person-map";
import type { Profile, ProfileLite } from "./profile/types";
import { buildWeeklyFacts, type CampaignExposure, type WeeklyFact } from "./profile/weekly-facts";

export const DEFAULT_THRESHOLD = 12;

export interface LinkageArtifact {
  threshold: number;
  params: ModelParams;
  comparisons: { id: string; label: string; levels: string[] }[];
  blockingRules: { id: string; label: string; pairs: number }[];
  sweep: LinkageMetrics[];
  sweepNoGuardrails: LinkageMetrics[];
  metrics: LinkageMetrics;
  /** compact: [a, b, weightBits*100, truthSame(0/1), ...comparison levels] */
  pairs: number[][];
  records: { key: string; source: IdentitySource; name: string; email: string | null; phone: string | null; postcode: string | null; dob: string | null; first: string | null }[];
  truth: (string | null)[];
  blockingRecall: number;
}

export interface Impact {
  identityRecords: number;
  goldenProfiles: number;
  truePersons: number;
  inflationPct: number;
  duplicateMailRecipients: number;
  mailCostPerPiece: number;
  mailingsPerYear: number;
  annualMailWaste: number;
  consentConflicts: number;
  hiddenHighValue: number;
  hiddenHighValueRevenue: number;
  multiSystemProfiles: number;
  fragmentedRevenue: number;
  emailableBefore: number;
  emailableAfter: number;
}

export interface PipelineOutput {
  meta: {
    generatedAt: string;
    asOf: string;
    seed: number;
    tables: Record<TableName, number>;
    plantedDefects: Record<string, number>;
    truePersons: number;
    survivorshipRules: typeof SURVIVORSHIP_RULES;
    stages: { id: string; label: string; input: number; output: number; ms: number }[];
    /** Observed physical schema of every source table and of the profile summary. */
    schema: TableProfile[];
  };
  quality: QualityReport & { quarantineTotal: number };
  monitor: MonitorResult;
  linkage: LinkageArtifact;
  profiles: Profile[];
  lite: ProfileLite[];
  /** One row per linked, non-quarantined order: the agent's order grain. */
  orderFacts: OrderFact[];
  /** Email events, support tickets and web events with their dates, linked to profiles. No personal data. */
  eventFacts: EventFacts;
  weeklyFacts: WeeklyFact[];
  /** Weekly base measures of the default strategy model: the strategy layer's fact rows. */
  measureFacts: MeasureFact[];
  eventCalendar: ReturnType<typeof eventCalendarRows>;
  campaignExposures: CampaignExposure[];
  sourceDailyVolume: SourceDailyVolume[];
  causal: CausalTruth;
  impact: Impact;
  samples: Record<TableName, unknown[]>;
  /** Full layer contents for the DuckDB warehouse. Not written to JSON. */
  warehouse: {
    raw: SourceTables;
    clean: SourceTables;
    records: IdentityRecord[];
    quarantine: QualityReport["quarantine"];
    failures: CheckFailure[];
    pairs: { a: number; b: number; weight: number; rules: string[] }[];
    recordToPerson: Record<string, string>;
    causal: CausalTruth;
    weeklyFacts: WeeklyFact[];
    eventCalendar: ReturnType<typeof eventCalendarRows>;
    campaignExposures: CampaignExposure[];
    sourceDailyVolume: SourceDailyVolume[];
  };
}

export function runPipeline(seed = 20261214): PipelineOutput {
  const stages: PipelineOutput["meta"]["stages"] = [];
  const timed = <T>(id: string, label: string, input: number, fn: () => T, out: (t: T) => number): T => {
    const t0 = Date.now();
    const r = fn();
    stages.push({ id, label, input, output: out(r), ms: Date.now() - t0 });
    return r;
  };
  const totalRows = (t: SourceTables) => Object.values(t).reduce((s, x) => s + x.length, 0);

  const { tables, truth } = timed("generate", "Generate source extracts", 0, () => generate({ seed }), (r) => totalRows(r.tables));
  const { report, clean, failures } = timed("quality", "Contract checks and quarantine", totalRows(tables), () => runQuality(tables, { asOf: AS_OF }), (r) => totalRows(r.clean));
  const monitor = runMonitor(tables);
  const records = timed("standardise", "Standardise identity records", totalRows(clean), () => buildIdentityRecords(clean), (r) => r.length);
  const { params, pairs } = timed("match", "Block and score candidate pairs", records.length, () => runLinkage(records), (r) => r.pairs.length);
  const truthArr = records.map((r) => truth.recordToPerson[r.key] ?? null);
  const guards = records.map((r) => ({ dob: r.dob, first: r.firstName }));
  const compact = pairs.map((p) => ({ a: p.a, b: p.b, w: p.weight }));
  const sweep = SWEEP_THRESHOLDS.map((t) => {
    const c = clusterPairs(records.length, compact, t, guards);
    return evaluateClusters(c.clusterOf, truthArr, t, c.mergesBlocked);
  });
  const sweepNoGuardrails = SWEEP_THRESHOLDS.map((t) => {
    const c = clusterPairs(records.length, compact, t, guards, false);
    return evaluateClusters(c.clusterOf, truthArr, t, 0);
  });
  const clustered = timed("cluster", "Cluster with household guardrails", pairs.length, () => clusterPairs(records.length, compact, DEFAULT_THRESHOLD, guards), (r) => r.clusterCount);
  const metrics = evaluateClusters(clustered.clusterOf, truthArr, DEFAULT_THRESHOLD, clustered.mergesBlocked);
  const profiles = timed("profile", "Survive golden records and build 360 profiles", clustered.clusterCount, () => buildProfiles(clean, records, clustered.clusterOf, truth.recordToPerson), (r) => r.length);
  const lite = profiles.map(toLite);
  const orderFacts = buildOrderFacts(clean.shop_orders, profiles, lite);
  const eventFacts = buildEventFacts(clean, profiles);
  const weeklyFacts = buildWeeklyFacts(orderFacts);
  const measureFacts = buildMeasureFacts(orderFacts, DEFAULT_STRATEGY.measures);
  const eventCalendar = eventCalendarRows();
  const sourceDailyVolume = shopOrderDailyVolume(tables.shop_orders);
  const profileOfPerson = personToProfile(profiles, truth.recordToPerson);
  const countryOfProfile = new Map(lite.map((p) => [p.id, p.country]));
  const exposureByProfile = new Map<string, CampaignExposure>();
  for (const h of truth.causal.holdout) {
    const profileId = profileOfPerson.get(h.personId);
    if (!profileId || exposureByProfile.has(profileId)) continue;
    exposureByProfile.set(profileId, { campaignId: h.campaignId, profileId, country: countryOfProfile.get(profileId) ?? null, holdout: h.holdout, treated: !h.holdout });
  }
  const campaignExposures = [...exposureByProfile.values()];

  // blocking recall: share of true matching pairs that blocking proposed at all
  const byPerson = groupBy(
    records.map((r, i) => ({ i, p: truthArr[i] })).filter((x) => x.p),
    (x) => x.p!,
  );
  let truePairs = 0;
  for (const l of byPerson.values()) truePairs += (l.length * (l.length - 1)) / 2;
  const proposedTrue = pairs.filter((p) => truthArr[p.a] && truthArr[p.a] === truthArr[p.b]).length;

  const ruleCounts = BLOCKING_RULES.map((r) => ({ id: r.id, label: r.label, pairs: pairs.filter((p) => p.rules.includes(r.id)).length }));

  const linkage: LinkageArtifact = {
    threshold: DEFAULT_THRESHOLD,
    params,
    comparisons: COMPARISONS.map((c) => ({ id: c.id, label: c.label, levels: c.levels })),
    blockingRules: ruleCounts,
    sweep,
    sweepNoGuardrails,
    metrics,
    pairs: pairs.map((p) => [p.a, p.b, Math.round(p.weight * 100), truthArr[p.a] && truthArr[p.a] === truthArr[p.b] ? 1 : 0, ...p.vector]),
    records: records.map((r) => ({
      key: r.key,
      source: r.source,
      name: [r.firstName, r.lastName].filter(Boolean).join(" "),
      email: r.email,
      phone: r.phone,
      postcode: r.postcode,
      dob: r.dob,
      first: r.firstName,
    })),
    truth: truthArr,
    blockingRecall: truePairs ? proposedTrue / truePairs : 1,
  };

  const impact = computeImpact(clean, profiles, records.length, truth.persons.length);
  const quarantineTotal = report.quarantine.length;

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      asOf: AS_OF.toISOString(),
      seed,
      tables: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])) as Record<TableName, number>,
      plantedDefects: truth.plantedDefects,
      truePersons: truth.persons.length,
      survivorshipRules: SURVIVORSHIP_RULES,
      stages,
      schema: [
        ...(Object.keys(tables) as TableName[]).map((t) => profileTable(t, tables[t] as unknown as Record<string, unknown>[])),
        profileTable("profile_summary", lite as unknown as Record<string, unknown>[]),
      ],
    },
    quality: { ...report, quarantine: report.quarantine.slice(0, 300), quarantineTotal },
    monitor,
    linkage,
    profiles,
    lite,
    orderFacts,
    eventFacts,
    weeklyFacts,
    measureFacts,
    eventCalendar,
    campaignExposures,
    sourceDailyVolume,
    causal: truth.causal,
    impact,
    samples: Object.fromEntries(
      (Object.keys(tables) as TableName[]).map((t) => {
        const contract = CONTRACTS.find((c) => c.table === t);
        return [t, (tables[t] as unknown[]).slice(0, contract ? 40 : 25)];
      }),
    ) as Record<TableName, unknown[]>,
    warehouse: {
      raw: tables,
      clean,
      records,
      quarantine: report.quarantine,
      failures,
      pairs: pairs.map((p) => ({ a: p.a, b: p.b, weight: p.weight, rules: p.rules })),
      recordToPerson: truth.recordToPerson,
      causal: truth.causal,
      weeklyFacts,
      eventCalendar,
      campaignExposures,
      sourceDailyVolume,
    },
  };
}

function computeImpact(t: SourceTables, profiles: Profile[], identityRecords: number, truePersons: number): Impact {
  const mailCostPerPiece = 1.1;
  const mailingsPerYear = 4;
  // a catalogue goes to every CRM, shop and loyalty record with a postcode
  let duplicateMailRecipients = 0;
  for (const p of profiles) {
    const mailable = p.records.filter((r) => r.source === "crm" || r.source === "shop" || r.source === "loyalty").length;
    if (mailable > 1) duplicateMailRecipients += mailable - 1;
  }
  // per-account revenue, to find customers whose value is only visible once fragments merge
  const accountRevenue = new Map<string, number>();
  for (const o of t.shop_orders) if (o.status === "fulfilled") accountRevenue.set(o.shop_customer_id, (accountRevenue.get(o.shop_customer_id) ?? 0) + o.total_eur - o.discount_eur);
  const sortedRev = profiles.map((p) => p.orders.revenue).sort((a, b) => a - b);
  const p90 = sortedRev[Math.floor(sortedRev.length * 0.9)];
  const hidden = profiles.filter((p) => {
    if (p.orders.revenue < p90 || p.orders.shopAccounts < 2) return false;
    const best = Math.max(...p.records.filter((r) => r.source === "shop").map((r) => accountRevenue.get(r.key.split(":")[1]) ?? 0));
    return best < p90;
  });
  const multi = profiles.filter((p) => p.orders.shopAccounts > 1);
  const emailableBefore = t.esp_subscribers.filter((s) => s.consent_status === "subscribed").length + t.shop_customers.filter((c) => c.accepts_marketing).length;
  return {
    identityRecords,
    goldenProfiles: profiles.length,
    truePersons,
    inflationPct: identityRecords / profiles.length - 1,
    duplicateMailRecipients,
    mailCostPerPiece,
    mailingsPerYear,
    annualMailWaste: Math.round(duplicateMailRecipients * mailCostPerPiece * mailingsPerYear),
    consentConflicts: profiles.filter((p) => p.consent.conflict).length,
    hiddenHighValue: hidden.length,
    hiddenHighValueRevenue: Math.round(hidden.reduce((s, p) => s + p.orders.revenue, 0)),
    multiSystemProfiles: profiles.filter((p) => p.sources.length > 1).length,
    fragmentedRevenue: Math.round(multi.reduce((s, p) => s + p.orders.revenue, 0)),
    emailableBefore,
    emailableAfter: profiles.filter((p) => p.consent.email).length,
  };
}
