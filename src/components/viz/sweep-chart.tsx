"use client";

import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { LinkageMetrics } from "@/lib/resolution/cluster";
import { axis, ChartTooltip, INK, Legend, SERIES } from "../charts";
import { pct } from "@/lib/money";

/** Precision and recall across thresholds, with and without guardrails. One axis: both are 0–100%. */
export function SweepChart({ on, off, threshold }: { on: LinkageMetrics[]; off: LinkageMetrics[]; threshold: number }) {
  const data = on.map((m, i) => ({ t: m.threshold, p: m.precision, r: m.recall, pOff: off[i].precision }));
  return (
    <div>
      <div className="h-64">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
            <CartesianGrid stroke={INK.grid} vertical={false} />
            <XAxis dataKey="t" {...axis} type="number" domain={[-6, 30]} ticks={[-6, 0, 6, 12, 18, 24, 30]} tickFormatter={(v) => `${v}`} />
            <YAxis {...axis} domain={[0.4, 1]} ticks={[0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} width={48} />
            <Tooltip content={<ChartTooltip fmt={(v) => `${pct(v, 1)}`} labelFmt={(l) => `Threshold ${l} bits`} />} />
            <ReferenceLine x={threshold} stroke={INK.muted} strokeDasharray="4 4" />
            <Line dataKey="p" name="Precision, guardrails on" stroke={SERIES[0]} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="pOff" name="Precision, guardrails off" stroke={SERIES[0]} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="r" name="Recall" stroke={SERIES[2]} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2">
        <Legend
          items={[
            { label: "Precision, guardrails on", color: SERIES[0] },
            { label: "Precision, guardrails off", color: SERIES[0], dashed: true },
            { label: "Recall", color: SERIES[2] },
            { label: "Chosen threshold", color: INK.muted, dashed: true },
          ]}
        />
      </div>
    </div>
  );
}
