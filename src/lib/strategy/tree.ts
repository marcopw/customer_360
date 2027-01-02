/**
 * Driver tree data (issue #20, slice 5). Everything the driver tree screen shows is computed
 * here from the strategy model, weekly facts and order facts, so a phase 2 edit of the model
 * re-renders the tree without code changes. The pipeline writes the result as an artifact;
 * the screen does no maths of its own.
 *
 * Rules:
 * - Period values sum counts first and count ordering customers once per period (periodCounts).
 * - Ratio boxes are computed from their counts, never averaged.
 * - Shares of a formula box's change come from the additive product decomposition, so the
 *   shares of the parts sum to 100%. Drivers carry no share.
 * - A box is outside its normal range when its average weekly value in the period lies outside
 *   mean ± 2 standard errors of the 26 weeks before the period.
 */
import type { OrderFact } from "../profile/order-facts";
import { activeDataset, countryCodes, countryName, DATASET, type DatasetConfig, type DatasetCountry } from "../dataset/config";
import type { MeasureFact } from "./measures";
import { isAdditive, nodeValue, periodCounts, sumFacts } from "./measure";
import { buildGoal, type GoalView } from "./goal";
import type { Lever, LeverConstraint, StrategyCountry, StrategyModel, TreeNode } from "./types";
import { STRATEGY_COUNTRIES } from "./types";

export type TreeScope = "All" | StrategyCountry;
export type TreeCompare = "last_year" | "previous";
export const TREE_SCOPES: TreeScope[] = ["All", ...STRATEGY_COUNTRIES];
export const TREE_PERIODS = [4, 8, 13] as const;
export const TREE_COMPARES: TreeCompare[] = ["last_year", "previous"];
/** Country code to the name in the data, from the dataset config. */
export const COUNTRY_NAME: Record<StrategyCountry, string> = Object.fromEntries(DATASET.countries.map((c) => [c.code, c.name]));
const ADJECTIVE: Record<StrategyCountry, string> = { NL: "Dutch", BE: "Belgian", DE: "German" };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const BAND_WEEKS = 26;
const SPARK_WEEKS = 8;
const SERIES_WEEKS = 52;
const FLAT_SHARE = 0.005;

export interface TreeBox {
  id: string;
  label: string;
  unit: TreeNode["unit"];
  /** outcome = the goal node; part = a formula child; driver = a diagnostic driver (dashed). */
  kind: "outcome" | "part" | "driver";
  parent: string | null;
  /** Operator joining this box to its siblings under the parent formula. */
  op: "×" | null;
  depth: number;
  value: number;
  compare: number;
  change: number;
  changePct: number | null;
  /** Share of the parent's change, 0..1 (can be negative or above 1). Null for drivers or a flat parent. */
  share: number | null;
  /** Change expressed in euro of net revenue (outcome and formula parts only). */
  euroEffect: number | null;
  flag: "high" | "low" | null;
  band: { mean: number; low: number; high: number; periodMean: number } | null;
  spark: number[];
  sparkCompare: number[];
  planned: boolean;
  sideEffectOf: string[];
}

export interface TreeGoal {
  label: string;
  nodeId: string;
  targetPct: number;
  actual: number;
  lastYear: number;
  target: number;
  growthPct: number | null;
  /** Share of the target growth reached, 1 = on target. */
  progress: number | null;
  gapEur: number;
  drag: { nodeId: string; label: string; euro: number } | null;
}

export interface TreeSnapshot {
  scope: TreeScope;
  weeks: number;
  compare: TreeCompare;
  from: string;
  to: string;
  compareFrom: string;
  compareTo: string;
  boxes: TreeBox[];
  goal: TreeGoal;
  /** The why question for this period and scope, per node, in words the agent plans. */
  why: Record<string, string>;
}

export interface NodeSeries {
  nodeId: string;
  scope: TreeScope;
  weeks: string[];
  values: number[];
  lastYear: (number | null)[];
  bandLow: (number | null)[];
  bandHigh: (number | null)[];
}

export interface CountrySplit {
  nodeId: string;
  weeks: number;
  compare: TreeCompare;
  rows: { country: StrategyCountry; value: number; compare: number; change: number; share: number | null }[];
}

export interface TreeEvent {
  id: string;
  name: string;
  kind: string;
  country: StrategyCountry | null;
  start: string;
  end: string;
}

