"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MonitorResult } from "@/lib/quality/monitor";
import { axis, ChartTooltip, INK, Legend, SERIES, STATUS } from "../charts";
import { Badge, Pill } from "../ui";

const LABEL: Record<string, string> = {
  crm_contacts: "CRM",
  shop_customers: "E-commerce customers",
  shop_orders: "Orders",
  loyalty_members: "Loyalty",
  support_tickets: "Support",
  esp_subscribers: "Email platform",
  web_events: "Web events",
};

export function QualityMonitor({ monitor }: { monitor: MonitorResult }) {
  const tables = useMemo(() => [...new Set(monitor.series.map((s) => s.table))], [monitor]);
  const [table, setTable] = useState(monitor.incidents[0]?.table ?? tables[0]);
  const data = monitor.series.filter((s) => s.table === table).map((s) => ({ ...s, day: s.date.slice(8) }));
  const anomalies = monitor.anomalies.filter((a) => a.table === table);
  const incidents = monitor.incidents.filter((i) => i.table === table);
  const inIncident = (d: string) => monitor.incidents.some((i) => i.table === table && d >= i.start && d <= i.end);
  const scoreMin = Math.max(0, Math.floor(Math.min(...data.map((d) => d.score)) * 20) / 20 - 0.05);

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {tables.map((t) => (
          <Pill key={t} active={t === table} onClick={() => setTable(t)}>
            {LABEL[t] ?? t}
            {monitor.incidents.some((i) => i.table === t) && <span className="ml-1.5 inline-block h-1.5 w-1.5 -translate-y-px rounded-full bg-warn align-middle" aria-label="has incident" />}
          </Pill>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-1 text-[13px] font-medium text-fg">Daily quality score</p>
          <p className="mb-2 text-[12px] text-muted">Share of contract checks passed by the day&apos;s load. Shaded days are incident windows; dots are detected anomalies.</p>
          <div className="h-56">
            <ResponsiveContainer>
              <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
                <CartesianGrid stroke={INK.grid} vertical={false} />
                <XAxis dataKey="day" {...axis} interval={3} />
                <YAxis {...axis} domain={[scoreMin, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} width={48} />
                {incidents.map((i) => (
                  <ReferenceArea key={i.id} x1={i.start.slice(8)} x2={i.end.slice(8)} fill={STATUS.warning} fillOpacity={0.1} stroke="none" />
                ))}
                <Tooltip content={<ChartTooltip fmt={(v) => `${(v * 100).toFixed(1)}%`} labelFmt={(l) => `${l} November`} />} />
                <Line dataKey="score" name="Quality score" stroke={SERIES[0]} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: INK.surface, strokeWidth: 2 }} isAnimationActive={false} />
                {anomalies
                  .filter((a) => a.metric === "score")
                  .map((a) => (
                    <ReferenceDot key={a.date + a.metric} x={a.date.slice(8)} y={a.value} r={5} fill={inIncident(a.date) ? STATUS.critical : INK.muted} stroke={INK.surface} strokeWidth={2} />
                  ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div>
          <p className="mb-1 text-[13px] font-medium text-fg">Daily row volume</p>
          <p className="mb-2 text-[12px] text-muted">Rows received per daily load. A separate chart, because volume and score are different scales.</p>
          <div className="h-56">
            <ResponsiveContainer>
              <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -8 }} barCategoryGap={2}>
                <CartesianGrid stroke={INK.grid} vertical={false} />
                <XAxis dataKey="day" {...axis} interval={3} />
                <YAxis {...axis} width={48} />
                {incidents.map((i) => (
                  <ReferenceArea key={i.id} x1={i.start.slice(8)} x2={i.end.slice(8)} fill={STATUS.warning} fillOpacity={0.1} stroke="none" />
                ))}
                <Tooltip cursor={{ fill: "rgba(255,210,63,0.28)" }} content={<ChartTooltip labelFmt={(l) => `${l} November`} />} />
                <Bar dataKey="rows" name="Rows loaded" fill={SERIES[2]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      <div className="mt-3">
        <Legend
          items={[
            { label: "Incident window", color: "rgba(255,210,63,0.55)" },
            { label: "Anomaly linked to an incident", color: STATUS.critical },
            { label: "Anomaly triaged as noise", color: INK.muted },
          ]}
        />
      </div>

      <div className="mt-6">
        <p className="mb-2 text-[13px] font-medium text-fg">Alerts raised for {LABEL[table] ?? table}</p>
        {anomalies.length === 0 ? (
          <p className="text-[13px] text-muted">No alerts this month. The robust z-score stayed within ±4 or the change was below the materiality floor.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {anomalies.map((a) => (
              <li key={a.date + a.metric} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel-2/50 px-3 py-2 text-[13px]">
                <span className="font-mono text-[12px] text-faint">{a.date}</span>
                <Badge tone={inIncident(a.date) ? "bad" : "neutral"}>{a.metric}</Badge>
                <span className="text-fg">
                  {a.metric === "freshness"
                    ? `Arrived ${a.value} hours after the cut-off, SLA is ${a.expected} hours`
                    : a.metric === "volume"
                      ? `${a.value} rows, expected about ${a.expected} (z = ${a.z})`
                      : `Score ${(a.value * 100).toFixed(1)}%, expected about ${(a.expected * 100).toFixed(1)}% (z = ${a.z})`}
                </span>
                {!inIncident(a.date) && <span className="text-muted">Triaged as noise: small daily batch, no linked change.</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
