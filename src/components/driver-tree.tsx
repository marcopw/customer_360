"use client";

import clsx from "clsx";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { AgentAnswer } from "@/lib/agent/types";
import { eur, num, pct } from "@/lib/money";
import type { CountrySplit, LeverView, NodeSeries, TreeArtifact, TreeBox, TreeCompare, TreeScope, TreeSnapshot } from "@/lib/strategy/tree";
import { sharedDefinition } from "@/lib/strategy/shared-metrics";
import { goalPctLabel, type StrategyModel } from "@/lib/strategy/types";
import { useApp } from "./providers";

const BOX_W = 186;
const BOX_H = 158;
const COL_GAP = 32;
const ROW_GAP = 18;
const LEVER_W = 190;
const LEVER_H = 196;
const COMPARE_LABEL: Record<TreeCompare, string> = { last_year: "Same weeks last year", previous: "Previous period" };
/** Scope buttons and sentence names come from the dataset the tree was built from. */
const scopeName = (artifact: TreeArtifact, scope: TreeScope) => {
  if (scope === "All") return "all countries";
  const c = artifact.countries.find((x) => x.code === scope);
  return c ? (c.inSentence ?? c.name) : scope;
};
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function fmt(unit: TreeBox["unit"], v: number) {
  if (unit === "eur") return Math.abs(v) >= 10000 ? eur(v) : eur(v, 2);
  if (unit === "ratio") return num(v, 2);
  return num(v, 0);
}

function changeText(b: TreeBox) {
  if (b.changePct == null) return "no comparison";
  return `${b.change >= 0 ? "▲" : "▼"} ${pct(Math.abs(b.changePct))}`;
}

/** Tidy layout: leaves take rows in tree order, a parent sits in the middle of its children. */
function layout(boxes: TreeBox[]) {
  const children = new Map<string, TreeBox[]>();
  for (const b of boxes) if (b.parent) children.set(b.parent, [...(children.get(b.parent) ?? []), b]);
  const pos = new Map<string, { x: number; y: number }>();
  let row = 0;
  const place = (b: TreeBox): number => {
    const kids = children.get(b.id) ?? [];
    const y = kids.length === 0 ? row++ * (BOX_H + ROW_GAP) : (() => {
      const ys = kids.map(place);
      return (ys[0] + ys[ys.length - 1]) / 2;
    })();
    pos.set(b.id, { x: b.depth * (BOX_W + COL_GAP), y });
    return y;
  };
  const root = boxes.find((b) => !b.parent);
  if (root) place(root);
  const maxDepth = Math.max(...boxes.map((b) => b.depth));
  return { pos, height: row * (BOX_H + ROW_GAP) - ROW_GAP, leverX: (maxDepth + 1) * (BOX_W + COL_GAP), children };
}

