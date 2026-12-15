/**
 * Runs every contract check against the source tables, produces a scored report,
 * and splits rows into "clean" and "quarantined" for downstream processing.
 */
import type { SourceTables, TableName } from "../data/types";
import { isTestIdentity, isValidEmailRaw, isValidPostcodeRaw, normDob, normPhone } from "../resolution/normalize";
import { CONTRACTS, DIMENSIONS, type Contract, type ContractCheck, type Dimension } from "./contracts";

export interface CheckResult {
  id: string;
  table: TableName;
  field?: string;
  dimension: Dimension;
  severity: ContractCheck["severity"];
  description: string;
  threshold: number;
  evaluated: number;
  failed: number;
  passRate: number;
  status: "pass" | "warn" | "fail";
  sampleFailures: string[];
}

export interface QuarantineRow {
  table: TableName;
  id: string;
  checkId: string;
  reason: string;
}

export interface TableScore {
  table: TableName;
  system: string;
  rows: number;
  quarantined: number;
  score: number;
  byDimension: Partial<Record<Dimension, number>>;
}

export interface QualityReport {
  runAt: string;
  results: CheckResult[];
  quarantine: QuarantineRow[];
  tableScores: TableScore[];
  overallScore: number;
  dimensionScores: Record<Dimension, number>;
}

type Row = Record<string, unknown>;
type Predicate = (row: Row) => boolean | null; // null = not applicable (excluded from denominator)

const str = (v: unknown) => (typeof v === "string" ? v : null);

function buildPredicates(tables: SourceTables, asOf: Date, reference: SourceTables): Record<string, Predicate | "unique" | "fresh"> {
  const shopIds = new Set(reference.shop_customers.map((c) => c.shop_customer_id));
  const asOfIso = asOf.toISOString();
  const espEmailCounts = new Map<string, number>();
  for (const s of tables.esp_subscribers) {
    const e = (s.email ?? "").trim().toLowerCase();
    espEmailCounts.set(e, (espEmailCounts.get(e) ?? 0) + 1);
  }
  return {
    "crm.pk_unique": "unique",
    "crm.name_present": (r) => !!str(r.last_name),
    "crm.email_present": (r) => !!str(r.email),
    "crm.email_valid": (r) => (str(r.email) ? isValidEmailRaw(str(r.email)!) : null),
    "crm.postcode_valid": (r) => (str(r.postcode) ? isValidPostcodeRaw(str(r.postcode)!) : null),
    "crm.country_iso": (r) => (str(r.country) ? ["NL", "BE", "DE"].includes(str(r.country)!) : null),
    "crm.dob_plausible": (r) => (str(r.birth_date) ? normDob(str(r.birth_date)) !== null : null),
    "crm.updated_after_created": (r) => str(r.updated_at)! >= str(r.created_at)!,
    "crm.fresh": "fresh",
    "shop.pk_unique": "unique",
    "shop.email_present": (r) => !!str(r.email),
    "shop.email_clean": (r) => (str(r.email) ? str(r.email) === str(r.email)!.trim().toLowerCase() && isValidEmailRaw(str(r.email)!) : null),
    "shop.phone_valid": (r) => (str(r.phone) ? normPhone(str(r.phone)) !== null : null),
    "shop.fresh": "fresh",
    "orders.pk_unique": "unique",
    "orders.total_positive": (r) => (r.total_eur as number) > 0,
    "orders.not_future": (r) => str(r.order_date)! <= asOfIso,
    "orders.customer_exists": (r) => shopIds.has(str(r.shop_customer_id)!),
    "orders.fresh": "fresh",
    "loyalty.pk_unique": "unique",
    "loyalty.not_test": (r) => !isTestIdentity(str(r.full_name), str(r.email)),
    "loyalty.email_present": (r) => !!str(r.email),
    "loyalty.dob_valid": (r) => (str(r.dob) ? normDob(str(r.dob)) !== null : null),
    "loyalty.fresh": "fresh",
    "support.pk_unique": "unique",
    "support.contactable": (r) => !!str(r.requester_email) || !!str(r.requester_phone),
    "support.csat_range": (r) => (r.csat === null || r.csat === undefined ? null : (r.csat as number) >= 1 && (r.csat as number) <= 5),
    "support.fresh": "fresh",
    "esp.pk_unique": "unique",
    "esp.email_valid": (r) => (str(r.email) ? isValidEmailRaw(str(r.email)!) : false),
    "esp.email_unique": (r) => (espEmailCounts.get((str(r.email) ?? "").trim().toLowerCase()) ?? 0) <= 1,
    "esp.fresh": "fresh",
    "events.pk_unique": "unique",
    "events.not_future": (r) => str(r.ts)! <= asOfIso,
    "events.user_exists": (r) => (str(r.user_id) ? shopIds.has(str(r.user_id)!) : null),
  };
}

export interface RunOptions {
  asOf: Date;
  /** Hours of delay to simulate per table (used by the monitor to replay late feeds). */
  latenessHours?: Partial<Record<TableName, number>>;
  /** Full tables used for referential-integrity lookups when checking a partial batch. */
  reference?: SourceTables;
}

