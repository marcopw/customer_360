/**
 * "Will we make the June goal?" (ADR 0058). Ask reads the goal of the strategy model and runs the same
 * forecast as the scorecard, on the role's own view in DuckDB, so both always give the same figures.
 */
import { eur, num, pct } from "../money";
import type { Role } from "../ontology/types";
import type { ForecastStatus } from "../strategy/forecast";
import { goalFrom, type GoalView } from "../strategy/goal";
import { nodeValue } from "../strategy/measure";
import { addValues, isBase, isDistinct, measureSql, type Counts } from "../strategy/measures";
import { goalPctLabel, type StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { AS_OF_DATE } from "./calendar";
import type { AgentAnswer, AgentDb, TraceStep } from "./types";

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const VERDICT: Record<ForecastStatus, string> = {
  on_track: "Yes, most likely: the whole forecast range clears the goal.",
  at_risk: "Too close to call: the goal falls inside the forecast range.",
  off_track: "Probably not: the whole forecast range falls short of the goal.",
};
const LABEL: Record<ForecastStatus, string> = { on_track: "on track", at_risk: "at risk", off_track: "off track" };

/** The goal's own view, from daily totals in the role's schema. Null when its measure counts distinct customers, which days do not add up to. */
export async function readGoal(db: AgentDb, role: Role, model: StrategyModel, trace: TraceStep[] = [], asOf = AS_OF_DATE): Promise<GoalView | null> {
  const base = model.measures.filter((m) => isBase(m) && !isDistinct(m));
  const sql = `SELECT order_date, ${base.map((m, i) => `${measureSql(m.id, model.measures)} AS m${i}`).join(", ")} FROM ${role}.order_facts GROUP BY 1 ORDER BY 1`;
  const node = model.nodes.find((n) => n.id === model.goal.nodeId);
  if (!node || usesDistinct(model, node.id)) return null;
  trace.push({ step: "SQL", detail: sql });
  const days = (await db.query(sql, {}, role)).map((r) => ({ date: String(r.order_date).slice(0, 10), values: Object.fromEntries(base.map((m, i) => [m.id, Number(r[`m${i}`] ?? 0)])) }));
  const value = (from: string, to: string) => {
    const counts = days.filter((d) => d.date >= from && d.date <= to).reduce<Counts>((c, d) => addValues(c, { weekStart: "", country: "", segment: "", values: d.values }), {});
    return nodeValue(model.goal.nodeId, counts, model);
  };
  return goalFrom({ first: days[0]?.date ?? "9999-12-31", value }, model, asOf);
}

/** Does the node, or anything it is computed from, count distinct customers? */
function usesDistinct(model: StrategyModel, nodeId: string, depth = 0): boolean {
  const n = model.nodes.find((x) => x.id === nodeId);
  if (!n || depth > 8) return false;
  const measure = (id: string, d = 0): boolean => {
    const m = model.measures.find((x) => x.id === id);
    return !!m && d <= 8 && (m.agg === "ratio" ? measure(m.num, d + 1) || measure(m.den, d + 1) : isDistinct(m));
  };
  if (n.binding) return measure(n.binding);
  return !!n.formula && n.formula.children.some((id) => usesDistinct(model, id, depth + 1));
}

export async function runGoal(db: AgentDb, role: Role, trace: TraceStep[], model: StrategyModel = DEFAULT_STRATEGY): Promise<Pick<AgentAnswer, "status" | "text" | "label" | "value" | "unit" | "keyFindings">> {
  const g = await readGoal(db, role, model, trace);
  if (!g) return { status: "abstained", text: "This goal counts distinct customers, which Ask can't add up over days. The scorecard shows it." };
  const unit = model.nodes.find((n) => n.id === g.nodeId)?.unit ?? "count";
  const fmt = (v: number) => (unit === "eur" ? eur(v) : unit === "ratio" ? num(v, 2) : num(v, 0));
  const all = g.scopes[0];
  const goal = `${g.label} ${goalPctLabel(g.targetPct)}`;
  if (g.status === "no_period") return { status: "abstained", text: `The goal (${goal}) has no start date, so there is nothing to measure it against. Set one under Strategy, Setup.` };
  if (g.status === "no_baseline" || !all) return { status: "abstained", text: `The goal (${goal}) runs from ${day(g.start!)} to ${day(g.end)}, and the data does not cover the same dates a year earlier, so it has no target yet.` };
  const aim = `The goal is ${fmt(all.target)} from ${day(g.start!)} to ${day(g.end)}, which is ${goalPctLabel(g.targetPct)} on the same dates a year earlier.`;
  const so = g.through && g.status === "running" ? ` Up to ${day(g.through)} it stands at ${fmt(all.actual)}, where ${fmt(all.targetToDate)} was needed.` : "";
  const f = g.forecast;
  trace.push({ step: "Goal", detail: `${g.status}, target ${Math.round(all.target)}${f ? `, forecast ${Math.round(f.total)} (${Math.round(f.low)} to ${Math.round(f.high)}) → ${f.status}; ${f.replays.length} replays` : ", no forecast"}` });
  const goalFigure = { what: `the goal of ${fmt(all.target)}`, figures: [fmt(all.target)] };
  if (g.status === "ended") {
    const made = all.actual >= all.target;
    return { status: "answered", label: made ? "goal reached" : "goal missed", value: all.actual, unit, text: `${made ? "Yes, the goal was reached" : "No, the goal was missed"}: ${g.label.toLowerCase()} came to ${fmt(all.actual)}. ${aim}`, keyFindings: [goalFigure, { what: `the result of ${fmt(all.actual)}`, figures: [fmt(all.actual)] }] };
  }
  if (!f) return { status: "answered", label: g.status === "not_started" ? "not started" : all.actual >= all.targetToDate ? "ahead so far" : "behind so far", value: all.target, unit, text: `${aim}${so} There is too little history, or the wrong kind of measure, for a forecast that can be checked, so I won't predict the end.`, keyFindings: [goalFigure] };
  const gap = f.total - all.target;
  return {
    status: "answered",
    label: LABEL[f.status],
    // Whole euros and orders: cents would promise more than a forecast knows.
    value: unit === "ratio" ? f.total : Math.round(f.total),
    unit,
    text: `${VERDICT[f.status]} We expect ${fmt(f.total)}, ${fmt(Math.abs(gap))} ${gap < 0 ? "short of" : "above"} the goal, with a range of ${fmt(f.low)} to ${fmt(f.high)}. ${aim}${so} The same method, replayed on ${f.replays.length} earlier periods, was ${pct(f.averageMiss, 1)} off on average and ${pct(f.largestMiss, 1)} at most, which sets the range.`,
    keyFindings: [{ what: `the expected ${fmt(f.total)}`, figures: [fmt(f.total)] }, goalFigure, { what: `the range from ${fmt(f.low)}`, figures: [fmt(f.low)] }],
  };
}
