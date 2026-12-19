"use client";

import type { ChartSpec } from "@/lib/agent/types";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, HOVER, INK } from "../charts";
import { customers, fmtFor, markColor } from "./shared";

/** Ranked bars (sorted high to low) and ordered bars (natural order): the same marks, a different order. */
export default function Bars({ spec }: { spec: ChartSpec }) {
  const fmt = fmtFor(spec);
  const data = spec.rows.map((r) => ({ ...r, shown: fmt(r.value) }));
  const longest = Math.max(...spec.rows.map((r) => r.label.length));
  return (
    <div style={{ height: Math.max(120, spec.rows.length * 30 + 36) }} className="w-full">
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 4 }} barCategoryGap={4}>
          <CartesianGrid stroke={INK.grid} horizontal={false} />
          <XAxis type="number" {...axis} tickFormatter={fmt} domain={[0, "auto"]} />
          <YAxis type="category" dataKey="label" {...axis} width={Math.min(180, Math.max(72, longest * 7.2))} interval={0} />
          <Tooltip
            cursor={{ fill: HOVER }}
            content={({ active, payload }) => {
              const r = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
              if (!r) return null;
              return (
                <div className="rounded-xl border-2 border-fg bg-panel px-3 py-2 text-[12px] shadow-[3px_3px_0_0_var(--color-fg)]">
                  <p className="font-bold text-fg">{r.label}</p>
                  <p className="tabular-nums text-fg">
                    {spec.measure}: {r.shown}
                  </p>
                  {r.n !== undefined && <p className="text-muted">{customers(r.n)}</p>}
                </div>
              );
            }}
          />
          <Bar dataKey="value" name={spec.measure} radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
            {data.map((r) => {
              const c = markColor(spec, r);
              return <Cell key={r.key} fill={c.fill} fillOpacity={c.opacity} />;
            })}
            <LabelList dataKey="shown" position="right" offset={6} style={{ fill: INK.fg, fontSize: 11.5, fontWeight: 500 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
