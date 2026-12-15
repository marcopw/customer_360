import type { Metadata } from "next";
import Link from "next/link";
import { ChecksExplorer } from "@/components/checks-explorer";
import { Badge, Card, num, PageHeader, Stat, Table } from "@/components/ui";
import { QualityMonitor } from "@/components/viz/quality-monitor";
import { CONTRACTS, type Dimension } from "@/lib/quality/contracts";
import { getMonitor, getQuality } from "@/lib/server/artifacts";

export const metadata: Metadata = { title: "Data quality" };

const DIMS: { id: Dimension; label: string; help: string }[] = [
  { id: "completeness", label: "Completeness", help: "Required values are present" },
  { id: "validity", label: "Validity", help: "Values have the right format and range" },
  { id: "uniqueness", label: "Uniqueness", help: "No duplicate keys or loads" },
  { id: "consistency", label: "Consistency", help: "Fields agree with each other" },
  { id: "timeliness", label: "Timeliness", help: "Data arrives within its SLA" },
  { id: "integrity", label: "Integrity", help: "References point at real rows" },
];

/** Sequential single-hue ramp (teal) for 90–100%; below 90% the cell reads as critical. */
function cellStyle(v: number | undefined) {
  if (v === undefined) return { background: "transparent", color: "#6f6b93" };
  if (v < 0.9) return { background: "#ff9aa6", color: "#1d1b4b" };
  const t = Math.min(1, Math.max(0, (v - 0.9) / 0.1));
  return { background: `rgba(0,147,166,${0.1 + t * 0.6})`, color: t > 0.7 ? "#fffaf0" : "#1d1b4b" };
}

