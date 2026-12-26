/**
 * The headroom operator (issue #30, slice 2.2): how much revenue a country could gain on each
 * rate driver if it reached a benchmark, with the other drivers held fixed. Every value comes
 * from compiled SQL over the role's views (compileWindow); benchmarks come from the dataset's
 * benchmark file (benchmarks/<dataset>.json), each with its source.
 */
import KESTREL_BENCHMARKS from "../../../benchmarks/kestrel.json";
import { activeDataset, countryCode, kindNodes } from "../dataset/config";
import type { Role } from "../ontology/types";
import type { BenchmarkFile } from "../strategy/benchmarks";
import { isAdditive } from "../strategy/measure";
import type { StrategyModel, TreeNode } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { compileCalendar } from "./refute-sql";
import { compileWindow } from "./strategy-sql";
import type { AgentAnswer, AgentDb, Plan, TraceStep } from "./types";

const addMonths = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCMonth(t.getUTCMonth() + n);
  return t.toISOString().slice(0, 10);
};

const FILES: Record<string, BenchmarkFile> = { kestrel: KESTREL_BENCHMARKS as BenchmarkFile };

/** The active dataset's benchmarks. A dataset without a file gets the best-country benchmark on every rate node. */
export function benchmarkFile(model: StrategyModel = DEFAULT_STRATEGY): BenchmarkFile {
  const ds = activeDataset();
  return (
    FILES[ds.id] ?? {
      dataset: ds.id,
      benchmarks: [{ id: "best-country", kind: "internal_best", label: "Best country in the same period", nodes: model.nodes.filter((n) => !isAdditive(n.id, model)).map((n) => n.id), source: { name: "Computed from the data for the period asked", date: "live" } }],
    }
  );
}

export interface HeadroomRow {
  country: string;
  nodeId: string;
  label: string;
  value: number;
  benchmark: number;
  benchmarkLabel: string;
  source: string;
  /** Euro gain on the goal node if the country reached the benchmark, other drivers fixed. 0 when the country is ahead. */
  euro: number;
  /** A driver explains a formula part; its euro overlaps that part, so it is left out of the total. */
  overlaps: string | null;
}

/** The goal node's product path: nodes whose ratio change scales the goal one to one. */
function onProductPath(model: StrategyModel, nodeId: string): boolean {
  const goal = model.nodes.find((n) => n.id === model.goal.nodeId);
  const walk = (n: TreeNode | undefined): boolean => {
    if (!n) return false;
    if (n.id === nodeId) return true;
    if (n.formula?.op !== "product") return false;
    return n.formula.children.some((c) => walk(model.nodes.find((x) => x.id === c)));
  };
  return walk(goal);
}

