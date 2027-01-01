/**
 * Daily check of the live site (ADR 0049): asks the free parser one simple question and reads yesterday's failures and cost from Langfuse when its keys are set.
 * It asks Mistral too only with ASK_MISTRAL=true, because that costs money and nothing paid may start by itself.
 * Problems go to live-check.md, which the workflow puts in an issue. It never prints a visitor's question.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { PINNED_MODEL } from "../src/lib/agent/llm/mistral";
import { probeProblems, type SiteAnswer, USAGE_QUERY, usageFrom, usageProblems } from "../src/lib/monitoring/live-check";

const site = (process.env.SITE_URL || "https://portfoliocustomer360.vercel.app").replace(/\/+$/, "");
const QUESTION = "How many customers do we have?";
const problems: string[] = [];
const notes: string[] = [];

async function json(url: string, init?: RequestInit) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(70_000) });
  if (!res.ok) throw new Error(`${new URL(url).pathname} answered ${res.status}`);
  return res.json();
}
const ask = (engine: string, challenge?: string): Promise<SiteAnswer> =>
  json(`${site}/api/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: QUESTION, engine, role: "analyst", challenge }) });

try {
  const status = (await json(`${site}/api/ai-status`)) as { challenge: string; questionsLogged?: boolean; providers: { id: string; model: string; available: boolean }[] };
  const live = status.providers.find((p) => p.id === "mistral" && p.available);
  const parser = await ask("deterministic");
  let mistral: SiteAnswer | undefined;
  if (process.env.ASK_MISTRAL === "true") {
    // the site's bot check refuses an answer that comes faster than a person types
    await new Promise((r) => setTimeout(r, 2500));
    mistral = await ask("mistral", status.challenge);
  } else notes.push("Mistral was not asked, so this check cost nothing.");
  problems.push(...probeProblems({ expectedModel: PINNED_MODEL, liveModel: live?.model, mistral, parser }));
  if (!status.questionsLogged) problems.push("The site does not send questions to Langfuse.");
} catch (e) {
  problems.push(`The site could not be checked: ${e instanceof Error ? e.message : e}.`);
}

const pub = process.env.LANGFUSE_PUBLIC_KEY;
const secret = process.env.LANGFUSE_SECRET_KEY;
if (pub && secret) {
  try {
    const to = new Date();
    const query = JSON.stringify(USAGE_QUERY(new Date(to.getTime() - 86_400_000), to));
    const base = (process.env.LANGFUSE_BASE_URL || "https://cloud.langfuse.com").replace(/\/+$/, "");
    const r = (await json(`${base}/api/public/v2/metrics?query=${encodeURIComponent(query)}`, { headers: { Authorization: `Basic ${Buffer.from(`${pub}:${secret}`).toString("base64")}` } })) as { data: Record<string, unknown>[] };
    const usage = usageFrom(r.data);
    notes.push(`Last 24 hours: ${usage.asked} questions, ${usage.failed} failed, $${usage.usd.toFixed(2)}.`);
    problems.push(...usageProblems(usage));
  } catch (e) {
    problems.push(`Langfuse could not be read: ${e instanceof Error ? e.message : e}.`);
  }
} else notes.push("Failures and cost were not checked: the Langfuse keys are not set as GitHub secrets.");

const report = [...(problems.length ? problems.map((p) => `- ${p}`) : ["Everything works."]), "", ...notes, ""].join("\n");
writeFileSync("live-check.md", report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `healthy=${problems.length === 0}\n`);
console.log(report);
