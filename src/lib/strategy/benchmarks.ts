/**
 * Benchmarks (issue #30, slice 2.1): what a driver could be, so headroom can be sized. They
 * live in a config file per dataset (benchmarks/<dataset>.json), never in code, and every
 * figure carries its source and date. Three kinds:
 * - internal_best: the best country's value for the same period, computed from the data.
 * - target: a figure from the company's own plan.
 * - external: a market figure. Refused without a named source and a date.
 */
import type { StrategyModel } from "./types";
import { isAdditive } from "./measure";

export interface BenchmarkSource {
  name: string;
  /** ISO date the figure was published or decided, or "live" for figures computed from the data. */
  date: string;
  url?: string;
}

export type Benchmark =
  | { id: string; kind: "internal_best"; label: string; nodes: string[]; source: BenchmarkSource }
  | { id: string; kind: "target" | "external"; label: string; nodeId: string; value: number; countries: string[]; source: BenchmarkSource };

export interface BenchmarkFile {
  dataset: string;
  benchmarks: Benchmark[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Problems that make a benchmark unusable. The eval gate fails on any for the shipped file. */
export function validateBenchmarks(file: BenchmarkFile, model: StrategyModel, countries: string[]): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  const node = (id: string) => model.nodes.find((n) => n.id === id);
  for (const b of file.benchmarks) {
    if (ids.has(b.id)) issues.push(`duplicate benchmark id ${b.id}`);
    ids.add(b.id);
    if (!b.source?.name?.trim()) issues.push(`benchmark ${b.id} has no source`);
    if (b.kind === "internal_best") {
      if (b.source?.date !== "live") issues.push(`benchmark ${b.id} is computed from the data, so its date must be "live"`);
      for (const n of b.nodes) {
        if (!node(n)) issues.push(`benchmark ${b.id} names missing node ${n}`);
        else if (isAdditive(n, model)) issues.push(`benchmark ${b.id}: ${n} is a count or a sum, which grows with country size; compare a rate instead`);
      }
      continue;
    }
    if (!ISO.test(b.source?.date ?? "")) issues.push(`benchmark ${b.id} needs the date of its source (YYYY-MM-DD)`);
    if (b.kind === "external" && !b.source?.url) issues.push(`external benchmark ${b.id} needs a link to its source`);
    if (!node(b.nodeId)) issues.push(`benchmark ${b.id} names missing node ${b.nodeId}`);
    if (!Number.isFinite(b.value) || b.value <= 0) issues.push(`benchmark ${b.id} needs a positive value`);
    for (const c of b.countries) if (!countries.includes(c)) issues.push(`benchmark ${b.id} names unknown country ${c}`);
  }
  return issues;
}

/** Benchmarks that apply to a node in a country. */
export function benchmarksFor(file: BenchmarkFile, nodeId: string, country: string): Benchmark[] {
  return file.benchmarks.filter((b) => (b.kind === "internal_best" ? b.nodes.includes(nodeId) : b.nodeId === nodeId && b.countries.includes(country)));
}