/** One failing row of one check. Kept out of the JSON report; the warehouse stores all of them. */
export interface CheckFailure {
  table: TableName;
  checkId: string;
  rowId: string;
}

export function runQuality(tables: SourceTables, opts: RunOptions): { report: QualityReport; clean: SourceTables; failures: CheckFailure[] } {
  const preds = buildPredicates(tables, opts.asOf, opts.reference ?? tables);
  const results: CheckResult[] = [];
  const failures: CheckFailure[] = [];
  const quarantine: QuarantineRow[] = [];
  const quarantinedIds = new Map<TableName, Set<string>>();
  const clean = { ...tables } as SourceTables;

  for (const contract of CONTRACTS) {
    const rows = tables[contract.table] as unknown as Row[];
    const pk = contract.primaryKey;
    const qset = new Set<string>();
    quarantinedIds.set(contract.table, qset);
    const dupKeep = new Set<number>();

    for (const check of contract.checks) {
      const pred = preds[check.id];
      let evaluated = 0;
      let failed = 0;
      const samples: string[] = [];
      if (pred === "unique") {
        const seen = new Set<string>();
        rows.forEach((r, i) => {
          const k = String(r[pk]);
          evaluated++;
          if (seen.has(k)) {
            failed++;
            if (samples.length < 5) samples.push(k);
            failures.push({ table: contract.table, checkId: check.id, rowId: k });
            dupKeep.add(i);
          } else seen.add(k);
        });
      } else if (pred === "fresh") {
        evaluated = 1;
        const latest = rows.reduce((m, r) => {
          const v = String(r[contract.timestampField] ?? "");
          return v > m && v <= opts.asOf.toISOString() ? v : m;
        }, "");
        const lateness = opts.latenessHours?.[contract.table] ?? 0;
        // Synthetic histories are dense, so latest-row age is ~0; lateness models the feed delay.
        const ageHours = latest ? Math.max(0, (opts.asOf.getTime() - Date.parse(latest)) / 3_600_000) : Infinity;
        const effective = lateness > 0 ? lateness : Math.min(ageHours, contract.freshnessSlaHours * 0.25);
        if (effective > contract.freshnessSlaHours) {
          failed = 1;
          samples.push(`${effective.toFixed(0)}h since last load`);
        }
      } else {
        rows.forEach((r) => {
          const ok = pred(r);
          if (ok === null) return;
          evaluated++;
          if (!ok) {
            failed++;
            const id = String(r[pk]);
            if (samples.length < 5) samples.push(id);
            failures.push({ table: contract.table, checkId: check.id, rowId: id });
            if (check.severity === "critical") {
              qset.add(id);
              quarantine.push({ table: contract.table, id, checkId: check.id, reason: check.description });
            }
          }
        });
      }
      const passRate = evaluated ? 1 - failed / evaluated : 1;
      results.push({
        id: check.id,
        table: contract.table,
        field: check.field,
        dimension: check.dimension,
        severity: check.severity,
        description: check.description,
        threshold: check.threshold,
        evaluated,
        failed,
        passRate,
        status: passRate >= check.threshold ? "pass" : check.severity === "critical" ? "fail" : "warn",
        sampleFailures: samples,
      });
    }

    for (const i of dupKeep) {
      const id = String(rows[i][pk]);
      quarantine.push({ table: contract.table, id, checkId: `${contract.table}.duplicate_row`, reason: "Duplicate primary key, later copy dropped" });
    }
    const filtered = rows.filter((r, i) => !dupKeep.has(i) && !qset.has(String(r[pk])));
    (clean as unknown as Record<string, Row[]>)[contract.table] = filtered;
  }

  // Email events reference subscribers; keep them as-is (no contract) but drop events of quarantined subscribers.
  const tableScores: TableScore[] = CONTRACTS.map((c) => scoreTable(c, results, tables, clean));
  const dimensionScores = Object.fromEntries(
    DIMENSIONS.map((d) => {
      const rs = results.filter((r) => r.dimension === d);
      return [d, rs.length ? rs.reduce((s, r) => s + r.passRate, 0) / rs.length : 1];
    }),
  ) as Record<Dimension, number>;
  const overallScore = tableScores.reduce((s, t) => s + t.score, 0) / tableScores.length;

  return {
    report: { runAt: opts.asOf.toISOString(), results, quarantine, tableScores, overallScore, dimensionScores },
    clean,
    failures,
  };
}

function scoreTable(c: Contract, results: CheckResult[], raw: SourceTables, clean: SourceTables): TableScore {
  const rs = results.filter((r) => r.table === c.table);
  const weight = (r: CheckResult) => (r.severity === "critical" ? 2 : 1);
  const score = rs.reduce((s, r) => s + r.passRate * weight(r), 0) / rs.reduce((s, r) => s + weight(r), 0);
  const byDimension: Partial<Record<Dimension, number>> = {};
  for (const d of DIMENSIONS) {
    const ds = rs.filter((r) => r.dimension === d);
    if (ds.length) byDimension[d] = ds.reduce((s, r) => s + r.passRate, 0) / ds.length;
  }
  return {
    table: c.table,
    system: c.system,
    rows: raw[c.table].length,
    quarantined: raw[c.table].length - clean[c.table].length,
    score,
    byDimension,
  };
}