function Spark({ values, compare, tone }: { values: number[]; compare: number[]; tone: string }) {
  const all = [...values, ...compare].filter((v) => Number.isFinite(v));
  if (values.length < 2 || all.length === 0) return <div className="h-[24px]" />;
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const y = (v: number) => (hi === lo ? 12 : 22 - ((v - lo) / (hi - lo)) * 20);
  const pts = (vs: number[]) => vs.map((v, i) => `${(i / (vs.length - 1)) * 180},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg width="100%" height="24" viewBox="0 0 180 24" preserveAspectRatio="none" aria-hidden>
      {compare.length > 1 && <polyline points={pts(compare)} fill="none" stroke="currentColor" strokeOpacity={0.45} strokeWidth={1.5} strokeDasharray="3 3" />}
      <polyline points={pts(values)} fill="none" stroke={tone} strokeWidth={2.2} />
    </svg>
  );
}

function Box({ box, selected, onSelect, sideEffectLabels, compareLabel }: { box: TreeBox; selected: boolean; onSelect: () => void; sideEffectLabels: string[]; compareLabel: string }) {
  const outcome = box.kind === "outcome";
  const down = box.change < 0;
  const tone = outcome ? "#7fe0e4" : down ? "#c2255c" : "#0e7c82";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${box.label}: ${fmt(box.unit, box.value)}, ${changeText(box)} against ${compareLabel}${box.flag ? ", outside its normal range" : ""}`}
      className={clsx(
        "absolute flex flex-col gap-1 rounded-[14px] px-3.5 py-3 text-left transition",
        outcome ? "border-2 border-fg bg-fg text-paper shadow-[4px_4px_0_#ff48b0]" : box.kind === "driver" ? "border-[2.5px] border-dashed border-fg bg-panel text-fg" : "border-2 border-fg bg-[#fbf8f1] text-fg shadow-[4px_4px_0_#1d1b4b]",
        selected && !outcome && "border-[3px] bg-[#fdf0c2] shadow-[6px_6px_0_#ff48b0]",
        selected && outcome && "ring-4 ring-yellow",
      )}
      style={{ width: BOX_W, height: BOX_H }}
    >
      <span className="flex items-center justify-between gap-2 text-[10.5px] font-bold uppercase tracking-[0.02em]">
        <span className="truncate">{box.label}</span>
        {box.flag && <span title={`Outside normal range (${box.flag})`} className="h-3 w-3 shrink-0 rounded-full border-[1.5px] border-fg bg-pink" />}
      </span>
      {box.planned ? (
        <span className="mt-2 text-[14px] font-bold">Planned: no data column yet</span>
      ) : (
        <>
          <span className="font-display text-[21px] leading-none tabular-nums">{fmt(box.unit, box.value)}</span>
          <span className="text-[12.5px] font-bold" style={{ color: tone }}>
            {changeText(box)}
            <span className={clsx("font-medium", outcome ? "text-paper/70" : "text-muted")}> · was {fmt(box.unit, box.compare)}</span>
          </span>
          <Spark values={box.spark} compare={box.sparkCompare} tone={tone} />
          {box.kind === "part" && box.share != null ? (
            <span className="flex items-center gap-2 text-[11px] text-muted">
              <span className="relative h-[7px] flex-1 overflow-hidden rounded bg-panel-2">
                <span className="absolute inset-y-0 left-0" style={{ width: `${Math.min(100, Math.abs(box.share) * 100)}%`, background: box.share < 0 ? "#ff48b0" : "#00a7b5" }} />
              </span>
              {box.euroEffect != null && `${box.euroEffect >= 0 ? "+" : "−"}${eur(Math.abs(box.euroEffect))} · `}
              {Math.round(box.share * 100)}%
            </span>
          ) : box.kind === "outcome" ? (
            <span className="text-[11px] text-paper/80">Change {box.change >= 0 ? "+" : "−"}{eur(Math.abs(box.change))}</span>
          ) : box.kind === "part" ? (
            <span className="text-[11px] text-muted">Parent barely moved: no share</span>
          ) : (
            <span className="truncate text-[11px] text-muted">{sideEffectLabels.length ? `Side effect of ${sideEffectLabels.join(", ")}` : "Driver: explains, does not add"}</span>
          )}
        </>
      )}
    </button>
  );
}

