"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { weightToProb, type GuardKeys } from "@/lib/resolution/cluster";
import { axis, ChartTooltip, INK, Legend, SERIES, STATUS } from "../charts";
import { Badge } from "../ui";
import { pct, fixed } from "@/lib/money";

export interface LinkagePayload {
  threshold: number;
  prior: number;
  bayesFactors: number[][];
  pairs: number[][];
  guards: GuardKeys[];
  nameTokens: number;
  conflicts: string;
  truth: (string | null)[];
  records: { key: string; source: string; name: string; district: string | null; email: string | null; phone: string | null; postcode: string | null; dob: string | null; profile: string | null }[];
  profileNames: Record<string, string> | null;
  comparisons: { id: string; label: string; levels: string[] }[];
  steward: boolean;
}

export const SOURCE: Record<string, string> = { crm: "CRM", shop: "E-commerce", loyalty: "Loyalty", support: "Support", esp: "Email platform" };

/** Histogram, pairs near the threshold and the per-pair evidence waterfall, for a given set of pair weights. */
export function PairExplorer({ data, weights, threshold, use }: { data: LinkagePayload; weights: number[]; threshold: number; use: Record<string, boolean> }) {
  const [selected, setSelected] = useState<number | null>(null);

  const histogram = useMemo(() => {
    const bins = new Map<number, { same: number; diff: number }>();
    data.pairs.forEach((p, i) => {
      const w = weights[i];
      const b = Math.max(-20, Math.min(40, Math.floor(w / 2) * 2));
      const e = bins.get(b) ?? { same: 0, diff: 0 };
      if (p[3]) e.same++;
      else e.diff++;
      bins.set(b, e);
    });
    return [...bins.entries()].sort((a, b) => a[0] - b[0]).map(([b, v]) => ({ bin: b, label: `${b}`, ...v }));
  }, [data, weights]);

  const borderline = useMemo(
    () =>
      weights
        .map((w, i) => ({ i, w }))
        .filter((x) => Math.abs(x.w - threshold) <= 4)
        .sort((a, b) => Math.abs(a.w - threshold) - Math.abs(b.w - threshold))
        .slice(0, 14),
    [weights, threshold],
  );

  const sel = selected !== null ? data.pairs[selected] : null;
  const selW = selected !== null ? weights[selected] : 0;
  const priorBits = Math.log2(data.prior / (1 - data.prior));

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 xl:grid-cols-5">
        <div className="min-w-0 xl:col-span-3">
          <p className="mb-1 text-[13px] font-medium text-fg">Candidate pairs by match weight</p>
          <p className="mb-2 text-[12px] text-muted">
            Colour comes from the synthetic answer key, which the model never saw. Pairs right of the line are merged. The model separates the two groups without a single label.
          </p>
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={histogram} margin={{ top: 22, right: 12, bottom: 0, left: -4 }} barCategoryGap={1} barGap={0}>
                <CartesianGrid stroke={INK.grid} vertical={false} />
                <XAxis dataKey="bin" {...axis} type="number" domain={[-20, 42]} ticks={[-20, -10, 0, 10, 20, 30, 40]} tickFormatter={(v) => `${v}`} />
                <YAxis {...axis} width={44} scale="sqrt" />
                <Tooltip cursor={{ fill: "rgba(255,210,63,0.28)" }} content={<ChartTooltip labelFmt={(l) => `${l} to ${Number(l) + 2} bits`} />} />
                <Bar dataKey="diff" name="Different people" stackId="a" fill={SERIES[1]} isAnimationActive={false} />
                <Bar dataKey="same" name="Same person" stackId="a" fill={SERIES[0]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                <ReferenceLine x={threshold} stroke={INK.fg} strokeDasharray="4 4" label={{ value: "threshold", fill: INK.muted, fontSize: 11, position: "top" }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2">
            <Legend items={[{ label: "Same person", color: SERIES[0] }, { label: "Different people", color: SERIES[1] }, { label: "Threshold", color: INK.fg, dashed: true }]} />
          </div>
          <p className="mt-1 text-[11.5px] text-faint">Square-root vertical scale so the small groups stay visible. Hover a bar for exact counts.</p>
        </div>

        <div className="min-w-0 xl:col-span-2">
          <p className="mb-1 text-[13px] font-medium text-fg">Pairs near the threshold</p>
          <p className="mb-2 text-[12px] text-muted">These are the calls a data steward would review. Click one to see why it scored as it did.</p>
          <ul className="flex max-h-[300px] flex-col gap-1.5 overflow-y-auto scrollbar-thin pr-1">
            {borderline.map(({ i, w }) => {
              const p = data.pairs[i];
              const ra = data.records[p[0]];
              const rb = data.records[p[1]];
              const merged = w >= threshold;
              return (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => setSelected(i)}
                    className={`w-full rounded-xl border-[1.5px] px-3 py-2 text-left text-[12.5px] transition ${selected === i ? "border-fg bg-[#ffb3dc]" : "border-line bg-panel-2/40 hover:border-line-2"}`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-fg">{fixed(w, 1)}</span>
                      <Badge tone={merged ? "brand" : "neutral"}>{merged ? "merged" : "kept apart"}</Badge>
                      <span className={`ml-auto text-[11.5px] ${p[3] ? "text-s3" : "text-s2"}`}>{p[3] ? "truly same" : "truly different"}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-muted">
                      {SOURCE[ra.source]} {ra.name} · {SOURCE[rb.source]} {rb.name}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {sel && (
        <div className="rounded-2xl border border-line bg-panel-2/40 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[14px] font-medium text-fg">Why this pair scored {fixed(selW, 1)} bits</p>
            <Badge tone={sel[3] ? "brand" : "warn"}>{sel[3] ? "Same person in the answer key" : "Different people in the answer key"}</Badge>
            {!data.steward && <span className="text-[12px] text-muted">Names shown as initials. Switch to Data steward to see them.</span>}
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {[sel[0], sel[1]].map((ri) => {
              const r = data.records[ri];
              return (
                <div key={ri} className="rounded-lg border border-line bg-ink/40 p-3 text-[12.5px]">
                  <p className="font-mono text-faint">{r.key}</p>
                  <p className="text-fg">
                    {r.name || "No name"} · {SOURCE[r.source]} · {r.district ?? "no postcode"}
                  </p>
                </div>
              );
            })}
          </div>
          <Waterfall priorBits={priorBits} pair={sel} bf={data.bayesFactors} comparisons={data.comparisons} use={use} />
        </div>
      )}
    </div>
  );
}

export function Metric({ label, value, hint, strong, warn }: { label: string; value: string; hint: string; strong?: boolean; warn?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-ink/40 p-3">
      <p className="text-[11px] font-medium uppercase tracking-wider text-faint">{label}</p>
      <p className={`mt-1 font-display text-2xl tabular-nums ${strong ? "text-brand" : warn ? "text-warn" : "text-fg"}`}>{value}</p>
      <p className="text-[11.5px] leading-snug text-muted">{hint}</p>
    </div>
  );
}

/** Evidence waterfall: prior odds plus one Bayes factor per comparison, in bits. */
export function Waterfall({ priorBits, pair, bf, comparisons, use = {} }: { priorBits: number; pair: number[]; bf: number[][]; comparisons: LinkagePayload["comparisons"]; use?: Record<string, boolean> }) {
  const levels = pair.slice(4);
  const steps = [{ label: "Prior odds", detail: "before any comparison", bits: priorBits }].concat(
    comparisons.map((c, ci) => {
      const lvl = levels[ci];
      const off = use[c.id] === false;
      return { label: c.label, detail: off ? "Not scored under the current rules" : lvl >= 0 ? c.levels[lvl] : "Missing on one side, no evidence", bits: lvl >= 0 && !off ? bf[ci][lvl] : 0 };
    }),
  );
  const total = steps.reduce((s, x) => s + x.bits, 0);
  const max = Math.max(...steps.map((s) => Math.abs(s.bits)), 1);
  return (
    <div className="mt-4">
      <ul className="flex flex-col gap-1.5">
        {steps.map((s) => (
          <li key={s.label} className="grid grid-cols-[140px_1fr_64px] items-center gap-3 text-[12.5px] md:grid-cols-[160px_220px_1fr_64px]">
            <span className="text-fg">{s.label}</span>
            <span className="hidden truncate text-muted md:block">{s.detail}</span>
            <span className="relative h-4">
              <span className="absolute inset-y-0 left-1/2 w-px bg-line-2" aria-hidden />
              <span
                className="absolute inset-y-0.5 rounded-sm"
                style={{
                  background: s.bits >= 0 ? SERIES[0] : STATUS.serious,
                  left: s.bits >= 0 ? "50%" : `${50 - (Math.abs(s.bits) / max) * 50}%`,
                  width: `${(Math.abs(s.bits) / max) * 50}%`,
                }}
              />
            </span>
            <span className={`text-right font-mono ${s.bits >= 0 ? "text-fg" : "text-s8"}`}>
              {s.bits >= 0 ? "+" : ""}
              {fixed(s.bits, 1)}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13px] text-muted">
        Total <span className="font-mono text-fg">{fixed(total, 1)} bits</span>, a match probability of {pct(weightToProb(total), 2)}. Each bit doubles the odds. Bars to the right are evidence for a match, to the left against.
      </p>
    </div>
  );
}
