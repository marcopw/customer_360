/**
 * Imports a company's own CSV files through a column mapping (issue #30, slice 2.0b).
 *   npm run import -- examples/alder/dataset.json
 * Writes data/artifacts/imports/<id>/: report.json (checks), and when the checks pass,
 * strategy-tree.json and weekly-brief.json. /import and /strategy?dataset=<id> show them.
 */
import path from "node:path";
import { runImport, writeImport } from "../src/lib/dataset/run-import";

const configPath = path.resolve(process.argv[2] ?? "examples/alder/dataset.json");
const run = await runImport(configPath);
const { report } = run;
writeImport(path.resolve("data/artifacts/imports"), run);

console.log(`${report.label}: ${report.rows.used} of ${report.rows.read} rows used, ${report.ok ? "checks passed" : "CHECKS FAILED"}`);
for (const c of report.checks) console.log(`  ${c.passed ? "✓" : c.severity === "error" ? "✗" : "!"} ${c.label}${c.passed ? "" : ` (${c.count}: ${c.examples.join("; ")})`}`);
for (const w of report.why) console.log(`  why: ${w.question} → ${w.grade ?? w.status}: ${w.text.slice(0, 140)}`);
if (!report.ok) process.exitCode = 1;
