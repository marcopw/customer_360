/** What the daily check of the live site looks at, and when it raises the alarm (ADR 0049). */

export interface SiteAnswer {
  status: string;
  engine: string;
  value?: number;
  notice?: string;
}
export interface Probe {
  /** The pinned model in the code. */
  expectedModel: string;
  liveModel?: string;
  /** Absent when Mistral was not asked, which is the case in every run that starts by itself. */
  mistral?: SiteAnswer;
  parser: SiteAnswer;
}
export interface Usage {
  asked: number;
  failed: number;
  usd: number;
}

export const LIMITS = { failedQuestions: 3, usdPerDay: 1 };

export function probeProblems(p: Probe): string[] {
  const out: string[] = [];
  if (p.parser.status !== "answered") out.push("Ask does not answer a simple question, also without a language model.");
  if (!p.mistral) {
    // not asked: nothing to judge
  } else if (p.mistral.engine !== "mistral") out.push(`Mistral did not answer: ${p.mistral.notice ?? "the site gave no reason"}`);
  else if (p.mistral.status !== "answered") out.push("Mistral did not answer a simple question.");
  else if (p.parser.status === "answered" && p.mistral.value !== p.parser.value) out.push(`Mistral and the parser disagree on a simple count: ${p.mistral.value} against ${p.parser.value}.`);
  if (p.liveModel !== p.expectedModel) out.push(`The site runs ${p.liveModel ?? "no Mistral model"}, and the code pins ${p.expectedModel}. Check MISTRAL_MODEL in Vercel.`);
  return out;
}

export function usageProblems(u: Usage, limits = LIMITS): string[] {
  const out: string[] = [];
  if (u.failed >= limits.failedQuestions) out.push(`${u.failed} of ${u.asked} questions failed in the last 24 hours.`);
  if (u.usd > limits.usdPerDay) out.push(`The language model cost $${u.usd.toFixed(2)} in the last 24 hours. The limit is $${limits.usdPerDay.toFixed(2)}.`);
  return out;
}

/** Counts per observation name and level, as Langfuse's Metrics API returns them. */
export const USAGE_QUERY = (from: Date, to: Date) => ({
  view: "observations",
  metrics: [
    { measure: "count", aggregation: "count" },
    { measure: "totalCost", aggregation: "sum" },
  ],
  dimensions: [{ field: "name" }, { field: "level" }],
  filters: [{ column: "environment", operator: "=", value: "production", type: "string" }],
  fromTimestamp: from.toISOString(),
  toTimestamp: to.toISOString(),
});

export function usageFrom(rows: Record<string, unknown>[]): Usage {
  const u: Usage = { asked: 0, failed: 0, usd: 0 };
  for (const r of rows) {
    const n = Number(r.count_count);
    const usd = Number(r.sum_totalCost ?? 0);
    if (!Number.isFinite(n) || !Number.isFinite(usd) || typeof r.name !== "string") throw new Error("Langfuse answered in a shape this check does not know.");
    if (r.name.startsWith("model call")) u.usd += usd;
    if (r.name !== "ask" && r.name !== "ask-unverified") continue;
    u.asked += n;
    if (r.level === "ERROR") u.failed += n;
  }
  return u;
}
