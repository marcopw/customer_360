/**
 * "What we learned" in the weekly brief (issue #56, slice 4.5): campaigns that reached their review date
 * in the last four weeks, what the holdout showed, and how the options memo changed because the result
 * entered the evidence library (ADR 0040). Built with the other artifacts, at build time.
 */
import { listCampaigns } from "../agent/measure";
import { optionsFor } from "../agent/options";
import type { AgentDb, CampaignMeasure, OptionLine } from "../agent/types";
import { EVIDENCE_LIBRARY, withLibrary } from "./evidence-library";
import type { Role } from "../ontology/types";
import type { StrategyModel } from "./types";

export const LEARNED_WINDOW_DAYS = 28;

export interface LearnedItem {
  campaignId: string;
  name: string;
  country: string | null;
  review: string;
  verdict: CampaignMeasure["verdict"];
  metric: string;
  diff: number;
  low: number;
  high: number;
  heldOutPct: number;
  /** Net margin after cost, from the uplift's interval. */
  net: { low: number; point: number; high: number } | null;
  /** The memo line for the campaign's lever in its country, before and after the result entered the library. */
  change: { leverId: string; label: string; role: string; before: Pick<OptionLine, "verdict" | "net"> | null; after: Pick<OptionLine, "verdict" | "net"> | null } | null;
}

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

const memoLine = async (db: AgentDb, country: string, leverId: string, model: StrategyModel, proposer: Role) => {
  const memo = await optionsFor(db, "analyst", country, [], model, proposer);
  const line = "lines" in memo ? memo.lines.find((l) => l.leverId === leverId) : undefined;
  return line ? { verdict: line.verdict, ...(line.net ? { net: line.net } : {}) } : null;
};

export async function whatWeLearned(db: AgentDb, model: StrategyModel, weekEnd: string, windowDays = LEARNED_WINDOW_DAYS): Promise<LearnedItem[]> {
  const from = addDays(weekEnd, -windowDays + 1);
  const out: LearnedItem[] = [];
  for (const row of await listCampaigns(db, "analyst", model)) {
    const m = row.measured;
    if (!m || m.running || m.review < from || m.review > weekEnd) continue;
    const net = m.euros && m.costEur !== null ? { low: m.euros.low - m.costEur, point: m.euros.point - m.costEur, high: m.euros.high - m.costEur } : null;
    let change: LearnedItem["change"] = null;
    const entry = EVIDENCE_LIBRARY.find((e) => e.eventId === m.campaignId);
    const lever = entry && model.levers.find((l) => l.id === entry.leverId);
    if (entry && lever && m.country) {
      const role = lever.scope.roles.propose[0];
      const after = await memoLine(db, m.country, lever.id, model, role);
      const before = await withLibrary(EVIDENCE_LIBRARY.filter((e) => e !== entry), () => memoLine(db, m.country!, lever.id, model, role));
      change = { leverId: lever.id, label: lever.label, role, before, after };
    }
    out.push({
      campaignId: m.campaignId,
      name: m.name,
      country: m.country,
      review: m.review,
      verdict: m.verdict,
      metric: m.metric,
      diff: m.diff,
      low: m.low,
      high: m.high,
      heldOutPct: Math.round((100 * m.heldOut) / (m.treated + m.heldOut)),
      net,
      change,
    });
  }
  return out;
}