export default function QualityPage() {
  const q = getQuality();
  const monitor = getMonitor();
  const labels = Object.fromEntries(CONTRACTS.map((c) => [c.table, c.system]));
  const fails = q.results.filter((r) => r.status === "fail").length;
  const warns = q.results.filter((r) => r.status === "warn").length;
  const open = monitor.incidents.filter((i) => i.status === "open").length;
  const quarantineByCheck = Object.entries(
    q.quarantine.reduce<Record<string, number>>((m, r) => ((m[r.checkId] = (m[r.checkId] ?? 0) + 1), m), {}),
  ).sort((a, b) => b[1] - a[1]);

  return (
    <div>
      <PageHeader
        eyebrow="Data foundation"
        title="Quality you can measure, monitor and own"
        lead="Every source has a data contract: an owner, a freshness SLA, typed fields with PII classes, and checks across six dimensions. Critical failures are quarantined with a reason before they can pollute identity or profiles. A month of daily loads is replayed with four realistic incidents to show detection, triage and resolution."
      >
        <Badge tone="brand">{q.results.length} checks</Badge>
        <Badge>{CONTRACTS.length} contracts</Badge>
      </PageHeader>

      <p className="mb-6 max-w-3xl rounded-2xl border-2 border-dashed border-fg/40 px-4 py-3 text-[13.5px] text-fg">
        These checks cover the source tables before matching. Looking for how records are matched into one customer, the threshold and the guardrails? They are on{" "}
        <Link href="/resolution" className="font-bold underline decoration-pink decoration-2 underline-offset-2">
          Entity resolution
        </Link>
        . Column types and the contract behind each table are on{" "}
        <Link href="/models" className="font-bold underline decoration-pink decoration-2 underline-offset-2">
          Data models
        </Link>
        .
      </p>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Overall quality score" value={`${(q.overallScore * 100).toFixed(1)}%`} sub="Mean pass rate across every check" tone="brand" />
        <Stat label="Checks failing" value={fails} sub={`plus ${warns} warnings under their threshold`} tone={fails ? "bad" : "good"} />
        <Stat label="Rows quarantined" value={num(q.quarantineTotal)} sub="Held back with a reason, never silently dropped" />
        <Stat label="Open incidents" value={open} sub={`${monitor.incidents.length - open} resolved this month`} tone={open ? "warn" : "good"} />
      </div>

      <Card className="mt-6" title="Score by system and dimension" subtitle="Deeper teal is better. Pink-red cells are below 90%. Blank cells have no check of that kind, which is itself a contract gap worth discussing.">
        <div className="scrollbar-thin overflow-x-auto">
          <table className="w-full min-w-[720px] border-separate border-spacing-[3px] text-[13px]">
            <thead>
              <tr>
                <th className="px-2 py-1 text-left text-[11.5px] font-medium uppercase tracking-wider text-faint">System</th>
                {DIMS.map((d) => (
                  <th key={d.id} className="px-2 py-1 text-left text-[11.5px] font-medium uppercase tracking-wider text-faint" title={d.help}>
                    {d.label}
                  </th>
                ))}
                <th className="px-2 py-1 text-left text-[11.5px] font-medium uppercase tracking-wider text-faint">Overall</th>
              </tr>
            </thead>
            <tbody>
              {q.tableScores.map((t) => (
                <tr key={t.table}>
                  <td className="px-2 py-2 text-fg">
                    {labels[t.table] ?? t.table}
                    <span className="block font-mono text-[11px] text-faint">{num(t.rows)} rows</span>
                  </td>
                  {DIMS.map((d) => {
                    const v = t.byDimension[d.id];
                    return (
                      <td key={d.id} className="rounded-md px-2 py-2 tabular-nums" style={cellStyle(v)} title={v === undefined ? "No check" : `${labels[t.table]} · ${d.label}: ${(v * 100).toFixed(1)}%`}>
                        {v === undefined ? "–" : `${(v * 100).toFixed(1)}%`}
                      </td>
                    );
                  })}
                  <td className="rounded-md px-2 py-2 font-medium tabular-nums" style={cellStyle(t.score)}>
                    {(t.score * 100).toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-6" title="Contract checks" subtitle="Thresholds are agreed with each system owner. A check below threshold fails the contract and notifies the owner, not the data team.">
        <ChecksExplorer results={q.results} labels={labels} />
      </Card>

      <Card className="mt-6" title="Monitoring: November 2026, replayed day by day" subtitle="Each daily load runs the same contract checks. A robust z-score (median and MAD over the trailing week) with a materiality floor raises alerts, so a quiet small table does not page anyone at 3am.">
        <QualityMonitor monitor={monitor} />
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3" title="Incidents" subtitle="Each one was detected automatically, linked to its alerts and closed with a root cause.">
          <ul className="flex flex-col gap-3">
            {monitor.incidents.map((i) => (
              <li key={i.id} className="rounded-xl border border-line bg-panel-2/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[12px] text-faint">{i.id}</span>
                  <Badge tone={i.status === "open" ? "warn" : "good"}>{i.status === "open" ? "! Open" : "✓ Resolved"}</Badge>
                  <Badge tone={i.severity === "high" ? "bad" : "neutral"}>{i.severity} severity</Badge>
                  <span className="text-[12px] text-muted">
                    {labels[i.table]} · {i.start === i.end ? i.start : `${i.start} to ${i.end}`}
                  </span>
                </div>
                <p className="mt-2 text-[14.5px] font-medium text-fg">{i.title}</p>
                <dl className="mt-2 grid gap-1 text-[13px] sm:grid-cols-[120px_1fr]">
                  <dt className="text-faint">Detected by</dt>
                  <dd className="text-muted">{i.detectedBy}</dd>
                  <dt className="text-faint">Root cause</dt>
                  <dd className="text-muted">{i.rootCause}</dd>
                  <dt className="text-faint">Resolution</dt>
                  <dd className="text-muted">{i.resolution}</dd>
                </dl>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="xl:col-span-2" title="Quarantine" subtitle={`${num(q.quarantineTotal)} rows held back. Showing reasons for the first ${q.quarantine.length}.`}>
          <Table dense columns={["Failed check", "Rows"]} rows={quarantineByCheck.map(([k, v]) => [<span key={k} className="font-mono text-[12px]">{k}</span>, <span key="v" className="tabular-nums">{v}</span>])} />
          <Table
            dense
            className="mt-4 max-h-[320px]"
            columns={["System", "Row", "Reason"]}
            rows={q.quarantine.slice(0, 60).map((r) => [labels[r.table] ?? r.table, <span key="id" className="font-mono text-[12px]">{r.id}</span>, `Failed: ${r.reason}`])}
          />
        </Card>
      </div>
    </div>
  );
}