function LeverCard({ lever, scope }: { lever: LeverView; scope: TreeScope }) {
  const rows = scope === "All" ? lever.countries : lever.countries.filter((c) => c.country === scope);
  const paused = rows.filter((c) => c.status === "paused");
  const status = paused.length ? `Paused in ${paused.map((c) => c.country).join(", ")}` : rows.every((c) => c.status === "not available") ? "Not available" : "Live";
  const limits = rows
    .filter((c) => c.constraint)
    .map((c) => (c.constraint!.priceChangeCapPct ? `${c.country} cap ${c.constraint!.priceChangeCapPct}%` : `${c.country} ${c.constraint!.maxContactsPerMonth}/month`))
    .join(" · ");
  return (
    <div className="flex h-full flex-col gap-1.5 rounded-[14px] border-2 border-fg bg-[#ffe0ee] px-3.5 py-3 text-fg">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-bold leading-tight">{lever.label}</span>
        <span className={clsx("rounded px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.04em]", paused.length ? "bg-fg text-paper" : "bg-yellow")}>{status}</span>
      </div>
      {lever.evidence && (
        <p className="text-[12px] leading-snug" title={`${lever.evidence.question} ${lever.evidence.text}`}>
          Last use: <b>{lever.evidence.grade}</b> <span className="text-muted">({lever.evidence.question.replace(/^.* in (.+)\?$/, "$1")})</span>
        </p>
      )}
      <p className="font-mono text-[10.5px] leading-snug text-muted">{limits || "no limits set"}</p>
      <p className="text-[11px] leading-snug text-muted">
        {lever.roles.propose.join(", ")} proposes, {lever.roles.approve.join(", ")} approves
      </p>
      {lever.sideEffects.length > 0 && <p className="text-[11.5px] font-bold text-[#c2255c]">Side effect: {lever.sideEffects.map((s) => `${s.nodeId.replace(/_/g, " ")} ${s.direction === "down" ? "↓" : "↑"}`).join(", ")}</p>}
    </div>
  );
}