/** "in the last 90 days", "in january to june". */
const inPeriod = (label: string) => (/^last /.test(label) ? `in the ${label}` : /^(this|year)/.test(label) ? label : `in ${label}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const possessive = (s: string) => (s.endsWith("s") ? `${s}'` : `${s}'s`);

const fmt = (n: TreeNode, v: number) => (n.unit === "eur" ? `€ ${v.toFixed(2)}` : v.toFixed(2));
const eur = (v: number) => `€ ${Math.round(v).toLocaleString("en-GB")}`;

export async function runHeadroom(db: AgentDb, role: Role, plan: Plan, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "value" | "groups" | "unit">> {
  const period = plan.period!;
  const ds = activeDataset();
  const file = benchmarkFile(model);
  const cache = new Map<string, number>();
  const value = async (nodeId: string, country: string) => {
    const key = `${nodeId}|${country}`;
    if (!cache.has(key)) {
      const q = compileWindow(role, nodeId, period.from, period.to, country, model);
      trace.push({ step: "SQL", detail: q.sql.replace(/\n/g, " ") });
      cache.set(key, Number((await db.query(q.sql, q.params, role))[0]?.value ?? 0));
    }
    return cache.get(key)!;
  };
  const sentence = (name: string) => {
    const c = ds.countries.find((x) => x.name === name);
    return c?.inSentence ?? name;
  };

  // A peer whose figure was moved by its own calendar event (a price change, a campaign) is a benchmark with a caveat.
  const cal = compileCalendar(role);
  const events = (await db.query(cal.sql, cal.params, role)).map((e) => ({ name: String(e.name), kind: String(e.kind), country: e.country ? String(e.country) : null, start: String(e.start_date).slice(0, 10), end: String(e.end_date).slice(0, 10) }));
  const caveat = (peer: string, nodeId: string) => {
    const code = countryCode(peer, ds);
    const hit = events.find((e) => e.country === code && e.start <= period.to && e.end >= addMonths(period.from, -6) && kindNodes(e.kind).includes(nodeId));
    return hit ? `; ${sentence(peer)}'s figure includes ${hit.name} from ${hit.start}` : "";
  };

  // Which countries to size, and against what: a named pair is compared both ways; one country is compared with the benchmarks.
  const targets = plan.benchmarkCountry ? [plan.country!, plan.benchmarkCountry] : [plan.country!];
  const rows: HeadroomRow[] = [];
  for (const country of targets) {
    const other = plan.benchmarkCountry ? targets.find((t) => t !== country)! : null;
    const goal = await value(model.goal.nodeId, country);
    const code = countryCode(country, ds) ?? country;
    const nodes = new Map<string, { benchmark: number; label: string; source: string }>();
    for (const b of file.benchmarks) {
      const ids = b.kind === "internal_best" ? b.nodes : b.countries.includes(code) ? [b.nodeId] : [];
      for (const nodeId of ids) {
        if (plan.node && plan.node !== nodeId) continue;
        let bench: { benchmark: number; label: string; source: string } | null = null;
        if (b.kind === "internal_best") {
          const peers = other ? [other] : ds.countries.map((c) => c.name).filter((n) => n !== country);
          for (const p of peers) {
            const v = await value(nodeId, p);
            if (!bench || v > bench.benchmark) bench = { benchmark: v, label: sentence(p), source: `${sentence(p)}, same period${caveat(p, nodeId)}` };
          }
        } else if (!other) bench = { benchmark: b.value, label: b.label, source: `${b.source.name} (${b.source.date})` };
        if (bench && (!nodes.has(nodeId) || bench.benchmark > nodes.get(nodeId)!.benchmark)) nodes.set(nodeId, bench);
      }
    }
    for (const [nodeId, bench] of nodes) {
      const node = model.nodes.find((n) => n.id === nodeId)!;
      const v = await value(nodeId, country);
      const multiplicative = onProductPath(model, nodeId);
      const overlaps = multiplicative || plan.node ? null : node.driverOf;
      const euro = v > 0 && bench.benchmark > v && (multiplicative || node.driverOf) ? goal * (bench.benchmark / v - 1) : 0;
      rows.push({ country, nodeId, label: node.label, value: v, benchmark: bench.benchmark, benchmarkLabel: bench.label, source: bench.source, euro, overlaps });
    }
  }
  rows.sort((a, b) => (a.overlaps ? 1 : 0) - (b.overlaps ? 1 : 0) || b.euro - a.euro);
  const top = rows.find((r) => r.euro > 0 && !r.overlaps);
  const scope = plan.benchmarkCountry ? `${sentence(plan.country!)} and ${sentence(plan.benchmarkCountry)}` : sentence(plan.country!);
  if (!top) {
    const what = plan.node ? `${model.nodes.find((n) => n.id === plan.node)?.label.toLowerCase()} is` : "every rate driver is";
    return { status: "answered", text: `${cap(scope)}: ${what} level with or ahead of its benchmarks ${inPeriod(period.label)}, so there is no headroom to size.`, label: "none", value: 0, groups: [], unit: "EUR" };
  }
  const lines = rows
    .filter((r) => r.euro > 0)
    .map((r) => `${sentence(r.country)} ${r.label.toLowerCase()} ${fmt(model.nodes.find((n) => n.id === r.nodeId)!, r.value)} against ${fmt(model.nodes.find((n) => n.id === r.nodeId)!, r.benchmark)} (${r.source}): ${eur(r.euro)}${r.overlaps ? `, part of ${model.nodes.find((n) => n.id === r.overlaps)?.label.toLowerCase()}` : ""}`);
  const aheadBy = new Map<string, string[]>();
  for (const r of rows.filter((x) => x.euro === 0)) aheadBy.set(r.country, [...(aheadBy.get(r.country) ?? []), r.label.toLowerCase()]);
  const ahead = [...aheadBy].map(([c, labels]) => `${cap(sentence(c))} is level or ahead on ${labels.join(", ")}`);
  const total = rows.filter((r) => !r.overlaps && r.country === top.country).reduce((s, r) => s + r.euro, 0);
  const text =
    `The biggest growth opportunity is ${possessive(sentence(top.country))} ${top.label.toLowerCase()}: about ${eur(top.euro)} ${inPeriod(period.label)} if it reached ${top.benchmarkLabel} (${fmt(model.nodes.find((n) => n.id === top.nodeId)!, top.benchmark)} against ${fmt(model.nodes.find((n) => n.id === top.nodeId)!, top.value)}), with the other drivers held fixed. ` +
    `${cap(lines.join("; "))}.${ahead.length ? ` ${ahead.join("; ")}.` : ""} ` +
    `Together the formula parts are worth about ${eur(total)} for ${sentence(top.country)}. These are estimates on the tree's formula, not forecasts: they assume the gap can close without moving the other drivers.`;
  return {
    status: "answered",
    text,
    label: top.label,
    value: top.euro,
    unit: "EUR",
    groups: rows.map((r) => ({ key: `${r.country} · ${r.label}`, value: Math.round(r.euro * 100) / 100, label: `${sentence(r.country)} · ${r.label}${r.overlaps ? " (part of a formula box)" : ""}` })),
  };
}
