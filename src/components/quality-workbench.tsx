"use client";

import Link from "next/link";
import clsx from "clsx";
import { ArrowRight, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { pct } from "@/lib/money";
import type { CheckResult, QualityReport, TableScore } from "@/lib/quality/engine";
import type { Contract, Dimension } from "@/lib/quality/contracts";
import type { Incident } from "@/lib/quality/monitor";
import { DecisionLog, useDecisions, type Decision } from "./decisions";
import { useApp } from "./providers";
import { Badge, Card, Meter, num, Pill, Stat, StatusDot, Table } from "./ui";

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

export interface EffectiveCheck extends CheckResult {
  accepted: number;
  changed: boolean;
}

/** Applies the steward's decisions, oldest first, to the pipeline's check results. */
export function applyQualityDecisions(results: CheckResult[], decisions: Decision[]): EffectiveCheck[] {
  const ordered = [...decisions].filter((d) => d.area === "quality").reverse();
  return results.map((base) => {
    const r: EffectiveCheck = { ...base, accepted: 0, changed: false };
    for (const d of ordered) {
      if (d.target !== base.id) continue;
      if (d.action === "threshold") r.threshold = Number(d.payload.threshold);
      if (d.action === "severity") r.severity = d.payload.severity as CheckResult["severity"];
      if (d.action === "exception") r.accepted = Math.min(base.failed, Number(d.payload.rows));
      if (d.action !== "fix_request") r.changed = true;
    }
    r.failed = base.failed - r.accepted;
    r.passRate = r.evaluated ? 1 - r.failed / r.evaluated : 1;
    r.status = r.passRate >= r.threshold ? "pass" : r.severity === "critical" ? "fail" : "warn";
    return r;
  });
}

function scoreTables(base: TableScore[], results: EffectiveCheck[]): TableScore[] {
  return base.map((t) => {
    const rs = results.filter((r) => r.table === t.table);
    const w = (r: CheckResult) => (r.severity === "critical" ? 2 : 1);
    const score = rs.reduce((s, r) => s + r.passRate * w(r), 0) / rs.reduce((s, r) => s + w(r), 0);
    const byDimension: TableScore["byDimension"] = {};
    for (const d of DIMS) {
      const ds = rs.filter((r) => r.dimension === d.id);
      if (ds.length) byDimension[d.id] = ds.reduce((s, r) => s + r.passRate, 0) / ds.length;
    }
    return { ...t, score, byDimension };
  });
}

export function QualityWorkbench({ report, contracts, incidents }: { report: QualityReport; contracts: Contract[]; incidents: Incident[] }) {
  const { active } = useDecisions();
  const labels = useMemo(() => Object.fromEntries(contracts.map((c) => [c.table, c.system])), [contracts]);
  const results = useMemo(() => applyQualityDecisions(report.results, active), [report.results, active]);
  const tables = useMemo(() => scoreTables(report.tableScores, results), [report.tableScores, results]);
  const overall = tables.reduce((s, t) => s + t.score, 0) / tables.length;
  const fails = results.filter((r) => r.status === "fail").length;
  const warns = results.filter((r) => r.status === "warn").length;
  const baseFails = report.results.filter((r) => r.status === "fail").length;
  const open = incidents.filter((i) => i.status === "open").length;
  const quarantineByCheck = useMemo(
    () => Object.entries(report.quarantine.reduce<Record<string, number>>((m, r) => ((m[r.checkId] = (m[r.checkId] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]),
    [report.quarantine],
  );

  const [cell, setCell] = useState<{ table: string; dimension?: Dimension } | null>(null);
  const [filter, setFilter] = useState<"issues" | "all">("issues");
  const [reviewId, setReviewId] = useState<string | null>(null);
  const review = results.find((r) => r.id === reviewId) ?? null;

  const shown = results
    .filter((r) => (cell ? r.table === cell.table && (!cell.dimension || r.dimension === cell.dimension) : filter === "issues" ? r.status !== "pass" || r.changed : true))
    .sort((a, b) => a.passRate - b.passRate);

  const pick = (table: string, dimension?: Dimension) => {
    setCell({ table, dimension });
    document.getElementById("checks")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Overall quality score" value={pct(overall, 1)} sub={overall !== report.overallScore ? `${pct(report.overallScore, 1)} before your decisions` : "Mean pass rate across every check"} tone="brand" />
        <Stat label="Checks failing" value={fails} sub={`plus ${warns} warnings under their threshold${fails !== baseFails ? `, ${baseFails} before your decisions` : ""}`} tone={fails ? "bad" : "good"} />
        <Stat label="Rows quarantined" value={num(report.quarantine.length)} sub="Held back with a reason, never silently dropped" />
        <Stat label="Open incidents" value={open} sub={`${incidents.length - open} resolved this month`} tone={open ? "warn" : "good"} />
      </div>

      <Card title="Score by system and dimension" subtitle="Deeper teal is better; pink-red cells are below 90%. Click a cell or a system to review the checks behind it. Blank cells have no check of that kind, which is itself a contract gap worth discussing.">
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
              {tables.map((t) => (
                <tr key={t.table}>
                  <td className="px-2 py-2 text-fg">
                    <button type="button" onClick={() => pick(t.table)} className="text-left font-medium hover:text-brand">
                      {labels[t.table] ?? t.table}
                    </button>
                    <span className="block font-mono text-[11px] text-faint">{num(t.rows)} rows</span>
                  </td>
                  {DIMS.map((d) => {
                    const v = t.byDimension[d.id];
                    const sel = cell?.table === t.table && cell.dimension === d.id;
                    return (
                      <td key={d.id} className="rounded-md p-0 tabular-nums" style={cellStyle(v)}>
                        {v === undefined ? (
                          <span className="block px-2 py-2">–</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => pick(t.table, d.id)}
                            aria-label={`Review ${labels[t.table]} ${d.label} checks, ${pct(v, 1)}`}
                            className={clsx("block w-full rounded-md px-2 py-2 text-left hover:outline hover:outline-2 hover:outline-fg", sel && "outline outline-[3px] outline-fg")}
                          >
                            {pct(v, 1)}
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td className="rounded-md px-2 py-2 font-medium tabular-nums" style={cellStyle(t.score)}>
                    {pct(t.score, 1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div id="checks" className="scroll-mt-24">
        <Card title="Contract checks" subtitle="Thresholds are agreed with each system owner. Open a check to see the failing rows, what they affect, and decide what happens next.">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {cell ? (
              <span className="inline-flex items-center gap-2 rounded-full border-2 border-fg bg-yellow px-3 py-1 text-[13px] font-bold text-fg">
                {labels[cell.table]}
                {cell.dimension ? ` · ${DIMS.find((d) => d.id === cell.dimension)?.label}` : ""}
                <button type="button" onClick={() => setCell(null)} aria-label="Clear filter">
                  <X size={13} />
                </button>
              </span>
            ) : (
              <>
                <Pill active={filter === "issues"} onClick={() => setFilter("issues")}>
                  Needs attention ({results.filter((r) => r.status !== "pass" || r.changed).length})
                </Pill>
                <Pill active={filter === "all"} onClick={() => setFilter("all")}>
                  All checks ({results.length})
                </Pill>
              </>
            )}
          </div>
          <Table
            columns={["Status", "Check", "System", "Dimension", "Pass rate", "Failed", "Threshold", ""]}
            rows={shown.map((r) => [
              <div key="s" className="flex flex-col items-start gap-1">
                <StatusDot status={r.status} />
                {r.changed && <Badge tone="violet">Reviewed</Badge>}
              </div>,
              <div key="c" className="min-w-[240px]">
                <button type="button" onClick={() => setReviewId(r.id)} className="text-left font-medium text-fg hover:text-brand">
                  {r.description}
                </button>
                <p className="font-mono text-[11px] text-faint">
                  {r.id} · {r.severity === "critical" ? "critical: quarantines the row" : "warning: flags the row"}
                </p>
              </div>,
              labels[r.table] ?? r.table,
              <Badge key="d">{r.dimension}</Badge>,
              <div key="p" className="w-28">
                <p className="mb-1 tabular-nums">{pct(r.passRate, 1)}</p>
                <Meter value={r.passRate} tone={r.status === "pass" ? "good" : r.status === "warn" ? "warn" : "bad"} />
              </div>,
              <span key="f" className="tabular-nums">
                {num(r.failed)} / {num(r.evaluated)}
                {r.accepted > 0 && <span className="block text-[11px] text-muted">{num(r.accepted)} accepted</span>}
              </span>,
              <span key="t" className="tabular-nums text-muted">
                {pct(r.threshold, 1)}
              </span>,
              r.failed + r.accepted > 0 ? (
                <button key="r" type="button" onClick={() => setReviewId(r.id)} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border-2 border-fg px-2.5 py-0.5 text-[12px] font-bold text-fg hover:bg-yellow">
                  Review <ArrowRight size={12} aria-hidden />
                </button>
              ) : (
                <span key="r" />
              ),
            ])}
          />
        </Card>
      </div>

      <div id="incidents" className="grid scroll-mt-24 gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3" title="Incidents" subtitle="Each one was detected automatically, linked to its alerts and closed with a root cause. Open the checks on the affected system to review the rows.">
          <ul className="flex flex-col gap-3">
            {incidents.map((i) => (
              <li key={i.id} className="rounded-xl border border-line bg-panel-2/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[12px] text-faint">{i.id}</span>
                  <Badge tone={i.status === "open" ? "warn" : "good"}>{i.status === "open" ? "! Open" : "✓ Resolved"}</Badge>
                  <Badge tone={i.severity === "high" ? "bad" : "neutral"}>{i.severity} severity</Badge>
                  <span className="text-[12px] text-muted">
                    {labels[i.table]} · {i.start === i.end ? i.start : `${i.start} to ${i.end}`}
                  </span>
                  <button type="button" onClick={() => pick(i.table)} className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-bold text-fg underline decoration-pink decoration-2 underline-offset-2">
                    Review {labels[i.table]} checks <ArrowRight size={12} aria-hidden />
                  </button>
                </div>
                <p className="mt-2 text-[14.5px] font-medium text-fg">{i.title}</p>
                {i.status === "open" && i.table === "shop_orders" && (
                  <p className="mt-1 text-[13px] text-fg">
                    The revenue goal is built on this feed, so its figures are provisional. <Link href="/strategy" className="font-bold underline decoration-pink decoration-2 underline-offset-2">Open the scorecard</Link>
                  </p>
                )}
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
        <div className="flex flex-col gap-6 xl:col-span-2">
          <Card title="Quarantine" subtitle={`${num(report.quarantine.length)} rows held back, by the check that stopped them. Open one to see the rows.`}>
            <ul className="flex flex-col gap-1.5">
              {quarantineByCheck.map(([k, v]) => {
                const r = results.find((x) => x.id === k);
                return (
                  <li key={k}>
                    <button
                      type="button"
                      disabled={!r}
                      onClick={() => r && setReviewId(k)}
                      className="flex w-full items-center gap-2 rounded-xl border-[1.5px] border-fg/25 bg-panel px-3 py-1.5 text-left text-[13px] hover:border-fg disabled:hover:border-fg/25"
                    >
                      <span className="flex-1">
                        <span className="text-fg">{r?.description ?? "Duplicate primary key, later copy dropped"}</span>
                        <span className="block font-mono text-[11px] text-faint">{k}</span>
                      </span>
                      <span className="font-mono tabular-nums text-fg">{num(v)}</span>
                      {r && <ArrowRight size={13} className="text-faint" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card title="Decisions" subtitle="The audit trail of every review on this page.">
            <DecisionLog area="quality" />
          </Card>
        </div>
      </div>

      {review && <ReviewDrawer check={review} contract={contracts.find((c) => c.table === review.table)!} base={report.results.find((r) => r.id === review.id)!} onClose={() => setReviewId(null)} />}
    </div>
  );
}

interface FailureDetail {
  masked: boolean;
  table: string;
  primaryKey: string;
  total: number;
  columns: string[];
  rows: Record<string, unknown>[];
  impact: { rows: number; records: number; inProfiles: number; people: number; peopleWithProfile: number } | null;
}

type Action = "threshold" | "severity" | "exception" | "fix_request";

function ReviewDrawer({ check, base, contract, onClose }: { check: EffectiveCheck; base: CheckResult; contract: Contract; onClose: () => void }) {
  const { post, role } = useApp();
  const { add, decisions } = useDecisions();
  const [detail, setDetail] = useState<FailureDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action>("fix_request");
  const [threshold, setThreshold] = useState(Math.round(check.threshold * 1000) / 10);
  const [reason, setReason] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const history = decisions.filter((d) => d.target === check.id);

  useEffect(() => {
    setDetail(null);
    setError(null);
    setDone(null);
    post<FailureDetail>("/api/quality", { checkId: check.id })
      .then(setDetail)
      .catch((e: Error) => setError(e.message));
  }, [check.id, post]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canDecide = role === "steward";
  const fixText = `To: ${contract.owner} (steward: ${contract.steward})
Subject: ${contract.system} contract check ${check.id} below threshold

${check.description}: ${num(base.failed)} of ${num(base.evaluated)} rows fail (${pct(base.passRate, 1)} pass, threshold ${pct(check.threshold, 1)}).
${detail?.rows.length ? `Example ${contract.primaryKey}s: ${detail.rows.slice(0, 5).map((r) => r[contract.primaryKey]).join(", ")}` : ""}
Please correct these at the source; the next load re-runs the check.`;

  const submit = () => {
    const pctTxt = (x: number) => pct(x, 1);
    let d: Parameters<typeof add>[0];
    const common = { role, area: "quality" as const, target: check.id, targetLabel: check.id, reason: reason.trim() };
    if (action === "threshold") {
      const t = Math.max(0, Math.min(100, threshold)) / 100;
      d = { ...common, action, before: `threshold ${pctTxt(check.threshold)}, ${check.status}`, after: `threshold ${pctTxt(t)}`, payload: { threshold: t } };
    } else if (action === "severity") {
      const s = check.severity === "critical" ? "warning" : "critical";
      d = { ...common, action, before: check.severity, after: s, payload: { severity: s } };
    } else if (action === "exception") {
      d = { ...common, action, before: `${num(check.failed)} failing rows`, after: `${num(base.failed)} rows accepted as known exceptions`, payload: { rows: base.failed } };
    } else {
      d = { ...common, action, before: `${check.status}, no request`, after: `fix request to ${contract.owner}`, payload: { to: contract.owner, text: fixText } };
    }
    add(d);
    setReason("");
    setDone(action === "fix_request" ? "Fix request drafted and logged. Copy it below; nothing is sent from this demo." : "Decision logged. Status, scores and the heatmap are recalculated.");
  };

  const imp = detail?.impact;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-labelledby="review-title">
      <button type="button" aria-label="Close review" className="absolute inset-0 bg-fg/30" onClick={onClose} />
      <div className="relative h-full w-full max-w-[640px] overflow-y-auto border-l-[3px] border-fg bg-paper p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <p className="text-[12px] font-bold uppercase tracking-wider text-muted">
              Review · {contract.system} · {check.dimension}
            </p>
            <h2 id="review-title" className="mt-1 font-display text-2xl leading-tight text-fg">
              {check.description}
            </h2>
            <p className="mt-1 font-mono text-[12px] text-faint">{check.id}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full border-2 border-fg p-1.5 text-fg hover:bg-yellow" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-[12.5px]">
          <div className="rounded-xl border-2 border-fg bg-panel p-2.5">
            <p className="text-faint">Status</p>
            <div className="mt-1">
              <StatusDot status={check.status} />
            </div>
          </div>
          <div className="rounded-xl border-2 border-fg bg-panel p-2.5">
            <p className="text-faint">Pass rate</p>
            <p className="mt-0.5 font-display text-xl tabular-nums text-fg">{pct(check.passRate, 1)}</p>
            <p className="text-muted">threshold {pct(check.threshold, 1)}</p>
          </div>
          <div className="rounded-xl border-2 border-fg bg-panel p-2.5">
            <p className="text-faint">Failing rows</p>
            <p className="mt-0.5 font-display text-xl tabular-nums text-fg">{num(check.failed)}</p>
            <p className="text-muted">of {num(check.evaluated)} checked</p>
          </div>
        </div>
        <p className="mt-3 text-[13px] text-muted">
          Owner <span className="text-fg">{contract.owner}</span>, steward <span className="text-fg">{contract.steward}</span>. {check.severity === "critical" ? "Critical: failing rows are quarantined before matching." : "Warning: failing rows are flagged but still used."}
        </p>

        <h3 className="mt-6 text-[15px] font-bold text-fg">What failed</h3>
        {error && <p className="mt-2 text-[13px] text-s8">{error}</p>}
        {!detail && !error && <div className="mt-2 h-40 animate-pulse rounded-xl bg-panel-2/60" />}
        {detail && (
          <>
            <p className="mt-1 text-[12.5px] text-muted">
              {detail.total > detail.rows.length ? `First ${detail.rows.length} of ${num(detail.total)} rows` : `All ${num(detail.total)} rows`}, straight from <code>raw.{detail.table}</code>
              {detail.masked ? ". Personal data is masked for your role." : "."}
            </p>
            <Table
              dense
              className="mt-2 max-h-[300px]"
              columns={detail.columns.map((c) => (
                <span key={c} className={clsx(c === check.field && "text-yellow")}>
                  {c}
                </span>
              ))}
              rows={detail.rows.map((row) =>
                detail.columns.map((c) => (
                  <span key={c} className={clsx("whitespace-nowrap font-mono text-[11.5px]", c === check.field && "rounded bg-[#ff9aa6] px-1")}>
                    {row[c] === null || row[c] === undefined || row[c] === "" ? <span className="text-faint">null</span> : String(row[c])}
                  </span>
                )),
              )}
            />
          </>
        )}

        {imp && (
          <>
            <h3 className="mt-6 text-[15px] font-bold text-fg">What it affects</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-[13px] text-muted">
              <li>
                These rows belong to <span className="text-fg">{num(imp.records)}</span> customer records; <span className="text-fg">{num(imp.inProfiles)}</span> of them made it into a golden profile.
              </li>
              {imp.people === 0 ? (
                <li>None of them belongs to a real person in the answer key: these are test or placeholder identities, correctly kept out.</li>
              ) : (
                <li>
                  They belong to <span className="text-fg">{num(imp.people)}</span> real people (from the answer key); <span className="text-fg">{num(imp.peopleWithProfile)}</span> still have a profile
                  {imp.people > imp.peopleWithProfile ? `, so ${num(imp.people - imp.peopleWithProfile)} are missing from the customer 360 entirely` : ""}.
                </li>
              )}
              {check.severity === "critical" && <li>Because the check is critical, these rows are in the quarantine and their data (orders, consent, contact details) is not used.</li>}
            </ul>
          </>
        )}

        <h3 className="mt-6 text-[15px] font-bold text-fg">Decide</h3>
        {!canDecide ? (
          <p className="mt-1 rounded-xl border-2 border-dashed border-fg/30 px-3 py-2 text-[13px] text-muted">Only data stewards can change a contract check. Switch your role to Data steward in the top bar.</p>
        ) : (
          <div className="mt-2 flex flex-col gap-3 text-[13px]">
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["fix_request", "Ask the owner to fix it", "Draft a fix request to the system owner."],
                  ["exception", "Accept as known exception", "These rows are correct for a reason; stop counting them."],
                  ["threshold", "Change the threshold", "The agreed pass rate was wrong for this source."],
                  ["severity", check.severity === "critical" ? "Downgrade to warning" : "Upgrade to critical", check.severity === "critical" ? "Flag the rows instead of quarantining them." : "Quarantine failing rows from the next load."],
                ] as const
              ).map(([id, label, help]) => (
                <label key={id} className={clsx("cursor-pointer rounded-xl border-2 px-3 py-2", action === id ? "border-fg bg-yellow/60" : "border-fg/25 bg-panel hover:border-fg")}>
                  <input type="radio" name="action" value={id} checked={action === id} onChange={() => setAction(id)} className="sr-only" />
                  <span className="font-bold text-fg">{label}</span>
                  <span className="block text-[12px] text-muted">{help}</span>
                </label>
              ))}
            </div>
            {action === "threshold" && (
              <label className="flex items-center gap-2">
                New threshold
                <input type="number" min={0} max={100} step={0.5} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="w-24 rounded-lg border-2 border-fg/30 bg-panel px-2 py-1 text-fg" />%
                <span className="text-muted">({check.passRate >= threshold / 100 ? "would pass" : "would still fail"})</span>
              </label>
            )}
            {action === "fix_request" && <pre className="whitespace-pre-wrap rounded-xl border-[1.5px] border-fg/25 bg-panel p-3 font-mono text-[11.5px] text-fg">{fixText}</pre>}
            {action === "severity" && <p className="text-muted">Status changes now; the quarantine itself changes on the next pipeline run.</p>}
            <label className="flex flex-col gap-1">
              Reason, for the audit trail
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Why is this the right call?" className="rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 text-fg outline-none focus:border-fg" />
            </label>
            <button type="button" onClick={submit} disabled={reason.trim().length < 3} className="self-start rounded-xl bg-fg px-4 py-2 font-semibold text-paper hover:bg-pink hover:text-fg disabled:opacity-40">
              Record decision
            </button>
            {done && (
              <p role="status" className="rounded-xl border-2 border-fg bg-[#9fe3c0] px-3 py-2 font-medium text-fg">
                {done}
              </p>
            )}
          </div>
        )}

        {history.length > 0 && (
          <>
            <h3 className="mt-6 text-[15px] font-bold text-fg">History of this check</h3>
            <ul className="mt-1 space-y-1 text-[12.5px] text-muted">
              {history.map((d) => (
                <li key={d.id} className={d.undone ? "line-through opacity-60" : ""}>
                  {new Date(d.at).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })} · {d.role}: {d.before}, now <span className="text-fg">{d.after}</span>
                  {d.reason && <span className="italic"> “{d.reason}”</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
