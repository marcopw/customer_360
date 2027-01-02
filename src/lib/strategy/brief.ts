/**
 * Weekly brief (issue #20, slice 6). Exceptions only, at most three: data-quality gaps in the
 * last complete week first, then boxes whose last-week value is outside the detect range
 * (trailing 8 weeks, mean ± 2 sd; ADR 0018). Per box the whole company wins over a country
 * when both are outside, and the country with the largest deviation is named.
 */
import type { SourceDailyVolume } from "../data/causal";
import type { MeasureFact } from "./measures";
import { detectNode } from "./measure";
import { activeDataset, countryCodes, countryName, type DatasetConfig } from "../dataset/config";
import { completeWeeks, computable, treeOrder, type TreeScope } from "./tree";
import type { StrategyCountry, StrategyModel, TreeNode } from "./types";

import type { GoalView } from "./goal";
import type { LearnedItem } from "./learned";

export const BRIEF_MAX = 3;

export interface BriefItem {
  kind: "metric" | "data_quality";
  nodeId: string | null;
  label: string;
  unit: TreeNode["unit"] | null;
  scope: TreeScope;
  value: number;
  low: number;
  high: number;
  /** Deviation from the trailing mean in standard deviations. */
  z: number;
  direction: "above" | "below";
  /** Countries that are outside the range too, for a whole-company item. */
  alsoIn: StrategyCountry[];
  /** Days with no feed rows, for a data-quality item. */
  gapDays?: string[];
}

export interface WeeklyBrief {
  week: string;
  weekEnd: string;
  checks: number;
  outside: number;
  items: BriefItem[];
  /** Campaigns that reached their review date in the last four weeks (slice 4.5). Added at build time. */
  learned?: LearnedItem[];
  /** The goal and its forecast (ADR 0058). Added at build time, from the same view as the scorecard. */
  goal?: GoalView;
}

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

export function buildWeeklyBrief(facts: MeasureFact[], model: StrategyModel, asOf: string, volume: SourceDailyVolume[] = [], dataset: DatasetConfig = activeDataset()): WeeklyBrief {
  const week = completeWeeks(facts, asOf).at(-1)!;
  const weekEnd = addDays(week, 6);
  const items: BriefItem[] = [];
  const gaps = volume.filter((v) => v.loadDate >= week && v.loadDate <= weekEnd && v.rows === 0).map((v) => v.loadDate);
  if (gaps.length) items.push({ kind: "data_quality", nodeId: null, label: "Shop order feed", unit: null, scope: "All", value: 0, low: 0, high: 0, z: 0, direction: "below", alsoIn: [], gapDays: gaps });

  const ids = treeOrder(model).map((o) => o.id).filter((id) => computable(model.nodes.find((n) => n.id === id)!, model));
  let checks = 0;
  const metric: BriefItem[] = [];
  for (const id of ids) {
    const node = model.nodes.find((n) => n.id === id)!;
    const results = (["All", ...countryCodes(dataset)] as TreeScope[]).map((scope) => {
      checks++;
      const d = detectNode(facts, id, week, weekEnd, scope === "All" ? undefined : countryName(scope, dataset), 2, model);
      return { scope, d, z: d && d.sd > 0 ? (d.value - d.mean) / d.sd : 0 };
    });
    const out = results.filter((r) => r.d?.outside);
    if (out.length === 0) continue;
    const all = out.find((r) => r.scope === "All");
    const pick = all ?? out.sort((a, b) => Math.abs(b.z) - Math.abs(a.z))[0];
    const countries = out.filter((r) => r.scope !== "All").sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).map((r) => r.scope as StrategyCountry);
    metric.push({
      kind: "metric",
      nodeId: id,
      label: node.label,
      unit: node.unit,
      scope: pick.scope,
      value: pick.d!.value,
      low: pick.d!.low,
      high: pick.d!.high,
      z: pick.z,
      direction: pick.d!.value > pick.d!.high ? "above" : "below",
      alsoIn: pick.scope === "All" ? countries : [],
    });
  }
  metric.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
  const outside = metric.length + (gaps.length ? 1 : 0);
  return { week, weekEnd, checks, outside, items: [...items, ...metric].slice(0, BRIEF_MAX) };
}