function Trend({ series, events, label, unit }: { series: NodeSeries; events: TreeArtifact["events"]; label: string; unit: TreeBox["unit"] }) {
  const W = 400;
  const H = 200;
  const vals = [...series.values, ...series.lastYear.filter((v): v is number => v != null), ...series.bandLow.filter((v): v is number => v != null), ...series.bandHigh.filter((v): v is number => v != null)];
  // Counts start at zero; ratios and euros zoom to their own range so a small move stays visible.
  const zero = unit === "count";
  const pad = (Math.max(...vals) - Math.min(...vals)) * 0.08;
  const lo = zero ? Math.min(...vals, 0) : Math.min(...vals) - pad;
  const hi = Math.max(...vals) + (zero ? 0 : pad) || 1;
  const x = (i: number) => 36 + (i / (series.weeks.length - 1)) * (W - 44);
  const y = (v: number) => 168 - ((v - lo) / (hi - lo)) * 106;
  const line = (vs: (number | null)[]) => vs.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(" ");
  const bandPts = series.bandHigh
    .map((v, i) => (v == null ? null : `${x(i)},${y(v)}`))
    .filter(Boolean)
    .concat(series.bandLow.map((v, i) => (v == null ? null : `${x(i)},${y(Math.max(lo, v))}`)).filter(Boolean).reverse())
    .join(" ");
  const first = series.weeks[0];
  const last = series.weeks[series.weeks.length - 1];
  const marks = events.filter((e) => e.country && e.start >= first && e.start <= last).slice(0, 4);
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} by week over the last year, with last year dashed and the normal range shaded`}>
      <polygon points={bandPts} fill="#bfe6e8" opacity={0.7} />
      <line x1={36} y1={168} x2={W - 8} y2={168} stroke="#1d1b4b" strokeWidth={1.5} />
      <text x={0} y={66} fontSize={10.5} fill="#47447a" fontFamily="var(--font-jbmono)">{num(hi, hi < 10 ? 2 : 0)}</text>
      <text x={0} y={168} fontSize={10.5} fill="#47447a" fontFamily="var(--font-jbmono)">{num(lo, lo < 10 ? 2 : 0)}</text>
      <polyline points={line(series.lastYear)} fill="none" stroke="#6f6b93" strokeWidth={1.8} strokeDasharray="4 4" />
      <polyline points={line(series.values)} fill="none" stroke="#d0157f" strokeWidth={2.6} />
      {marks.map((e, k) => {
        const i = series.weeks.findIndex((w) => w >= e.start);
        const xi = x(Math.max(0, i === -1 ? series.weeks.length - 1 : i));
        return (
          <g key={e.id}>
            <line x1={xi} y1={14 + k * 11} x2={xi} y2={168} stroke="#1d1b4b" strokeWidth={1.2} strokeDasharray="2 3" />
            <text x={xi > W - 100 ? xi - 3 : xi + 3} y={12 + k * 11} textAnchor={xi > W - 100 ? "end" : "start"} fontSize={10} fontWeight={700} fill="#1d1b4b">{e.name.length > 20 ? `${e.name.slice(0, 19)}…` : e.name}</text>
          </g>
        );
      })}
      <text x={36} y={186} fontSize={10.5} fill="#47447a">{day(first)}</text>
      <text x={W - 8} y={186} fontSize={10.5} fill="#47447a" textAnchor="end">{day(last)}</text>
    </svg>
  );
}

function Why({ question, label }: { question: string; label: string }) {
  const { post } = useApp();
  const [state, setState] = useState<{ q: string; loading: boolean; answer?: AgentAnswer; error?: string; sql?: boolean }>({ q: "", loading: false });
  const current = state.q === question ? state : { q: question, loading: false };
  const ask = async () => {
    setState({ q: question, loading: true });
    try {
      const answer = await post<AgentAnswer>("/api/ask", { question, engine: "deterministic" });
      setState({ q: question, loading: false, answer });
    } catch (e) {
      setState({ q: question, loading: false, error: (e as Error).message });
    }
  };
  const a = current.answer;
  const checks = a?.evidence?.checks;
  const sql = (a?.trace ?? []).filter((t) => t.step === "SQL");
  return (
    <div className="flex flex-col gap-2.5 rounded-[16px] border-2 border-fg bg-fg p-5 text-paper shadow-[5px_5px_0_#ff48b0]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-bold">Why did this move?</span>
        {a?.evidence && <span className="-rotate-3 rounded-md border-2 border-yellow px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.06em] text-yellow">{a.evidence.grade}</span>}
      </div>
      <p className="text-[12.5px] text-paper/75">Runs the why playbook for {label.toLowerCase()} on the months of this period: “{question}”</p>
      {a ? (
        <>
          <p className="text-[14px] leading-relaxed">{a.text}</p>
          {checks && a?.evidence?.grade !== "Observed" && (
            <ul className="flex flex-col gap-1 text-[12.5px] text-paper/85">
              <li>{checks.dataQuality ? "✓" : "✗"} Data quality: no feed gaps in the periods compared</li>
              <li>{checks.placebo ? "✓" : "✗"} Placebo: the period before did not move the same way</li>
              <li>{checks.comparison ? "✓" : "✗"} Comparison: the event&apos;s country moved most and carries the change</li>
            </ul>
          )}
          {sql.length > 0 && (
            <button type="button" className="self-start text-[12.5px] font-bold underline" onClick={() => setState({ ...current, sql: !current.sql })}>
              {current.sql ? "Hide the SQL" : `Show the SQL (${sql.length} queries)`}
            </button>
          )}
          {current.sql && <pre className="max-h-48 overflow-auto rounded-lg bg-paper/10 p-2 font-mono text-[10.5px] leading-snug whitespace-pre-wrap">{sql.map((s) => s.detail).join("\n\n")}</pre>}
        </>
      ) : current.error ? (
        <p className="text-[13px] text-yellow">{current.error}</p>
      ) : null}
      <button type="button" onClick={ask} disabled={current.loading} className="mt-auto h-10 self-start rounded-[10px] border-2 border-paper bg-yellow px-4 text-[13px] font-bold text-fg disabled:opacity-60">
        {current.loading ? "Checking…" : a ? "Run again" : "Run the why check"}
      </button>
    </div>
  );
}

/** Where the box's number is defined: the ontology owns the numbers it shares with the tree (ADR 0058). */
function Definition({ box, model }: { box: TreeBox; model: StrategyModel }) {
  const { ontology } = useApp();
  const binding = model.nodes.find((n) => n.id === box.id)?.binding;
  const d = binding ? sharedDefinition(binding, model.measures, ontology) : null;
  if (!d) return null;
  return (
    <p className="text-[14px] text-fg">
      {d.same ? <>Same definition as <b>{d.metric.label}</b> in the ontology, so Ask gives the same number.</> : <><b>Careful:</b> the ontology you use defines <b>{d.metric.label}</b> differently from this tree, so Ask can give another number.</>}{" "}
      <Link href="/ontology" className="font-bold underline decoration-pink decoration-2 underline-offset-4">Open the ontology</Link>
    </p>
  );
}

function Detail({ artifact, snapshot, box, model }: { artifact: TreeArtifact; snapshot: TreeSnapshot; box: TreeBox; model?: StrategyModel }) {
  const series = artifact.series.find((s) => s.nodeId === box.id && s.scope === snapshot.scope);
  const split: CountrySplit | undefined = artifact.splits.find((s) => s.nodeId === box.id && s.weeks === snapshot.weeks && s.compare === snapshot.compare);
  const events = artifact.events.filter((e) => snapshot.scope === "All" || !e.country || e.country === snapshot.scope);
  const compareLabel = COMPARE_LABEL[snapshot.compare].toLowerCase();
  return (
    <section className="flex flex-col gap-3" aria-label={`${box.label} detail`}>
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="font-display text-[28px] leading-none">{box.label}</h2>
        <span className="text-[14px] text-muted">{scopeName(artifact, snapshot.scope)} · {day(snapshot.from)} to {day(snapshot.to)} against {compareLabel}</span>
      </div>
      {model && <Definition box={box} model={model} />}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-2 rounded-[16px] border-2 border-fg bg-panel p-5">
          <span className="text-[15px] font-bold">52-week trend</span>
          <span className="text-[12.5px] text-muted">This year in pink, last year dashed. The shaded band is the normal range from the trailing 8 weeks. Lines mark the country events on the calendar.</span>
          {series ? <Trend series={series} events={events} label={box.label} unit={box.unit} /> : <p className="text-[13px] text-muted">No weekly series for a planned box.</p>}
        </div>
        <div className="flex flex-col gap-2 rounded-[16px] border-2 border-fg bg-panel p-5">
          <span className="text-[15px] font-bold">Where it moved</span>
          <span className="text-[12.5px] text-muted">Each country against {compareLabel}. Shares only for counts and euros, which add up across countries.</span>
          {split && (
            <table className="w-full border-separate border-spacing-0 overflow-hidden rounded-lg text-[13px]">
              <thead>
                <tr className="bg-fg text-left text-[11px] uppercase tracking-[0.06em] text-paper">
                  <th scope="col" className="px-2.5 py-2">Country</th>
                  <th scope="col" className="px-2.5 py-2">Value</th>
                  <th scope="col" className="px-2.5 py-2">Change</th>
                  <th scope="col" className="px-2.5 py-2">Share</th>
                </tr>
              </thead>
              <tbody>
                {split.rows.map((r) => (
                  <tr key={r.country} className={clsx(snapshot.scope === r.country && "bg-[#fdf0c2]")}>
                    <th scope="row" className="border-b border-line px-2.5 py-2 text-left">{r.country}</th>
                    <td className="border-b border-line px-2.5 py-2 font-mono">{fmt(box.unit, r.value)}</td>
                    <td className={clsx("border-b border-line px-2.5 py-2 font-bold", r.change < 0 ? "text-[#c2255c]" : "text-[#0e7c82]")}>
                      {r.compare ? `${r.change >= 0 ? "+" : "−"}${pct(Math.abs(r.change / r.compare))}` : "–"}
                    </td>
                    <td className="border-b border-line px-2.5 py-2">{r.share == null ? "–" : `${Math.round(r.share * 100)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {box.band && (
            <p className="mt-auto text-[12.5px] leading-relaxed">
              Weekly average {fmt(box.unit, box.band.periodMean)} in this period; normal range {fmt(box.unit, box.band.low)} to {fmt(box.unit, box.band.high)} from the 26 weeks before.{" "}
              {box.flag ? <b>Outside the range ({box.flag}).</b> : "Inside the range."}
            </p>
          )}
        </div>
        {artifact.dataset.id !== "kestrel" ? (
          <div className="rounded-[18px] border-2 border-fg bg-panel p-5 text-[13px] leading-snug text-muted">
            <h3 className="mb-2 text-[16px] font-bold text-fg">Why did this move?</h3>
            The live why check runs on the app&apos;s own data. For an imported dataset, the import runs the why playbook for each calendar event; the answers are on the{" "}
            <Link href="/import" className="font-bold text-fg underline">import screen</Link>.
          </div>
        ) : snapshot.why[box.id] ? (
          <Why question={snapshot.why[box.id]} label={box.label} />
        ) : (
          <div />
        )}
      </div>
    </section>
  );
}

