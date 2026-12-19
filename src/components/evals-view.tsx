"use client";

import { Fragment, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EvalRun } from "@/lib/evals/runner";
import { MaturityTiles } from "./maturity";
import { axis, ChartTooltip, INK, Legend, SERIES } from "./charts";
import { useApp } from "./providers";
import { Badge, Card, Pill } from "./ui";

const short = (r: EvalRun) => r.ontologyLabel.split(" · ")[0];

export function EvalsView({ runs }: { runs: EvalRun[] }) {
  const { post, ontology, role } = useApp();
  const [live, setLive] = useState<EvalRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [cat, setCat] = useState<string>("All");

  const all = live ? [...runs, live] : runs;
  const cats = runs[0].byCategory.map((c) => c.category);
  const chart = cats.map((c) => Object.fromEntries([["category", c], ...all.map((r, i) => [`r${i}`, (r.byCategory.find((x) => x.category === c)?.passed ?? 0) / (r.byCategory.find((x) => x.category === c)?.total || 1)])]));
  const cases = runs[runs.length - 1].cases.filter((c) => cat === "All" || c.category === cat);

  const runLive = async () => {
    setBusy(true);
    try {
      const d = await post<{ run: EvalRun }>("/api/evals");
      setLive({ ...d.run, ontologyLabel: `Live · ${ontology.label.split(" · ")[0]} as ${role}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <MaturityTiles runs={runs} />

      <Card
        title="Pass rate by capability"
        subtitle="Each capability is something a business user expects. Notice governance: levels 1 and 2 do not fail loudly, they leak. Only level 3 refuses."
        action={
          <button type="button" onClick={runLive} disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] text-muted hover:border-fg hover:text-fg disabled:opacity-50">
            {busy ? "Running…" : `Run live on ${ontology.label.split(" · ")[0]} as ${role}`}
          </button>
        }
      >
        <div className="h-72">
          <ResponsiveContainer>
            <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -8 }} barGap={2} barCategoryGap="18%">
              <CartesianGrid stroke={INK.grid} vertical={false} />
              <XAxis dataKey="category" {...axis} interval={0} height={40} tick={<WrapTick />} />
              <YAxis {...axis} domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} width={44} />
              <Tooltip cursor={{ fill: "rgba(255,210,63,0.28)" }} content={<ChartTooltip fmt={(v) => `${Math.round(v * 100)}%`} />} />
              {all.map((r, i) => (
                <Bar key={i} dataKey={`r${i}`} name={r.ontologyLabel} fill={SERIES[i]} radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2">
          <Legend items={all.map((r, i) => ({ label: r.ontologyLabel, color: SERIES[i] }))} />
        </div>
        {live && (
          <p className="mt-3 text-[13px] text-muted">
            Live run: <span className="text-fg">{live.passed}</span> of {live.total} ({Math.round(live.score * 100)}%) in {live.durationMs} ms. In CI the build fails if the default ontology drops below 90%.
          </p>
        )}
      </Card>

      <Card title="Every case, every version" subtitle="Reference answers are computed directly from the golden profiles, independently of the agent. Click a row to see what was expected and what came back.">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {["All", ...cats].map((c) => (
            <Pill key={c} active={cat === c} onClick={() => setCat(c)}>
              {c}
            </Pill>
          ))}
        </div>
        <div className="scrollbar-thin overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-panel-2/80 text-[11.5px] uppercase tracking-wider text-faint">
              <tr>
                <th className="px-3 py-2.5 font-medium">ID</th>
                <th className="px-3 py-2.5 font-medium">Question</th>
                {all.map((r, i) => (
                  <th key={i} className="px-3 py-2.5 text-center font-medium">
                    {short(r)}
                    {i >= runs.length ? "*" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {cases.map((c) => (
                <Fragment key={c.id}>
                  <tr className="cursor-pointer hover:bg-panel-2/50" onClick={() => setOpen(open === c.id ? null : c.id)}>
                    <td className="px-3 py-2 font-mono text-[12px] text-faint">{c.id}</td>
                    <td className="px-3 py-2 text-fg">
                      {c.question}
                      <span className="ml-2 text-[11.5px] text-faint">{c.category}</span>
                    </td>
                    {all.map((r, i) => {
                      const x = r.cases.find((y) => y.id === c.id);
                      return (
                        <td key={i} className="px-3 py-2 text-center">
                          {x?.passed ? <Badge tone="good">✓ Pass</Badge> : <Badge tone="bad">✕ Fail</Badge>}
                        </td>
                      );
                    })}
                  </tr>
                  {open === c.id && (
                    <tr className="bg-ink/40">
                      <td />
                      <td colSpan={all.length + 1} className="px-3 py-3">
                        <p className="text-[12.5px] text-muted">
                          <span className="text-fg">Expected:</span> {c.expected}
                          {c.chart && (
                            <>
                              {" "}
                              · <span className="text-fg">Chart:</span> {c.chart.expected.replace(/_/g, " ")}
                            </>
                          )}
                        </p>
                        <ul className="mt-2 flex flex-col gap-1.5">
                          {all.map((r, i) => {
                            const x = r.cases.find((y) => y.id === c.id)!;
                            return (
                              <li key={i} className="text-[12.5px]">
                                <span className="font-mono text-faint">{short(r)}</span> <span className="text-muted">{x.got}</span>
                                {x.chart && !x.chart.passed && <span className="text-s8"> · chart {x.chart.got.replace(/_/g, " ")}</span>}
                                {x.failure && <span className="text-s8"> · {x.failure}</span>}
                              </li>
                            );
                          })}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/** Axis label that wraps onto two lines instead of being cut off. */
function WrapTick({ x = 0, y = 0, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  const words = (payload?.value ?? "").split(" ");
  const lines: string[] = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && (last + " " + w).length <= 16) lines[lines.length - 1] = last + " " + w;
    else lines.push(w);
  }
  return (
    <text x={x} y={y + 12} textAnchor="middle" fontSize={11} fill={INK.muted}>
      {lines.slice(0, 2).map((l, i) => (
        <tspan key={i} x={x} dy={i === 0 ? 0 : 13}>
          {l}
        </tspan>
      ))}
    </text>
  );
}
