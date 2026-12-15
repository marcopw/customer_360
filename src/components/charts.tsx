"use client";

/**
 * Chart primitives shared by every page. Riso palette validated for the paper surface (#f7f1e3)
 * with the dataviz validator: categorical hues are assigned in fixed order and never cycled,
 * status colours are reserved for state, and text always uses text tokens.
 */
import { num } from "@/lib/money";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";

export const SERIES = ["#e5218f", "#f26a1b", "#0093a6", "#c99700", "#5050c8", "#00a95c", "#8a4fbf", "#d7263d"] as const;
export const STATUS = { good: "#00a95c", warning: "#e8b400", serious: "#f26a1b", critical: "#d7263d" } as const;
export const INK = { fg: "#1d1b4b", muted: "#47447a", faint: "#6f6b93", grid: "#e4dac4", surface: "#fffaf0" } as const;
export const HOVER = "rgba(255,210,63,0.28)";

export const axis = {
  tick: { fill: INK.muted, fontSize: 11.5, fontWeight: 500 },
  axisLine: { stroke: INK.fg, strokeWidth: 1.5 },
  tickLine: false,
} as const;

type Fmt = (v: number) => string;

export function ChartTooltip({ active, payload, label, fmt, labelFmt }: TooltipProps<number, string> & { fmt?: Fmt; labelFmt?: (l: string) => string; payload?: { name?: string; value?: number; color?: string; payload?: Record<string, unknown> }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border-2 border-fg bg-panel px-3 py-2 text-[12px] shadow-[3px_3px_0_0_var(--color-fg)]">
      {label !== undefined && <p className="mb-1 font-bold text-fg">{labelFmt ? labelFmt(String(label)) : String(label)}</p>}
      {payload.map((p, i) => (
        <p key={i} className="flex items-center gap-2 text-muted">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: p.color }} aria-hidden />
          <span>{p.name}</span>
          <span className="ml-auto pl-3 tabular-nums text-fg">{typeof p.value === "number" ? (fmt ? fmt(p.value) : num(p.value)) : String(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-medium text-muted">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          {it.dashed ? (
            <svg width="16" height="4" aria-hidden>
              <line x1="0" y1="2" x2="16" y2="2" stroke={it.color} strokeWidth="2" strokeDasharray="3 3" />
            </svg>
          ) : (
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: it.color }} aria-hidden />
          )}
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/** Single-series bar chart; one colour because identity is carried by the axis label. */
export function SimpleBars({
  data,
  height = 240,
  color = SERIES[0],
  fmt,
  horizontal,
  name = "Value",
  colorFor,
}: {
  data: { label: string; value: number }[];
  height?: number;
  color?: string;
  fmt?: Fmt;
  horizontal?: boolean;
  name?: string;
  colorFor?: (label: string, i: number) => string;
}) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer>
        <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 16, bottom: 4, left: horizontal ? 8 : -8 }} barCategoryGap={horizontal ? 6 : "22%"}>
          <CartesianGrid stroke={INK.grid} vertical={!!horizontal} horizontal={!horizontal} strokeDasharray="0" />
          {horizontal ? (
            <>
              <XAxis type="number" {...axis} tickFormatter={fmt} />
              <YAxis type="category" dataKey="label" {...axis} width={120} />
            </>
          ) : (
            <>
              <XAxis dataKey="label" {...axis} interval={0} />
              <YAxis {...axis} tickFormatter={fmt} width={56} />
            </>
          )}
          <Tooltip cursor={{ fill: HOVER }} content={<ChartTooltip fmt={fmt} />} />
          <Bar dataKey="value" name={name} radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false}>
            {data.map((d, i) => (
              <Cell key={d.label} fill={colorFor ? colorFor(d.label, i) : color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
