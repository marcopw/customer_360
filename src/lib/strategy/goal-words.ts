/** How every screen words the goal, so the scorecard and the weekly brief say the same. */
import type { ForecastStatus } from "./forecast";
import type { GoalView } from "./goal";

export const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export const STATUS: Record<ForecastStatus, { label: string; tone: "good" | "warn" | "bad"; why: string }> = {
  on_track: { label: "On track", tone: "good", why: "the whole range clears the goal" },
  at_risk: { label: "At risk", tone: "warn", why: "the goal falls inside the range" },
  off_track: { label: "Off track", tone: "bad", why: "the whole range falls short of the goal" },
};

export function goalHeadline(g: GoalView): string {
  const all = g.scopes[0];
  if (g.status === "no_period") return "The goal needs a start date";
  if (g.status === "no_baseline" || !all) return "No baseline for this goal yet";
  const end = g.forecast && new Date(`${g.end}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  if (g.forecast) return g.forecast.status === "on_track" ? `On track for ${end}` : g.forecast.status === "off_track" ? `Off track for ${end}` : `Too close to call for ${end}`;
  if (g.status === "not_started") return `The goal starts on ${day(g.start!).replace(/ \d{4}$/, "")}`;
  if (g.status === "ended") return all.actual >= all.target ? "Goal reached" : "Goal missed";
  return all.actual >= all.targetToDate ? "Ahead of the goal so far" : "Behind the goal so far";
}
