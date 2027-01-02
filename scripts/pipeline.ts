/**
 * Build-time pipeline. Writes versioned JSON artifacts to data/artifacts, which the app
 * reads server-side. Runs in a few seconds and is fully deterministic for a given seed.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runPipeline } from "../src/lib/pipeline";
import { buildGoldenSet } from "../src/lib/evals/golden";
import { runEvals } from "../src/lib/evals/runner";
import { SHIPPED_VERSIONS } from "../src/lib/ontology/versions";
import { buildWarehouse } from "../src/lib/warehouse/build";
import { openAgentDb } from "../src/lib/warehouse/agent-layer";
import { agentDbFor } from "../src/lib/warehouse/agent-db";
import { answerDeterministic } from "../src/lib/agent/planner";
import { DEFAULT_ONTOLOGY } from "../src/lib/ontology/versions";
import { DEFAULT_STRATEGY } from "../src/lib/strategy/versions";
import { buildTreeArtifact, leverEvidenceQuestion } from "../src/lib/strategy/tree";
import { buildWeeklyBrief } from "../src/lib/strategy/brief";
import { whatWeLearned } from "../src/lib/strategy/learned";
import { AS_OF } from "../src/lib/data/random";
import { runImport, writeImport } from "../src/lib/dataset/run-import";

const out = path.resolve("data/artifacts");
mkdirSync(out, { recursive: true });

const t0 = Date.now();
const r = runPipeline();
const golden = buildGoldenSet(r.lite, r.orderFacts, r.weeklyFacts);
const agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
const agentDb = agentDbFor(agent.con);
const evalRuns: Awaited<ReturnType<typeof runEvals>>[] = [];
for (const o of SHIPPED_VERSIONS) evalRuns.push(await runEvals(golden, o, agentDb, "analyst"));

// Driver tree (issue #20, slice 5). Lever evidence is the why playbook's own answer for the lever's last use.
const asOf = AS_OF.toISOString().slice(0, 10);
const brief = buildWeeklyBrief(r.measureFacts, DEFAULT_STRATEGY, asOf, r.sourceDailyVolume);
const tree = buildTreeArtifact(r.measureFacts, r.orderFacts, DEFAULT_STRATEGY, r.eventCalendar, asOf);
for (const view of tree.levers) {
  const lever = DEFAULT_STRATEGY.levers.find((l) => l.id === view.id)!;
  const question = leverEvidenceQuestion(DEFAULT_STRATEGY, lever, tree.events, asOf);
  if (!question) continue;
  const a = await answerDeterministic(question, DEFAULT_ONTOLOGY, agentDb, "analyst");
  if (a.status === "answered" && a.evidence) view.evidence = { grade: a.evidence.grade, question, text: a.text };
}
// What we learned (issue #56, slice 4.5): campaigns that reached their review date, and what changed.
brief.learned = await whatWeLearned(agentDb, DEFAULT_STRATEGY, brief.weekEnd);
brief.goal = tree.goal;
agent.close();

const write = (name: string, data: unknown) => {
  const file = path.join(out, `${name}.json`);
  writeFileSync(file, JSON.stringify(data));
  return `${name}.json ${(JSON.stringify(data).length / 1024).toFixed(0)} KB`;
};

const files = [
  write("meta", r.meta),
  write("quality", r.quality),
  write("monitor", r.monitor),
  write("linkage", r.linkage),
  write("profiles", r.profiles),
  write("lite", r.lite),
  write("impact", r.impact),
  write("samples", r.samples),
  write("golden", golden),
  write("evals", evalRuns),
  write("weekly-brief", JSON.parse(JSON.stringify(brief, (_k, v) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v)))),
  write("strategy-tree", JSON.parse(JSON.stringify(tree, (_k, v) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v)))),
];

const t1 = Date.now();
const dbTables = await buildWarehouse(r, path.join(out, "kestrel.duckdb"));
files.push(`kestrel.duckdb ${dbTables.length} tables, ${dbTables.reduce((s, t) => s + t.rows, 0)} rows (${Date.now() - t1} ms)`);

// Shipped import examples (issue #30, slice 2.0b): a second company's CSV files through a column mapping, and a broken file.
const examples = path.resolve("examples");
for (const dir of existsSync(examples) ? readdirSync(examples) : []) {
  const config = path.join(examples, dir, "dataset.json");
  if (!existsSync(config)) continue;
  const run = await runImport(config);
  writeImport(path.join(out, "imports"), run);
  console.log(`Import ${run.report.id}: ${run.report.rows.used}/${run.report.rows.read} rows, ${run.report.ok ? "checks passed" : "checks failed"}, ${run.report.why.length} why answers, ${run.report.options.length} options memos`);
}

console.log(`Pipeline finished in ${Date.now() - t0} ms`);
for (const f of files) console.log("  " + f);
console.log(`Linkage F1 ${r.linkage.metrics.f1.toFixed(3)} (precision ${r.linkage.metrics.precision.toFixed(3)}, recall ${r.linkage.metrics.recall.toFixed(3)})`);
console.log(`Golden profiles ${r.profiles.length} from ${r.linkage.records.length} identity records (${r.meta.truePersons} real people)`);
for (const e of evalRuns) console.log(`Eval ${e.ontologyLabel}: ${e.passed}/${e.total} (${(e.score * 100).toFixed(0)}%)`);
