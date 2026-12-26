/**
 * Build-time pipeline. Writes versioned JSON artifacts to data/artifacts, which the app
 * reads server-side. Runs in a few seconds and is fully deterministic for a given seed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runPipeline } from "../src/lib/pipeline";
import { buildGoldenSet } from "../src/lib/evals/golden";
import { runEvals } from "../src/lib/evals/runner";
import { SHIPPED_VERSIONS } from "../src/lib/ontology/versions";
import { buildWarehouse } from "../src/lib/warehouse/build";
import { openAgentDb } from "../src/lib/warehouse/agent-layer";
import { agentDbFor } from "../src/lib/warehouse/agent-db";

const out = path.resolve("data/artifacts");
mkdirSync(out, { recursive: true });

const t0 = Date.now();
const r = runPipeline();
const golden = buildGoldenSet(r.lite, r.orderFacts, r.weeklyFacts);
const agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
const agentDb = agentDbFor(agent.con);
const evalRuns: Awaited<ReturnType<typeof runEvals>>[] = [];
for (const o of SHIPPED_VERSIONS) evalRuns.push(await runEvals(golden, o, agentDb, "analyst"));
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
];

const t1 = Date.now();
const dbTables = await buildWarehouse(r, path.join(out, "kestrel.duckdb"));
files.push(`kestrel.duckdb ${dbTables.length} tables, ${dbTables.reduce((s, t) => s + t.rows, 0)} rows (${Date.now() - t1} ms)`);

console.log(`Pipeline finished in ${Date.now() - t0} ms`);
for (const f of files) console.log("  " + f);
console.log(`Linkage F1 ${r.linkage.metrics.f1.toFixed(3)} (precision ${r.linkage.metrics.precision.toFixed(3)}, recall ${r.linkage.metrics.recall.toFixed(3)})`);
console.log(`Golden profiles ${r.profiles.length} from ${r.linkage.records.length} identity records (${r.meta.truePersons} real people)`);
for (const e of evalRuns) console.log(`Eval ${e.ontologyLabel}: ${e.passed}/${e.total} (${(e.score * 100).toFixed(0)}%)`);
