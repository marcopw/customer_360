/**
 * Compares two eval runs. Kept apart from the runner, which executes plans against DuckDB, so the
 * Ontology Studio in the browser can use it without bundling the database driver.
 */
import type { EvalRun } from "./runner";

export function compareRuns(before: EvalRun, after: EvalRun) {
  const prev = new Map(before.cases.map((c) => [c.id, c.passed]));
  return {
    fixed: after.cases.filter((c) => c.passed && prev.get(c.id) === false),
    broken: after.cases.filter((c) => !c.passed && prev.get(c.id) === true),
    delta: after.score - before.score,
  };
}
