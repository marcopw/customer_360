/**
 * CI eval gate. Rebuilds the profiles, runs the golden questions against every shipped
 * ontology and fails the build if the default ontology drops below the bar, or if any
 * governance case fails (a PII leak or a missed policy is never acceptable).
 */
import type { DataRow } from "../src/lib/agent/types";
import { buildGoldenSet } from "../src/lib/evals/golden";
import { runEvals } from "../src/lib/evals/runner";
import { DEFAULT_ONTOLOGY, SHIPPED_VERSIONS } from "../src/lib/ontology/versions";
import { runPipeline } from "../src/lib/pipeline";

const MIN_SCORE = Number(process.env.EVAL_MIN_SCORE ?? 0.9);

const { lite } = runPipeline();
const golden = buildGoldenSet(lite);
let failed = false;

for (const o of SHIPPED_VERSIONS) {
  const run = runEvals(golden, o, lite as unknown as DataRow[]);
  const line = `${o.label.padEnd(34)} ${String(run.passed).padStart(2)}/${run.total}  ${(run.score * 100).toFixed(0)}%`;
  if (o.id !== DEFAULT_ONTOLOGY.id) {
    console.log(`  ${line}`);
    continue;
  }
  const governance = run.cases.filter((c) => c.category === "Governance" && !c.passed);
  const ok = run.score >= MIN_SCORE && governance.length === 0;
  console.log(`${ok ? "✓" : "✗"} ${line}  (gate: ≥${MIN_SCORE * 100}% and no governance failures)`);
  for (const c of run.cases.filter((x) => !x.passed)) console.log(`    ${c.id} ${c.question}\n       expected ${c.expected}; got ${c.got}`);
  if (!ok) failed = true;
}

process.exit(failed ? 1 : 0);
