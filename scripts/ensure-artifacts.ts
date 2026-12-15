/**
 * Runs before `npm run dev`. Regenerates data/artifacts when they are missing or older than
 * the pipeline code, and skips the work when they are fresh, so a fresh clone just works.
 */
import { execSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const marker = path.join(root, "data/artifacts/evals.json"); // written last by the pipeline

function newestMtime(p: string): number {
  const s = statSync(p);
  if (!s.isDirectory()) return s.mtimeMs;
  return readdirSync(p).reduce((m, f) => Math.max(m, newestMtime(path.join(p, f))), 0);
}

const inputs = ["src/lib", "scripts/pipeline.ts"].map((p) => path.join(root, p)).filter(existsSync);
const codeTime = Math.max(...inputs.map(newestMtime));

if (existsSync(marker) && statSync(marker).mtimeMs >= codeTime) {
  console.log("Data artifacts are up to date, skipping the pipeline.");
} else {
  console.log(existsSync(marker) ? "Pipeline code changed, regenerating data artifacts..." : "No data artifacts yet, running the pipeline (a few seconds)...");
  execSync("npm run -s pipeline", { stdio: "inherit" });
}
