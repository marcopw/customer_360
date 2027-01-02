"use client";

/** Revenue per month: measured, then expected with the usual monthly miss, against the goal for each month. */
import { Bar, CartesianGrid, ComposedChart, ErrorBar, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { GoalForecast } from "@/lib/strategy/forecast";
import { axis, HOVER, INK, SERIES } from "../charts";

const MEASURED = SERIES[2];
const EXPECTED = "#9bd3d8";
const name = (m: string, year = false) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: year ? "long" : "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

/** As wide as the month allows, so marks of neighbouring months never touch on a phone. */
function GoalMark({ cx, cy, value, points }: { cx?: number; cy?: number; value?: number | null; points?: { x: number }[] }) {
  const half = points && points.length > 1 ? Math.min(13, (points[1].x - points[0].x) * 0.42) : 13;
  return value == null || cx == null || cy == null ? <g /> : <line x1={cx - half} x2={cx + half} y1={cy} y2={cy} stroke={INK.fg} strokeWidth={3} />;
}

const Key = ({ fill, line, children }: { fill?: string; line?: boolean; children: React.ReactNode }) => (
  <li className="flex items-center gap-1.5">
    <span aria-hidden className={line ? "inline-block h-[3px] w-4 bg-fg" : "inline-block h-2.5 w-2.5 rounded-sm"} style={fill ? { background: fill } : undefined} />
    {children}
  </li>
);

export function GoalForecastChart({ forecast, fmt }: { forecast: GoalForecast; fmt: (v: number) => string }) {
  const rows = forecast.months.map((m) => ({ ...m, whisker: m.expected * forecast.monthMiss }));
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] font-medium text-muted">
        <Key fill={MEASURED}>Measured</Key>
        <Key fill={EXPECTED}>Expected, with the usual miss of one month</Key>
        <Key line>Goal for the month</Key>
      </ul>
      <div className="h-72" aria-hidden>
        <ResponsiveContainer>
          <ComposedChart data={rows} margin={{ top: 12, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
            <CartesianGrid stroke={INK.grid} vertical={false} />
            <XAxis dataKey="month" {...axis} tickFormatter={(m: string) => name(m)} interval="preserveStartEnd" minTickGap={6} />
            <YAxis {...axis} width={66} tickFormatter={fmt} />
            <Tooltip
              cursor={{ fill: HOVER }}
              content={({ active, payload }) => {
                const m = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                if (!active || !m) return null;
                return (
                  <div className="rounded-xl border-2 border-fg bg-panel px-3 py-2 text-[12.5px] text-muted">
                    <p className="mb-1 font-bold text-fg">{name(m.month, true)}</p>
                    {m.measured > 0 && <p><b className="tabular-nums text-fg">{fmt(m.measured)}</b> measured</p>}
                    {m.expected > 0 && <p><b className="tabular-nums text-fg">{fmt(m.expected)}</b> expected, {fmt(m.expected - m.whisker)} to {fmt(m.expected + m.whisker)}</p>}
                    {m.target !== null && <p><b className="tabular-nums text-fg">{fmt(m.target)}</b> goal</p>}
                  </div>
                );
              }}
            />
            <Bar dataKey="measured" stackId="m" fill={MEASURED} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="expected" stackId="m" fill={EXPECTED} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              <ErrorBar dataKey="whisker" width={6} stroke={INK.muted} strokeWidth={1.5} isAnimationActive={false} />
            </Bar>
            <Line dataKey="target" stroke="none" dot={<GoalMark />} activeDot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-3 text-[13.5px]">
        <summary className="min-h-8 cursor-pointer font-bold text-fg">Show the months as a table</summary>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-left text-fg">
            <thead className="border-b-2 border-fg text-[12.5px] text-muted">
              <tr>{["Month", "Measured", "Expected", "Goal"].map((h) => <th key={h} scope="col" className="py-1.5 pr-3">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {rows.map((m) => (
                <tr key={m.month}>
                  <th scope="row" className="py-1.5 pr-3 font-medium">{name(m.month, true)}</th>
                  <td className="py-1.5 pr-3">{m.measured > 0 ? fmt(m.measured) : "–"}</td>
                  <td className="py-1.5 pr-3">{m.expected > 0 ? fmt(m.expected) : "–"}</td>
                  <td className="py-1.5">{m.target !== null ? fmt(m.target) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
