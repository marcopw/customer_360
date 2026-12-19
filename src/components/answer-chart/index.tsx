"use client";

/**
 * Renders the chart the server chose for an answer (answer.chart). The browser never picks a
 * chart kind: it looks the spec's kind up in this registry, and an unknown kind or spec
 * version falls back to the table. Each kind loads on demand.
 */
import { formatValue } from "@/lib/agent/chart-spec";
import type { AgentAnswer, ChartKind, ChartSpec } from "@/lib/agent/types";
import { pct } from "@/lib/money";
import dynamic from "next/dynamic";
import { type ComponentType, useId, useSyncExternalStore } from "react";
import { Table } from "../ui";

const loading = () => <div className="h-32 w-full animate-pulse rounded-xl bg-panel-2/60" aria-hidden />;
const REGISTRY: Record<ChartKind, ComponentType<{ spec: ChartSpec }>> = {
  ranked_bars: dynamic(() => import("./bars"), { ssr: false, loading }),
  ordered_bars: dynamic(() => import("./bars"), { ssr: false, loading }),
  deviation_dots: dynamic(() => import("./deviation-dots"), { ssr: false, loading }),
  concentration_curve: dynamic(() => import("./concentration-curve"), { ssr: false, loading }),
  part_of_whole: dynamic(() => import("./part-of-whole"), { ssr: false, loading }),
};

export const canRender = (spec?: ChartSpec): spec is ChartSpec => !!spec && spec.specVersion === 1 && spec.kind in REGISTRY;

// ---- the reader's Chart / Table choice, remembered in this browser only ----
export type AnswerView = "chart" | "table";
const KEY = "c360.ask.view";
const listeners = new Set<() => void>();
const read = (): AnswerView => {
  try {
    return localStorage.getItem(KEY) === "table" ? "table" : "chart";
  } catch {
    return "chart";
  }
};
export function useAnswerView(): [AnswerView, (v: AnswerView) => void] {
  const view = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => "chart" as AnswerView,
  );
  const set = (v: AnswerView) => {
    try {
      localStorage.setItem(KEY, v);
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    listeners.forEach((l) => l());
  };
  return [view, set];
}

export function ViewSwitch({ view, onChange }: { view: AnswerView; onChange: (v: AnswerView) => void }) {
  return (
    <div role="group" aria-label="Show this answer as" className="inline-flex rounded-full border-[1.5px] border-fg p-0.5 text-[12px] font-medium">
      {(["chart", "table"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onChange(v)}
          className={`rounded-full px-2.5 py-0.5 ${view === v ? "bg-fg text-paper" : "text-fg hover:bg-yellow"}`}
        >
          {v === "chart" ? "Chart" : "Table"}
        </button>
      ))}
    </div>
  );
}

export function AnswerChart({ spec, describedBy }: { spec: ChartSpec; describedBy?: string }) {
  const Chart = REGISTRY[spec.kind];
  return (
    <figure className="m-0" role="img" aria-label={spec.summary} aria-describedby={describedBy}>
      <figcaption className="mb-2 text-[12.5px] font-bold text-fg">{spec.title}</figcaption>
      <Chart spec={spec} />
      {spec.notes.map((n) => (
        <p key={n} className="mt-1 text-[11.5px] text-faint">
          {n}
        </p>
      ))}
    </figure>
  );
}

/** A text equivalent for answers whose result has no table of its own (Pareto, share of total). */
export function specTable(spec: ChartSpec): { columns: string[]; rows: string[][] } {
  if (spec.kind === "concentration_curve")
    return {
      columns: ["Top share of customers", `Share of ${spec.measure.toLowerCase()}`],
      rows: (spec.points ?? []).filter((_, i) => i % 10 === 0 && i > 0).map((p) => [pct(p.x, 0), pct(p.y)]),
    };
  const total = spec.rows.reduce((s, r) => s + r.value, 0) || 1;
  return {
    columns: ["", spec.measure, ...(spec.kind === "part_of_whole" ? ["Share"] : [])],
    rows: spec.rows.map((r) => [r.label, formatValue(r.value, spec.unit), ...(spec.kind === "part_of_whole" ? [pct(r.value / total)] : [])]),
  };
}

/** Chart and table for one answer, with the switch. Without a chart the caller shows the table as before. */
export function ChartOrTable({ a, table }: { a: AgentAnswer & { chart: ChartSpec }; table: React.ReactNode | null }) {
  const [view, setView] = useAnswerView();
  const id = useId();
  const fallback = specTable(a.chart);
  const tableNode = table ?? <Table dense className="mt-0 max-h-72" columns={fallback.columns} rows={fallback.rows} />;
  return (
    <div className="mt-3">
      <div className="mb-2 flex justify-end">
        <ViewSwitch view={view} onChange={setView} />
      </div>
      {view === "chart" ? <AnswerChart spec={a.chart} /> : null}
      <div id={id} hidden={view === "chart"}>
        {tableNode}
      </div>
    </div>
  );
}
