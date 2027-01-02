/**
 * Data quality monitoring: replays November 2026 as 30 daily loads, injects four realistic
 * incidents, runs the real contract checks on each load, and detects anomalies with a
 * robust z-score (median and MAD over a trailing 7-day window).
 */
import type { SourceTables, TableName } from "../data/types";
import { CONTRACTS } from "./contracts";
import { runQuality } from "./engine";
import { AS_OF as EXTRACT_AS_OF } from "../data/random";

export interface DailyPoint {
  date: string;
  table: TableName;
  rows: number;
  score: number;
  failedChecks: string[];
  latenessHours: number;
}

export interface Anomaly {
  date: string;
  table: TableName;
  metric: "volume" | "score" | "freshness";
  value: number;
  expected: number;
  z: number;
}

export interface Incident {
  id: string;
  table: TableName;
  title: string;
  start: string;
  end: string;
  metric: Anomaly["metric"];
  severity: "high" | "medium";
  rootCause: string;
  resolution: string;
  status: "resolved" | "open";
  detectedBy: string;
}

export interface MonitorResult {
  days: string[];
  series: DailyPoint[];
  anomalies: Anomaly[];
  incidents: Incident[];
}

interface Scenario {
  day: number;
  table: TableName;
  title: string;
  rootCause: string;
  resolution: string;
  apply: (rows: Record<string, unknown>[], day: number) => Record<string, unknown>[];
  lateness?: number;
}

const SCENARIOS: Scenario[] = [
  {
    day: 9,
    table: "shop_customers",
    title: "Phone numbers lost their country prefix",
    rootCause: "Checkout form release 4.12 stripped the leading 0 and the +31, +32 and +49 prefixes from phone numbers.",
    resolution: "Form validation rolled back; 212 records re-standardised from the raw layer.",
    apply: (rows) => rows.map((r, i) => (i % 10 < 7 && r.phone ? { ...r, phone: String(r.phone).replace(/\D/g, "").slice(-9) } : r)),
  },
  {
    day: 16,
    table: "esp_subscribers",
    title: "Email platform export arrived 31 hours late",
    rootCause: "Vendor API token expired; the nightly export job failed silently.",
    resolution: "Token rotated, job alerting added; the backlog loaded on 17 November.",
    apply: () => [],
    lateness: 31,
  },
  {
    day: 23,
    table: "loyalty_members",
    title: "Loyalty file loaded twice",
    rootCause: "Store POS batch retried after a timeout without an idempotency key.",
    resolution: "Duplicate rows quarantined by the primary-key check; loader made idempotent.",
    apply: (rows) => [...rows, ...rows],
  },
  {
    day: 27,
    table: "shop_orders",
    title: "Refunds posted as negative orders",
    rootCause: "Payments team changed the refund feed sign convention without notice.",
    resolution: "Open: rows quarantined automatically; contract change requested from Payments.",
    apply: (rows) => rows.map((r, i) => (i % 7 === 0 ? { ...r, total_eur: -Math.abs(r.total_eur as number) } : r)),
  },
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function runMonitor(tables: SourceTables, month = "2026-11"): MonitorResult {
  const days = Array.from({ length: 30 }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const series: DailyPoint[] = [];

  days.forEach((date, idx) => {
    const day = idx + 1;
    const batch = {} as Record<string, Record<string, unknown>[]>;
    const lateness: Partial<Record<TableName, number>> = {};
    for (const [name, rows] of Object.entries(tables) as [TableName, Record<string, unknown>[]][]) {
      const contract = CONTRACTS.find((c) => c.table === name);
      const pk = contract?.primaryKey;
      let part = pk ? rows.filter((r) => hash(String(r[pk])) % 30 === idx) : [];
      const sc = SCENARIOS.find((s) => s.table === name && s.day === day);
      if (sc) {
        part = sc.apply(part, day);
        if (sc.lateness) lateness[name] = sc.lateness;
      }
      // the late ESP feed catches up the next day
      const late = SCENARIOS.find((s) => s.table === name && s.lateness && s.day === day - 1);
      if (late && pk) part = [...part, ...rows.filter((r) => hash(String(r[pk])) % 30 === idx - 1)];
      batch[name] = part;
    }
    // Day batches are slices of one static extract, so checks that compare to "now"
    // use the extract's as-of date rather than the replayed day.
    const { report } = runQuality(batch as unknown as SourceTables, { asOf: EXTRACT_AS_OF, latenessHours: lateness, reference: tables });
    for (const ts of report.tableScores) {
      series.push({
        date,
        table: ts.table,
        rows: ts.rows,
        score: Math.round(ts.score * 10000) / 10000,
        failedChecks: report.results.filter((r) => r.table === ts.table && r.status !== "pass").map((r) => r.id),
        latenessHours: lateness[ts.table] ?? 0,
      });
    }
  });

  const anomalies: Anomaly[] = [];
  for (const c of CONTRACTS) {
    const s = series.filter((p) => p.table === c.table);
    s.forEach((p, i) => {
      if (i < 5) return;
      const window = s.slice(Math.max(0, i - 7), i);
      for (const metric of ["volume", "score"] as const) {
        const vals = window.map((w) => (metric === "volume" ? w.rows : w.score));
        const v = metric === "volume" ? p.rows : p.score;
        const med = median(vals);
        const mad = median(vals.map((x) => Math.abs(x - med))) || (metric === "volume" ? Math.max(1, med * 0.05) : 0.005);
        const z = (0.6745 * (v - med)) / mad;
        // Robust z plus a materiality floor, so small-count noise does not page anyone.
        const material = metric === "volume" ? Math.abs(v - med) / Math.max(med, 1) > 0.4 && Math.abs(v - med) > 15 : Math.abs(v - med) > 0.025;
        if (Math.abs(z) > 4 && material) anomalies.push({ date: p.date, table: c.table, metric, value: v, expected: med, z: Math.round(z * 10) / 10 });
      }
      if (p.latenessHours > c.freshnessSlaHours)
        anomalies.push({ date: p.date, table: c.table, metric: "freshness", value: p.latenessHours, expected: c.freshnessSlaHours, z: 0 });
    });
  }

  const incidents: Incident[] = SCENARIOS.map((sc, i) => {
    const date = days[sc.day - 1];
    const related = anomalies.filter((a) => a.table === sc.table && a.date >= date && a.date <= days[Math.min(29, sc.day)]);
    const metric = related.find((a) => a.metric === "freshness")?.metric ?? related[0]?.metric ?? "score";
    const isOpen = i === SCENARIOS.length - 1;
    return {
      id: `INC-${String(i + 101)}`,
      table: sc.table,
      title: sc.title,
      start: date,
      end: isOpen ? date : days[Math.min(29, sc.day)],
      metric,
      severity: sc.table === "shop_orders" || sc.table === "esp_subscribers" ? "high" : "medium",
      rootCause: sc.rootCause,
      resolution: sc.resolution,
      status: isOpen ? "open" : "resolved",
      detectedBy: related.length ? related.map((a) => `${a.metric} anomaly (z=${a.z || "SLA"})`).join(", ") : "contract check",
    };
  });

  return { days, series, anomalies, incidents };
}
