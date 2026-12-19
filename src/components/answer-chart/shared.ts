import type { ChartSpec } from "@/lib/agent/types";
import { formatValue } from "@/lib/agent/chart-spec";
import { INK, SERIES } from "../charts";

/** One series colour for every mark; the accent only for highlighted marks; muted ink for context. */
export const BASE = SERIES[2];
export const ACCENT = SERIES[0];
export const MUTED = INK.faint;

export const fmtFor = (spec: ChartSpec) => (v: number) => formatValue(v, spec.unit);

export function markColor(spec: ChartSpec, row: ChartSpec["rows"][number]): { fill: string; opacity: number } {
  if (row.muted) return { fill: MUTED, opacity: 0.45 };
  if (spec.highlight?.length) return spec.highlight.includes(row.key) ? { fill: ACCENT, opacity: 1 } : { fill: BASE, opacity: spec.kind === "deviation_dots" ? 1 : 0.55 };
  return { fill: BASE, opacity: 1 };
}

export const customers = (n?: number) => (n === undefined ? "" : `${n.toLocaleString("nl-NL")} customers`);
