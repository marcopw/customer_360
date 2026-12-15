"use client";

import { useState } from "react";
import type { CheckResult } from "@/lib/quality/engine";
import { Badge, Meter, Pill, StatusDot, Table } from "./ui";

export function ChecksExplorer({ results, labels }: { results: CheckResult[]; labels: Record<string, string> }) {
  const [filter, setFilter] = useState<"all" | "issues">("issues");
  const [open, setOpen] = useState<string | null>(null);
  const shown = (filter === "issues" ? results.filter((r) => r.status !== "pass") : results).sort((a, b) => a.passRate - b.passRate);
  return (
    <div>
      <div className="mb-3 flex gap-2">
        <Pill active={filter === "issues"} onClick={() => setFilter("issues")}>
          Needs attention ({results.filter((r) => r.status !== "pass").length})
        </Pill>
        <Pill active={filter === "all"} onClick={() => setFilter("all")}>
          All checks ({results.length})
        </Pill>
      </div>
      <Table
        columns={["Status", "Check", "System", "Dimension", "Pass rate", "Failed", "Threshold"]}
        rows={shown.map((r) => [
          <StatusDot key="s" status={r.status} />,
          <div key="c" className="min-w-[240px]">
            <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="text-left text-fg hover:text-brand">
              {r.description}
            </button>
            <p className="font-mono text-[11px] text-faint">
              {r.id} · {r.severity === "critical" ? "critical: quarantines the row" : "warning: flags the row"}
            </p>
            {open === r.id && r.sampleFailures.length > 0 && (
              <div className="mt-2 rounded-lg border border-line bg-ink/60 p-2">
                <p className="mb-1 text-[11px] uppercase tracking-wider text-faint">Sample failing rows</p>
                <ul className="font-mono text-[11.5px] text-muted">
                  {r.sampleFailures.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>,
          labels[r.table] ?? r.table,
          <Badge key="d">{r.dimension}</Badge>,
          <div key="p" className="w-28">
            <p className="mb-1 tabular-nums">{(r.passRate * 100).toFixed(1)}%</p>
            <Meter value={r.passRate} tone={r.status === "pass" ? "good" : r.status === "warn" ? "warn" : "bad"} />
          </div>,
          <span key="f" className="tabular-nums">
            {r.failed.toLocaleString("en-GB")} / {r.evaluated.toLocaleString("en-GB")}
          </span>,
          <span key="t" className="tabular-nums text-muted">
            {(r.threshold * 100).toFixed(1)}%
          </span>,
        ])}
      />
      <p className="mt-2 text-[12px] text-faint">Click a check to see sample failing row IDs.</p>
    </div>
  );
}