export function DriverTree({ artifact, initial, model }: { artifact: TreeArtifact; model?: StrategyModel; initial?: { scope?: TreeScope; node?: string; weeks?: number } }) {
  const [weeks, setWeeks] = useState(initial?.weeks ?? 8);
  const [compare, setCompare] = useState<TreeCompare>("last_year");
  const [scope, setScope] = useState<TreeScope>(initial?.scope ?? "All");
  const [selected, setSelected] = useState<string>(initial?.node ?? artifact.snapshots[0]?.boxes[0]?.id ?? "");
  // A link from the weekly brief names a box: open its panel in view.
  useEffect(() => {
    if (initial?.node) document.getElementById("box-detail")?.scrollIntoView({ block: "start" });
  }, [initial?.node]);
  const snapshot = artifact.snapshots.find((s) => s.scope === scope && s.weeks === weeks && s.compare === compare) ?? artifact.snapshots[0];
  const { pos, height, leverX, children } = useMemo(() => layout(snapshot.boxes), [snapshot]);
  const box = snapshot.boxes.find((b) => b.id === selected) ?? snapshot.boxes[0];
  const leverLabels = new Map(artifact.levers.map((l) => [l.id, l.label]));
  const leversByNode = new Map<string, LeverView[]>();
  for (const l of artifact.levers) leversByNode.set(l.nodeId, [...(leversByNode.get(l.nodeId) ?? []), l]);
  const width = leverX + LEVER_W;
  // Lever cards stack in their own column, each as close to its box as the card above allows.
  const leverSlots: { lever: LeverView; nodeId: string; top: number }[] = [];
  for (const b of [...snapshot.boxes].sort((a, c) => (pos.get(a.id)?.y ?? 0) - (pos.get(c.id)?.y ?? 0))) {
    for (const l of leversByNode.get(b.id) ?? []) {
      const prev = leverSlots.at(-1);
      leverSlots.push({ lever: l, nodeId: b.id, top: Math.max(pos.get(b.id)?.y ?? 0, prev ? prev.top + LEVER_H + ROW_GAP : 0) });
    }
  }
  const treeHeight = Math.max(height, ...leverSlots.map((s) => s.top + LEVER_H));
  const goal = snapshot.goal;
  const compareLabel = COMPARE_LABEL[compare].toLowerCase();
  const progress = goal.progress == null ? 0 : Math.max(0, Math.min(1.25, goal.progress));

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-[0.06em]">
            Period
            <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className="h-10 rounded-[10px] border-2 border-fg bg-panel px-3 text-[14px] font-medium normal-case tracking-normal">
              {artifact.periods.map((w) => {
                const s = artifact.snapshots.find((x) => x.weeks === w && x.scope === scope && x.compare === compare);
                return (
                  <option key={w} value={w}>
                    Last {w} weeks{s ? ` · ${day(s.from)} to ${day(s.to)}` : ""}
                  </option>
                );
              })}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-[0.06em]">
            Compare with
            <select value={compare} onChange={(e) => setCompare(e.target.value as TreeCompare)} className="h-10 rounded-[10px] border-2 border-fg bg-panel px-3 text-[14px] font-medium normal-case tracking-normal">
              {(Object.keys(COMPARE_LABEL) as TreeCompare[]).map((c) => (
                <option key={c} value={c}>{COMPARE_LABEL[c]}</option>
              ))}
            </select>
          </label>
        </div>
        <div role="group" aria-label="Country" className="flex overflow-hidden rounded-[10px] border-2 border-fg text-[14px] font-bold">
          {[{ id: "All" as TreeScope, label: "All" }, ...artifact.countries.map((c) => ({ id: c.code as TreeScope, label: c.code }))].map((s, i) => (
            <button key={s.id} type="button" aria-pressed={scope === s.id} onClick={() => setScope(s.id)} className={clsx("h-10 px-4", i > 0 && "border-l-2 border-fg", scope === s.id ? "bg-fg text-paper" : "bg-panel text-fg")}>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <section aria-label="Goal" className="grid items-center gap-6 rounded-[18px] border-2 border-fg bg-panel p-6 shadow-[5px_5px_0_#1d1b4b] lg:grid-cols-[280px_minmax(0,1fr)_250px]">
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Recent pace · {scopeName(artifact, scope)}</span>
          <span className="font-display text-[22px] leading-tight">{goal.label} {goalPctLabel(goal.targetPct)} on the same weeks last year</span>
        </div>
        <div className="flex flex-col gap-2">
          <div className="relative h-[34px]" aria-hidden>
            <div className="absolute inset-x-0 top-[11px] h-3 rounded-md border-[1.5px] border-fg bg-panel-2" />
            <div className="absolute left-0 top-[11px] h-3 rounded-l-md border-[1.5px] border-fg bg-teal" style={{ width: `${(progress / 1.25) * 100}%` }} />
            <div className="absolute top-0 h-[34px] border-l-2 border-fg" style={{ left: `${100 / 1.25}%` }} />
          </div>
          <div className="flex justify-between text-[13px] text-muted">
            <span>0%</span>
            <span className="font-bold text-fg">
              Now {goal.growthPct == null ? "–" : `${goal.growthPct >= 0 ? "+" : "−"}${pct(Math.abs(goal.growthPct))}`} ({eur(goal.actual)} on {eur(goal.lastYear)})
            </span>
            <span className="font-bold text-fg">Goal {goalPctLabel(goal.targetPct)}</span>
          </div>
        </div>
        <div className="flex flex-col gap-1 border-fg lg:border-l-2 lg:pl-6">
          <span className={clsx("font-display text-[28px] leading-none", goal.gapEur < 0 ? "text-[#c2255c]" : "text-[#0e7c82]")}>
            {goal.gapEur >= 0 ? "+" : "−"}{eur(Math.abs(goal.gapEur))}
          </span>
          <span className="text-[13px] leading-snug">
            {goal.gapEur >= 0 ? "ahead of" : "behind"} the goal&apos;s growth over these {weeks} weeks.{" "}
            {goal.drag ? <>Biggest drag: <b>{goal.drag.label.toLowerCase()}</b> ({eur(goal.drag.euro)}).</> : "No part of the tree fell against last year."}{" "}
            This looks back. <Link href="/strategy" className="font-bold underline decoration-pink decoration-2 underline-offset-4">The scorecard</Link> looks ahead to the end of the goal.
          </span>
        </div>
      </section>

      <section aria-label="Driver tree" className="flex flex-col gap-3 rounded-[18px] border-2 border-fg bg-panel p-6 shadow-[5px_5px_0_#1d1b4b]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[18px] font-bold">Revenue tree · version {artifact.modelVersion} · {scopeName(artifact, scope)}</h2>
            <p className="text-[13px] text-muted">Last {weeks} complete weeks against {compareLabel}. Click a box for its trend, its split by country and a why check.</p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[12px]">
            <span className="flex items-center gap-1.5"><span className="w-7 border-t-[2.5px] border-fg" />Formula part</span>
            <span className="flex items-center gap-1.5"><span className="w-7 border-t-[2.5px] border-dashed border-fg" />Driver</span>
            <span className="flex items-center gap-1.5"><span className="w-7 border-t-[3px] border-pink" />Lever</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border-[1.5px] border-fg bg-pink" />Outside normal range</span>
          </div>
        </div>
        <div className="overflow-x-auto pb-2">
          <div className="relative" style={{ width, height: treeHeight + 8 }}>
            <svg className="pointer-events-none absolute inset-0" width={width} height={treeHeight + 8} aria-hidden>
              {snapshot.boxes
                .filter((b) => b.parent)
                .map((b) => {
                  const p = pos.get(b.parent!)!;
                  const c = pos.get(b.id)!;
                  const x1 = p.x + BOX_W;
                  const y1 = p.y + BOX_H / 2;
                  const x2 = c.x;
                  const y2 = c.y + BOX_H / 2;
                  const mx = x1 + (b.kind === "driver" ? COL_GAP * 0.78 : COL_GAP / 2);
                  return <path key={b.id} d={`M${x1},${y1} H${mx} V${y2} H${x2}`} fill="none" stroke="#1d1b4b" strokeWidth={2.5} strokeDasharray={b.kind === "driver" ? "6 5" : undefined} />;
                })}
              {leverSlots.map(({ lever, nodeId, top }, k) => {
                const p = pos.get(nodeId)!;
                const y1 = p.y + BOX_H / 2;
                const y2 = top + 28;
                const mx = leverX - 14 - (k % 3) * 6;
                return <path key={lever.id} d={`M${p.x + BOX_W},${y1} H${mx} V${y2} H${leverX}`} fill="none" stroke="#ff48b0" strokeWidth={3} />;
              })}
            </svg>
            {snapshot.boxes
              .filter((b) => (children.get(b.id) ?? []).some((c) => c.kind === "part"))
              .map((b) => {
                const p = pos.get(b.id)!;
                return (
                  <span key={`op-${b.id}`} aria-hidden className="absolute flex h-[26px] w-[26px] items-center justify-center rounded-full border-2 border-fg bg-yellow text-[15px] font-bold" style={{ left: p.x + BOX_W + COL_GAP / 2 - 13, top: p.y + BOX_H / 2 - 13 }}>
                    ×
                  </span>
                );
              })}
            {snapshot.boxes.map((b) => {
              const p = pos.get(b.id)!;
              return (
                <div key={b.id} className="absolute" style={{ left: p.x, top: p.y }}>
                  <Box box={b} selected={b.id === box.id} onSelect={() => setSelected(b.id)} sideEffectLabels={b.sideEffectOf.map((id) => leverLabels.get(id) ?? id)} compareLabel={compareLabel} />
                  {b.sideEffectOf.length > 0 && (
                    <span className="absolute left-3 whitespace-nowrap text-[10.5px] font-bold text-[#c2255c]" style={{ top: BOX_H + 2 }}>
                      ↕ side effect of {b.sideEffectOf.map((id) => leverLabels.get(id) ?? id).join(", ").toLowerCase()}
                    </span>
                  )}
                </div>
              );
            })}
            {leverSlots.map(({ lever, top }) => (
              <div key={lever.id} className="absolute" style={{ left: leverX, top, width: LEVER_W, height: LEVER_H }}>
                <LeverCard lever={lever} scope={scope} />
              </div>
            ))}
          </div>
        </div>
        <p className="border-t border-line pt-3 text-[13px] text-muted">
          Bars show each part&apos;s share of its parent&apos;s change; the shares of two parts add up to 100%. Drivers explain a box but are not part of its formula. Ordering customers are counted once per period.
        </p>
      </section>

      {box && (
        <div id="box-detail" className="scroll-mt-6">
          <Detail artifact={artifact} snapshot={snapshot} box={box} model={model} />
        </div>
      )}
    </div>
  );
}