export interface LeverView {
  id: string;
  label: string;
  nodeId: string;
  actionType: Lever["actionType"];
  sideEffects: Lever["sideEffects"];
  costModel: string;
  owner: string;
  roles: Lever["scope"]["roles"];
  countries: { country: StrategyCountry; status: "live" | "paused" | "not available"; constraint: LeverConstraint | null }[];
  evidence: { grade: string; question: string; text: string } | null;
}

export interface TreeArtifact {
  modelId: string;
  modelVersion: string;
  asOf: string;
  lastWeek: string;
  periods: number[];
  snapshots: TreeSnapshot[];
  series: NodeSeries[];
  splits: CountrySplit[];
  events: TreeEvent[];
  levers: LeverView[];
  /** The goal over its own period, per country. */
  goal: GoalView;
  /** Countries of the dataset the tree was built from: the screen's country buttons. */
  countries: DatasetCountry[];
  /** The dataset the tree was built from. The live why check runs only on the app's own dataset. */
  dataset: { id: string; label: string };
}

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const weekEnd = (w: string) => addDays(w, 6);

/** Monday weeks in the facts whose Sunday is on or before as-of: complete weeks only. */
export function completeWeeks(facts: MeasureFact[], asOf: string): string[] {
  return [...new Set(facts.map((f) => f.weekStart))].filter((w) => weekEnd(w) <= asOf).sort();
}

const pct = (now: number, was: number) => (was === 0 ? null : (now - was) / Math.abs(was));

function scopeFilter(scope: TreeScope, ds: DatasetConfig) {
  const name = scope === "All" ? null : countryName(scope, ds);
  return (f: MeasureFact) => !name || f.country === name;
}

const weekIndex = new WeakMap<MeasureFact[], Map<string, MeasureFact[]>>();

/** Facts grouped by week, built once per facts array. */
function factsOfWeek(facts: MeasureFact[], week: string): MeasureFact[] {
  let index = weekIndex.get(facts);
  if (!index) {
    index = new Map();
    for (const f of facts) index.set(f.weekStart, [...(index.get(f.weekStart) ?? []), f]);
    weekIndex.set(facts, index);
  }
  return index.get(week) ?? [];
}

function weekValue(facts: MeasureFact[], nodeId: string, week: string, scope: TreeScope, model: StrategyModel, ds: DatasetConfig = activeDataset()) {
  return nodeValue(nodeId, sumFacts(factsOfWeek(facts, week), scopeFilter(scope, ds)), model);
}

function periodValue(facts: MeasureFact[], orders: OrderFact[], nodeId: string, from: string, to: string, scope: TreeScope, model: StrategyModel, ds: DatasetConfig = activeDataset()) {
  const country = scope === "All" ? undefined : countryName(scope, ds);
  return nodeValue(nodeId, periodCounts(facts, orders, from, to, country, undefined, model), model);
}

/** True when the node has data: a binding, or a ratio of computable nodes. */
export function computable(node: TreeNode, model: StrategyModel): boolean {
  if (node.binding) return true;
  if (node.formula?.op === "ratio") return node.formula.children.every((id) => {
    const child = model.nodes.find((n) => n.id === id);
    return !!child && computable(child, model);
  });
  return false;
}

