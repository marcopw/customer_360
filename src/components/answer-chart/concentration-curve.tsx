"use client";

import type { ChartSpec } from "@/lib/agent/types";
import { pct } from "@/lib/money";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, INK } from "../charts";
import { ACCENT, BASE } from "./shared";

/**
 * Concentration curve for a Pareto question: customers ranked from highest to lowest on the x
 * axis, the cumulative share of the measure on the y axis. The marker is the answered point;
 * the diagonal is what an equal spread would look like.
 */
export default function ConcentrationCurve({ spec }: { spec: ChartSpec }) {
  const data = (spec.points ?? []).map((p) => ({ x: Math.round(p.x * 1000) / 10, y: Math.round(p.y * 1000) / 10 }));
  const m = spec.marker!;
  const mx = Math.round(m.x * 1000) / 10, my = Math.round(m.y * 1000) / 10;
  const ticks = [0, 20, 40, 60, 80, 100];
  return (
    <div style={{ height: 280 }} className="w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 12, right: 24, bottom: 18, left: 0 }}>
          <CartesianGrid stroke={INK.grid} />
          <XAxis type="number" dataKey="x" domain={[0, 100]} ticks={ticks} {...axis} tickFormatter={(v) => `${v}%`} label={{ value: "Customers, ranked high to low", position: "insideBottom", offset: -10, fill: INK.muted, fontSize: 11.5 }} />
          <YAxis type="number" domain={[0, 100]} ticks={ticks} {...axis} tickFormatter={(v) => `${v}%`} width={48} />
          <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke={INK.faint} strokeDasharray="4 3" ifOverflow="hidden" />
          <ReferenceLine segment={[{ x: mx, y: 0 }, { x: mx, y: my }]} stroke={ACCENT} strokeDasharray="3 3" />
          <ReferenceLine segment={[{ x: 0, y: my }, { x: mx, y: my }]} stroke={ACCENT} strokeDasharray="3 3" />
          <Tooltip
            content={({ active, payload }) => {
              const p = active ? (payload?.[0]?.payload as { x: number; y: number } | undefined) : undefined;
              if (!p) return null;
              return (
                <div className="rounded-xl border-2 border-fg bg-panel px-3 py-2 text-[12px] shadow-[3px_3px_0_0_var(--color-fg)]">
                  <p className="tabular-nums text-fg">
                    Top {pct(p.x / 100, 0)} of customers hold {pct(p.y / 100)} of {spec.measure.toLowerCase()}
                  </p>
                </div>
              );
            }}
          />
          <Line dataKey="y" type="linear" stroke={BASE} strokeWidth={2} dot={false} isAnimationActive={false} />
          <ReferenceDot
            x={mx}
            y={my}
            r={6}
            fill={ACCENT}
            stroke="#fffaf0"
            strokeWidth={2}
            label={{ value: `${pct(m.x)} of customers → ${pct(m.y, 0)}`, position: "right", fill: INK.fg, fontSize: 12, fontWeight: 700 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
