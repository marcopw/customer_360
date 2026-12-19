"use client";

import type { ChartSpec } from "@/lib/agent/types";
import { INK } from "../charts";
import { customers, fmtFor, markColor } from "./shared";

/**
 * Deviation dots: one row per group, a dot at its value, a stem from the overall value, and a
 * reference line at the overall value. The question is "who sits above or below, and by how
 * much", so the reference is the point of the chart.
 */
export default function DeviationDots({ spec }: { spec: ChartSpec }) {
  const fmt = fmtFor(spec);
  const ref = spec.reference!;
  const W = 640, rowH = 26, top = 30, label = 150, right = 84;
  const H = top + spec.rows.length * rowH + 14;
  const values = [...spec.rows.map((r) => r.value), ref.value];
  const min = Math.min(...values), max = Math.max(...values);
  const pad = (max - min) * 0.06 || Math.abs(max) * 0.05 || 1;
  const lo = min - pad, hi = max + pad;
  const x = (v: number) => label + ((v - lo) / (hi - lo)) * (W - label - right);
  const rx = x(ref.value);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="presentation" fontFamily="inherit">
      <line x1={rx} x2={rx} y1={top - 8} y2={H - 8} stroke={INK.fg} strokeWidth={1.5} strokeDasharray="4 3" />
      <text x={rx} y={top - 14} textAnchor="middle" fontSize={11.5} fontWeight={700} fill={INK.fg}>
        {ref.label} {fmt(ref.value)}
      </text>
      {spec.rows.map((r, i) => {
        const y = top + i * rowH + rowH / 2;
        const c = markColor(spec, r);
        const strong = spec.highlight?.includes(r.key);
        const diff = r.value - ref.value;
        return (
          <g key={r.key} className="[&:hover>rect]:opacity-100">
            <title>{`${r.label}: ${fmt(r.value)} (${diff >= 0 ? "+" : "−"}${fmt(Math.abs(diff))} vs overall)${r.n !== undefined ? `, ${customers(r.n)}` : ""}`}</title>
            <rect x={0} y={y - rowH / 2} width={W} height={rowH} fill="rgba(255,210,63,0.28)" opacity={0} />
            <line x1={label} x2={W - right} y1={y} y2={y} stroke={INK.grid} strokeWidth={1} />
            <text x={label - 10} y={y + 4} textAnchor="end" fontSize={12} fontWeight={strong ? 700 : 500} fill={r.muted ? INK.faint : INK.fg}>
              {r.label}
            </text>
            <line x1={rx} x2={x(r.value)} y1={y} y2={y} stroke={c.fill} strokeOpacity={c.opacity} strokeWidth={2} />
            <circle cx={x(r.value)} cy={y} r={strong ? 6 : 5} fill={c.fill} fillOpacity={c.opacity} stroke="#fffaf0" strokeWidth={2} />
            <text x={W - right + 8} y={y + 4} fontSize={11.5} fontWeight={strong ? 700 : 500} fill={INK.muted} className="tabular-nums">
              {diff >= 0 ? "+" : "−"}
              {fmt(Math.abs(diff))}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