/** Tree layout from the model: the goal node, its non-ratio formula parts, then drivers. */
export function treeOrder(model: StrategyModel): { id: string; parent: string | null; kind: TreeBox["kind"]; depth: number }[] {
  const out: { id: string; parent: string | null; kind: TreeBox["kind"]; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (id: string, parent: string | null, kind: TreeBox["kind"], depth: number) => {
    if (seen.has(id)) return;
    const node = model.nodes.find((n) => n.id === id);
    if (!node) return;
    seen.add(id);
    out.push({ id, parent, kind, depth });
    if (node.formula && node.formula.op === "product") for (const child of node.formula.children) walk(child, id, "part", depth + 1);
    for (const driver of model.nodes.filter((n) => n.driverOf === id)) walk(driver.id, id, "driver", depth + 1);
  };
  walk(model.goal.nodeId, null, "outcome", 0);
  return out;
}

function band(facts: MeasureFact[], nodeId: string, periodWeeks: string[], before: string[], scope: TreeScope, model: StrategyModel, ds: DatasetConfig) {
  const base = before.map((w) => weekValue(facts, nodeId, w, scope, model, ds));
  const now = periodWeeks.map((w) => weekValue(facts, nodeId, w, scope, model, ds));
  if (base.length < 8 || now.length === 0) return null;
  const mean = base.reduce((s, v) => s + v, 0) / base.length;
  const sd = Math.sqrt(base.reduce((s, v) => s + (v - mean) ** 2, 0) / (base.length - 1));
  const se = sd / Math.sqrt(now.length);
  const periodMean = now.reduce((s, v) => s + v, 0) / now.length;
  return { mean, low: mean - 2 * se, high: mean + 2 * se, periodMean };
}

/** Months covered by the window, as an agreed period the why playbook plans ("october to november"). */
export function monthPhrase(from: string, to: string): string {
  const a = Number(from.slice(5, 7)) - 1;
  const b = Number(to.slice(5, 7)) - 1;
  if (from.slice(0, 4) !== to.slice(0, 4)) return MONTHS[b];
  return a === b ? MONTHS[a] : `${MONTHS[a]} to ${MONTHS[b]}`;
}

export function whyQuestion(node: TreeNode, scope: TreeScope, from: string, to: string): string {
  const who = scope === "All" ? "" : `${ADJECTIVE[scope]} `;
  return `Why did ${who}${node.label.toLowerCase()} change in ${monthPhrase(from, to)}?`;
}

export function buildSnapshot(facts: MeasureFact[], orders: OrderFact[], model: StrategyModel, opts: { scope: TreeScope; weeks: number; compare: TreeCompare; asOf: string; dataset?: DatasetConfig }, lastYearBoxes?: TreeBox[]): TreeSnapshot {
  const ds = opts.dataset ?? activeDataset();
  const all = completeWeeks(facts, opts.asOf);
  const periodWeeks = all.slice(-opts.weeks);
  const from = periodWeeks[0];
  const to = weekEnd(periodWeeks[periodWeeks.length - 1]);
  const compareWeeks = opts.compare === "last_year" ? periodWeeks.map((w) => addDays(w, -364)) : all.slice(-2 * opts.weeks, -opts.weeks);
  const compareFrom = compareWeeks[0];
  const compareTo = weekEnd(compareWeeks[compareWeeks.length - 1]);
  const before = all.filter((w) => w < from).slice(-BAND_WEEKS);
  const sparkWeeks = all.slice(-SPARK_WEEKS);
  const order = treeOrder(model);
  const sideEffects = new Map<string, string[]>();
  for (const l of model.levers) for (const s of l.sideEffects) sideEffects.set(s.nodeId, [...(sideEffects.get(s.nodeId) ?? []), l.id]);

  const boxes: TreeBox[] = order.map(({ id, parent, kind, depth }) => {
    const node = model.nodes.find((n) => n.id === id)!;
    const planned = !computable(node, model);
    const value = planned ? 0 : periodValue(facts, orders, id, from, to, opts.scope, model, ds);
    const compare = planned ? 0 : periodValue(facts, orders, id, compareFrom, compareTo, opts.scope, model, ds);
    const b = planned ? null : band(facts, id, periodWeeks, before, opts.scope, model, ds);
    return {
      id,
      label: node.label,
      unit: node.unit,
      kind,
      parent,
      op: kind === "part" ? "×" : null,
      depth,
      value,
      compare,
      change: value - compare,
      changePct: pct(value, compare),
      share: null,
      euroEffect: null,
      flag: b ? (b.periodMean > b.high ? "high" : b.periodMean < b.low ? "low" : null) : null,
      band: b,
      spark: planned ? [] : sparkWeeks.map((w) => weekValue(facts, id, w, opts.scope, model, ds)),
      sparkCompare: planned ? [] : sparkWeeks.map((w) => weekValue(facts, id, addDays(w, -364), opts.scope, model, ds)),
      planned,
      sideEffectOf: sideEffects.get(id) ?? [],
    };
  });

  // Additive product decomposition: part a = (a1 - a0) × b0, part b = a1 × (b1 - b0).
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const root = byId.get(model.goal.nodeId);
  if (root) root.euroEffect = root.change;
  for (const { id } of order) {
    const node = model.nodes.find((n) => n.id === id)!;
    const parent = byId.get(id)!;
    if (node.formula?.op !== "product" || node.formula.children.length !== 2) continue;
    const [a, b] = node.formula.children.map((c) => byId.get(c));
    if (!a || !b || a.planned || b.planned) continue;
    const parts = [(a.value - a.compare) * b.compare, a.value * (b.value - b.compare)];
    const flat = Math.abs(parent.change) < FLAT_SHARE * Math.abs(parent.compare) || parent.change === 0;
    [a, b].forEach((child, i) => {
      child.share = flat ? null : parts[i] / parent.change;
      child.euroEffect = parent.euroEffect == null || child.share == null ? null : parent.euroEffect * child.share;
    });
  }

  const rootBox = root!;
  const targetPct = model.goal.target.value;
  let lastYear = rootBox.compare;
  if (opts.compare !== "last_year") {
    const ly = periodWeeks.map((w) => addDays(w, -364));
    lastYear = periodValue(facts, orders, rootBox.id, ly[0], weekEnd(ly[ly.length - 1]), opts.scope, model, ds);
  }
  const target = lastYear * (1 + targetPct);
  const growthPct = pct(rootBox.value, lastYear);
  const lyBoxes = opts.compare === "last_year" ? boxes : (lastYearBoxes ?? buildSnapshot(facts, orders, model, { ...opts, compare: "last_year" }).boxes);
  const drag = lyBoxes.filter((b) => b.kind === "part" && b.euroEffect != null && b.euroEffect < 0).sort((x, y) => x.euroEffect! - y.euroEffect!)[0];

  const why: Record<string, string> = {};
  for (const b of boxes) if (!b.planned) why[b.id] = whyQuestion(model.nodes.find((n) => n.id === b.id)!, opts.scope, from, opts.asOf);

  return {
    scope: opts.scope,
    weeks: opts.weeks,
    compare: opts.compare,
    from,
    to,
    compareFrom,
    compareTo,
    boxes,
    goal: {
      label: model.goal.label,
      nodeId: model.goal.nodeId,
      targetPct,
      actual: rootBox.value,
      lastYear,
      target,
      growthPct,
      progress: growthPct == null ? null : growthPct / targetPct,
      gapEur: rootBox.value - target,
      drag: drag ? { nodeId: drag.id, label: drag.label, euro: drag.euroEffect! } : null,
    },
    why,
  };
}

export function buildSeries(facts: MeasureFact[], model: StrategyModel, nodeId: string, scope: TreeScope, asOf: string, ds: DatasetConfig = activeDataset()): NodeSeries {
  const all = completeWeeks(facts, asOf);
  const weeks = all.slice(-SERIES_WEEKS);
  const known = new Set(all);
  const values = weeks.map((w) => weekValue(facts, nodeId, w, scope, model, ds));
  const lastYear = weeks.map((w) => (known.has(addDays(w, -364)) ? weekValue(facts, nodeId, addDays(w, -364), scope, model, ds) : null));
  const bandLow: (number | null)[] = [];
  const bandHigh: (number | null)[] = [];
  for (const w of weeks) {
    const trail = all.filter((x) => x < w).slice(-8).map((x) => weekValue(facts, nodeId, x, scope, model, ds));
    if (trail.length < 4) {
      bandLow.push(null);
      bandHigh.push(null);
      continue;
    }
    const mean = trail.reduce((s, v) => s + v, 0) / trail.length;
    const sd = Math.sqrt(trail.reduce((s, v) => s + (v - mean) ** 2, 0) / (trail.length - 1));
    bandLow.push(mean - 2 * sd);
    bandHigh.push(mean + 2 * sd);
  }
  return { nodeId, scope, weeks, values, lastYear, bandLow, bandHigh };
}

/** Country split of one box, read from the per-country snapshots. */
export function buildSplit(snapshots: TreeSnapshot[], model: StrategyModel, nodeId: string, weeks: number, compare: TreeCompare, ds: DatasetConfig = activeDataset()): CountrySplit {
  const node = model.nodes.find((n) => n.id === nodeId)!;
  // Counts add up across countries; ratios and averages do not, so they get no share.
  const additive = isAdditive(node.id, model);
  const rows = countryCodes(ds).map((country) => {
    const box = snapshots.find((s) => s.scope === country && s.weeks === weeks && s.compare === compare)?.boxes.find((b) => b.id === nodeId);
    return { country, value: box?.value ?? 0, compare: box?.compare ?? 0, change: box?.change ?? 0, share: null as number | null };
  });
  const total = rows.reduce((sum, r) => sum + r.change, 0);
  if (additive && total !== 0) for (const r of rows) r.share = r.change / total;
  return { nodeId, weeks, compare, rows };
}

export function leverViews(model: StrategyModel, events: TreeEvent[], asOf: string, ds: DatasetConfig = activeDataset()): LeverView[] {
  return model.levers.map((l) => ({
    id: l.id,
    label: l.label,
    nodeId: l.nodeId,
    actionType: l.actionType,
    sideEffects: l.sideEffects,
    costModel: l.costModel,
    owner: l.owner,
    roles: l.scope.roles,
    countries: countryCodes(ds).map((country) => {
      if (!l.scope.countries.includes(country)) return { country, status: "not available" as const, constraint: null };
      const paused = events.some((e) => (l.eventIds ?? []).includes(e.id) && e.kind === "programme_pause" && e.country === country && e.start <= asOf && e.end >= asOf);
      return { country, status: paused ? ("paused" as const) : ("live" as const), constraint: l.scope.constraintsByCountry[country] ?? null };
    }),
    evidence: null,
  }));
}

export function buildTreeArtifact(facts: MeasureFact[], orders: OrderFact[], model: StrategyModel, calendar: { event_id: string; name: string; kind: string; country: string | null; start_date: string; end_date: string }[], asOf: string, dataset: DatasetConfig = activeDataset()): TreeArtifact {
  const events: TreeEvent[] = calendar.map((e) => ({ id: e.event_id, name: e.name, kind: e.kind, country: (e.country as StrategyCountry | null) ?? null, start: e.start_date.slice(0, 10), end: e.end_date.slice(0, 10) }));
  const snapshots: TreeSnapshot[] = [];
  const scopes: TreeScope[] = ["All", ...countryCodes(dataset)];
  for (const scope of scopes)
    for (const weeks of TREE_PERIODS) {
      const ly = buildSnapshot(facts, orders, model, { scope, weeks, compare: "last_year", asOf, dataset });
      snapshots.push(ly, buildSnapshot(facts, orders, model, { scope, weeks, compare: "previous", asOf, dataset }, ly.boxes));
    }
  const ids = treeOrder(model).map((o) => o.id).filter((id) => computable(model.nodes.find((n) => n.id === id)!, model));
  const series: NodeSeries[] = [];
  for (const scope of scopes) for (const id of ids) series.push(buildSeries(facts, model, id, scope, asOf, dataset));
  const splits: CountrySplit[] = [];
  for (const weeks of TREE_PERIODS) for (const compare of TREE_COMPARES) for (const id of ids) splits.push(buildSplit(snapshots, model, id, weeks, compare, dataset));
  const all = completeWeeks(facts, asOf);
  return {
    modelId: model.id,
    modelVersion: model.version,
    asOf,
    lastWeek: all[all.length - 1],
    periods: [...TREE_PERIODS],
    snapshots,
    series,
    splits,
    events,
    levers: leverViews(model, events, asOf, dataset),
    goal: buildGoal(orders, model, asOf, dataset),
    countries: dataset.countries,
    dataset: { id: dataset.id, label: dataset.label },
  };
}

/** Evidence question for a lever: its node, its event's country and the months after the event starts. */
export function leverEvidenceQuestion(model: StrategyModel, lever: Lever, events: TreeEvent[], asOf: string): string | null {
  // The most recent past use of the lever is the one its evidence describes.
  const event = events.filter((e) => (lever.eventIds ?? []).includes(e.id) && e.country && e.start <= asOf).sort((a, b) => b.start.localeCompare(a.start))[0];
  const node = model.nodes.find((n) => n.id === lever.nodeId);
  if (!event || !node || !event.country) return null;
  const start = event.start < asOf ? event.start : asOf;
  const from = start.slice(8) > "25" ? `${addDays(start, 10).slice(0, 7)}-01` : `${start.slice(0, 7)}-01`;
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 2);
  end.setUTCDate(0);
  const to = end.toISOString().slice(0, 10) > asOf ? asOf : end.toISOString().slice(0, 10);
  return whyQuestion(node, event.country, from, to);
}
