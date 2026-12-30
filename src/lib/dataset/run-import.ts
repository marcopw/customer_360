/**
 * Runs an import end to end (issue #30, slice 2.0b): read the mapped files, check them, and,
 * when no error check failed, build the same strategy tree, weekly brief and why answers the
 * Kestrel pipeline builds. Used by scripts/import.ts and by the pipeline for the shipped example.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { execute } from "../agent/executor";
import { answerDeterministic } from "../agent/planner";
import type { Plan } from "../agent/types";
import { DEFAULT_ONTOLOGY } from "../ontology/versions";
import { buildWeeklyBrief, type WeeklyBrief } from "../strategy/brief";
import { identityGaps } from "../strategy/measure";
import { buildMeasureFacts } from "../strategy/measures";
import { buildTreeArtifact, monthPhrase, type TreeArtifact } from "../strategy/tree";
import type { StrategyModel } from "../strategy/types";
import { validateStrategy } from "../strategy/validate";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { agentDbFor } from "../warehouse/agent-db";
import { openAgentDb } from "../warehouse/agent-layer";
import { withDataset } from "./config";
import { importDataset, type ImportCheck, type ImportConfig } from "./import";

export interface WhyRun {
  question: string;
  status: string;
  grade: string | null;
  text: string;
}

export interface OptionsRun {
  country: string;
  role: string;
  status: string;
  /** The top option and its verdict, or null when nothing is recommended. */
  top: { lever: string; verdict: string } | null;
  text: string;
}

export interface ImportReport {
  id: string;
  label: string;
  asOf: string;
  ok: boolean;
  rows: { read: number; used: number };
  countries: ImportConfig["countries"];
  events: number;
  checks: ImportCheck[];
  why: WhyRun[];
  /** An options memo per country a lever covers, for each role that may propose one. */
  options: OptionsRun[];
}

/**
 * The model for imported data: the shipped tree and measures, with the company's own levers and
 * margin from its import config. Kestrel's levers and margin are never used: they name Kestrel's
 * events and countries.
 */
export const importModel = (base: StrategyModel = DEFAULT_STRATEGY, config?: Pick<ImportConfig, "levers" | "economics">): StrategyModel => ({
  ...base,
  id: `${base.id}-import`,
  levers: config?.levers ?? [],
  economics: config?.economics,
});

const addMonth = (d: string) => {
  const t = new Date(`${d.slice(0, 7)}-01T00:00:00Z`);
  t.setUTCMonth(t.getUTCMonth() + 1);
  return t.toISOString().slice(0, 10);
};

/** The event's start month and the next one, or only the start month when the next one is in another year (the planner reads one year). */
const months = (start: string) => {
  const next = addMonth(start);
  return next.slice(0, 4) === start.slice(0, 4) ? monthPhrase(start, next) : monthPhrase(start, start);
};

export async function runImport(configPath: string): Promise<{ report: ImportReport; tree?: TreeArtifact; brief?: WeeklyBrief }> {
  const config = JSON.parse(readFileSync(configPath, "utf8")) as ImportConfig;
  const dir = path.dirname(configPath);
  const files: Record<string, string> = {};
  for (const t of Object.values(config.tables)) if (t && existsSync(path.join(dir, t.file))) files[t.file] = readFileSync(path.join(dir, t.file), "utf8");
  const result = importDataset(config, files);
  const report: ImportReport = { id: config.id, label: config.label, asOf: config.asOf, ok: result.ok, rows: result.rows, countries: config.countries, events: result.calendar.length, checks: result.checks, why: [], options: [] };
  if (!result.ok) return { report };

  return withDataset(result.dataset, async () => {
    const model = importModel(DEFAULT_STRATEGY, config);
    const modelIssues = validateStrategy(model, result.dataset);
    const facts = buildMeasureFacts(result.orders, model.measures);
    const gaps = identityGaps(facts, model);
    report.checks.push({ id: "model.valid", table: "model", label: "The strategy model is valid for this dataset", severity: "error", passed: modelIssues.length === 0, count: modelIssues.length, examples: modelIssues.slice(0, 5) });
    report.checks.push({ id: "model.identities", table: "model", label: "Tree formulas multiply back to their parent in every week and country", severity: "error", passed: gaps.length === 0, count: gaps.length, examples: gaps.slice(0, 5) });
    report.ok = report.checks.every((c) => c.passed || c.severity === "warning");
    if (!report.ok) return { report };

    const tree = buildTreeArtifact(facts, result.orders, model, result.calendar, config.asOf, result.dataset);
    const brief = buildWeeklyBrief(facts, model, config.asOf, result.volume, result.dataset);

    // Why answers for each event's start month and the month after, on the event's first node.
    const agent = await openAgentDb([], result.orders, [], { calendar: result.calendar, volume: result.volume, exposures: result.exposures });
    try {
      const db = agentDbFor(agent.con);
      for (const e of result.calendar.filter((x) => x.start_date <= config.asOf)) {
        const nodeId = result.dataset.eventKinds.find((k) => k.kind === e.kind)?.nodes[0];
        const node = model.nodes.find((n) => n.id === nodeId);
        if (!node) continue;
        const country = result.dataset.countries.find((c) => c.code === e.country);
        const word = country ? (country.words?.[0] ?? (country.inSentence ?? country.name).replace(/^the /i, "")) : "";
        const adjective = word ? `${word[0].toUpperCase()}${word.slice(1)} ` : "";
        const question = `Why did ${adjective}${node.label.toLowerCase()} change in ${months(e.start_date)}?`;
        const a = await answerDeterministic(question, DEFAULT_ONTOLOGY, db, "analyst");
        report.why.push({ question, status: a.status, grade: a.evidence?.grade ?? null, text: a.text });
      }
      // Options memos, read as an analyst and drafted for each role that may propose a lever there.
      for (const c of result.dataset.countries) {
        const here = model.levers.filter((l) => l.scope.countries.includes(c.code));
        for (const proposer of [...new Set(here.flatMap((l) => l.scope.roles.propose))]) {
          const plan: Plan = { intent: "options", segments: [], filters: [], fields: [], purpose: "analysis", country: c.name };
          const a = await execute(plan, { ontology: DEFAULT_ONTOLOGY, db, role: "analyst", proposer, engine: "deterministic", strategy: model });
          const top = a.options?.[0];
          report.options.push({ country: c.name, role: proposer, status: a.status, top: top && top.verdict !== "dont" ? { lever: top.leverId, verdict: top.verdict } : null, text: a.text });
        }
      }
    } finally {
      agent.close();
    }
    return { report, tree, brief };
  });
}

/** Writes report.json, and the tree and brief when the checks passed, to <root>/<id>/. */
export function writeImport(root: string, run: Awaited<ReturnType<typeof runImport>>): string {
  const out = path.join(root, run.report.id);
  mkdirSync(out, { recursive: true });
  const round = (_k: string, v: unknown) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);
  writeFileSync(path.join(out, "report.json"), JSON.stringify(run.report, round));
  if (run.tree) writeFileSync(path.join(out, "strategy-tree.json"), JSON.stringify(run.tree, round));
  if (run.brief) writeFileSync(path.join(out, "weekly-brief.json"), JSON.stringify(run.brief, round));
  return out;
}
