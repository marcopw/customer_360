"use client";

import type { ChartSpec } from "@/lib/agent/types";
import { pct } from "@/lib/money";
import { fmtFor, markColor } from "./shared";

/** One slim 100% bar: the selection against everyone else. A share needs nothing more. */
export default function PartOfWhole({ spec }: { spec: ChartSpec }) {
  const fmt = fmtFor(spec);
  const total = spec.rows.reduce((s, r) => s + r.value, 0) || 1;
  return (
    <div className="w-full">
      <div className="flex h-5 w-full gap-[2px] overflow-hidden rounded">
        {spec.rows.map((r) => {
          const c = markColor(spec, r);
          return <div key={r.key} title={`${r.label}: ${fmt(r.value)} (${pct(r.value / total)})`} style={{ width: `${(r.value / total) * 100}%`, background: c.fill, opacity: c.opacity }} />;
        })}
      </div>
      <div className="mt-1.5 flex justify-between gap-4 text-[12px]">
        {spec.rows.map((r, i) => (
          <p key={r.key} className={i === 0 ? "text-fg" : "text-right text-muted"}>
            <span className={i === 0 ? "font-bold" : ""}>{r.label}</span> <span className="tabular-nums">{pct(r.value / total)}</span> · <span className="tabular-nums">{fmt(r.value)}</span>
          </p>
        ))}
      </div>
    </div>
  );
}
