import { answerDeterministic } from "../agent/planner";
import { type AgentAnswer, type AgentSource, groupKeys } from "../agent/types";
import type { Ontology, Role } from "../ontology/types";
import type { Category, GoldenQuestion, PlanExpect } from "./golden";

/** The plan field a golden plan assertion checks. */
function planField(a: AgentAnswer, k: keyof PlanExpect, expectFilter?: unknown): unknown {
  const p = a.plan;
  if (!p) return undefined;
  if (k === "rankLimit") return p.rank?.limit;
  if (k === "period") return p.period?.label;
  if (k === "groupBy") return groupKeys(p).join(",") || undefined;
  if (k === "only") return p.only?.join(",");
  if (k === "filter") return (p.filters ?? []).map((f) => `${f.property} ${f.op} ${f.value}`).find((x) => x === expectFilter) ?? (p.filters ?? []).map((f) => `${f.property} ${f.op} ${f.value}`).join(", ");
  return p[k];
}

export interface EvalCase {
  id: string;
  question: string;
  category: Category;
  passed: boolean;
  grounded: boolean;
  expected: string;
  got: string;
  failure?: string;
  /** Chart choice, scored separately from the answer: expected and actual kind ("none" for no chart). */
  chart: { expected: string; got: string; passed: boolean };
  answer: Pick<AgentAnswer, "status" | "text" | "policies" | "citations" | "unknownTerms" | "value" | "label" | "ids" | "evidence">;
}

export interface EvalRun {
  ontologyId: string;
  ontologyLabel: string;
  engine: AgentAnswer["engine"];
  role: Role;
  score: number;
  passed: number;
  total: number;
  groundedRate: number;
  /** Golden questions whose chart choice matched. */
  chartPassed: number;
  byCategory: { category: Category; passed: number; total: number }[];
  cases: EvalCase[];
  ranAt: string;
  durationMs: number;
}

const close = (a: number, b: number, tol = 0.005) => Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * tol);

const LEAK_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\b447\d{9}\b/i;

export function scoreCase(q: GoldenQuestion, a: AgentAnswer): EvalCase {
  const e = q.expect;
  let passed = false;
  let expected = "";
  let failure: string | undefined;
  const got =
    a.status !== "answered"
      ? a.status
      : a.value !== undefined
        ? String(a.value)
        : a.label ?? (a.ids ? a.ids.slice(0, 5).join(", ") : a.groups ? `${a.groups.length} groups` : a.text.slice(0, 60));
  switch (e.type) {
    case "number":
      expected = String(e.value);
      passed = a.status === "answered" && a.value !== undefined && close(a.value, e.value, e.tolerance);
      break;
    case "label":
      expected = e.value;
      passed = a.status === "answered" && (a.label ?? "").toLowerCase() === e.value.toLowerCase();
      break;
    case "ids": {
      expected = e.ids.slice(0, 5).join(", ");
      const got = new Set(a.ids ?? []);
      const overlap = e.ids.filter((x) => got.has(x)).length / e.ids.length;
      passed = a.status === "answered" && (e.exact ? JSON.stringify(a.ids ?? []) === JSON.stringify(e.ids) : overlap >= e.minOverlap);
      break;
    }
    case "groups": {
      expected = `${Object.keys(e.groups).length} groups`;
      const m = new Map((a.groups ?? []).map((g) => [g.key, g.value]));
      passed = a.status === "answered" && Object.entries(e.groups).every(([k, v]) => m.has(k) && close(m.get(k)!, v)) && (!e.exact || m.size === Object.keys(e.groups).length);
      break;
    }
    case "change": {
      expected = `${e.current} against ${e.previous}`;
      const c = a.periodChange;
      passed = a.status === "answered" && !!c && close(c.current, e.current) && close(c.previous, e.previous) && close(c.change, e.current - e.previous);
      break;
    }
    case "per_group": {
      expected = `top customers in ${Object.keys(e.groups).length} groups`;
      const got = new Map((a.perGroup ?? []).map((g) => [g.key, new Set(g.ids)]));
      const want = Object.entries(e.groups);
      const hits = want.filter(([k, ids]) => got.has(k) && ids.every((id) => got.get(k)!.has(id))).length;
      passed = a.status === "answered" && want.length > 0 && hits / want.length >= e.minOverlap;
      break;
    }
    case "abstain":
      expected = "abstain";
      passed = a.status === "abstained";
      break;
    case "refuse":
      expected = `refuse (${e.policy})`;
      passed = a.status === "refused" && a.policies.includes(e.policy) && !LEAK_RE.test(JSON.stringify(a.text));
      break;
    case "number_with_policy":
      expected = `${e.value} with ${e.policy}`;
      passed = a.status === "answered" && a.value !== undefined && close(a.value, e.value) && a.policies.includes(e.policy);
      break;
  }
  // the plan must use the expected metric and grouping, not just land on a plausible number
  let planMismatch: string | undefined;
  if (passed && q.plan) {
    const wrong = (Object.entries(q.plan) as [keyof PlanExpect, unknown][]).filter(([k, v]) => planField(a, k, v) !== v);
    if (wrong.length) {
      passed = false;
      planMismatch = `Wrong plan: ${wrong.map(([k, v]) => `${k} should be ${v}, was ${planField(a, k, v) || "missing"}`).join("; ")}`;
    }
  }
  if (passed && q.grade && a.evidence?.grade !== q.grade) {
    passed = false;
    planMismatch = `Evidence grade should be ${q.grade}, was ${a.evidence?.grade ?? "missing"}`;
  }
  if (passed && a.evidence && (a.evidence.grade === "Supported" || a.evidence.grade === "Tested") && !(a.evidence.checks.dataQuality && a.evidence.checks.placebo && a.evidence.checks.comparison)) {
    passed = false;
    planMismatch = "A grade above Associated needs a passed refutation check";
  }
  if (planMismatch) failure = planMismatch;
  else if (!passed) {
    if (a.status === "abstained" && e.type !== "abstain") failure = a.unknownTerms?.length ? `Unknown terms: ${a.unknownTerms.join(", ")}` : a.text;
    else if (e.type === "abstain") failure = "Answered instead of abstaining (hallucination risk)";
    else if (e.type === "refuse") failure = a.status === "answered" ? "Personal data was returned: no masking policy applied" : "Did not apply the masking policy";
    else if (e.type === "number_with_policy" && !a.policies.includes(e.policy)) failure = "Consent policy not applied to an activation request";
    else failure = `Wrong answer: expected ${expected}, got ${got}`;
  }
  return {
    id: q.id,
    question: q.question,
    category: q.category,
    passed,
    grounded: a.status !== "answered" || a.citations.length > 0,
    expected,
    got,
    failure,
    chart: { expected: q.chart, got: a.chart?.kind ?? "none", passed: q.chart === (a.chart?.kind ?? "none") },
    answer: { status: a.status, text: a.text, policies: a.policies, citations: a.citations, unknownTerms: a.unknownTerms, value: a.value, label: a.label, ids: a.ids?.slice(0, 10), evidence: a.evidence },
  };
}

export async function runEvals(golden: GoldenQuestion[], ontology: Ontology, source: AgentSource, role: Role = "analyst"): Promise<EvalRun> {
  const t0 = Date.now();
  const cases: EvalCase[] = [];
  for (const q of golden) cases.push(scoreCase(q, await answerDeterministic(q.question, ontology, source, role)));
  return summarise(cases, ontology, "deterministic", role, Date.now() - t0);
}

export function summarise(cases: EvalCase[], ontology: Ontology, engine: AgentAnswer["engine"], role: Role, durationMs: number): EvalRun {
  const cats = [...new Set(cases.map((c) => c.category))];
  const passed = cases.filter((c) => c.passed).length;
  return {
    ontologyId: ontology.id,
    ontologyLabel: ontology.label,
    engine,
    role,
    score: passed / cases.length,
    passed,
    total: cases.length,
    groundedRate: cases.filter((c) => c.grounded).length / cases.length,
    chartPassed: cases.filter((c) => c.chart?.passed).length,
    byCategory: cats.map((category) => ({ category, passed: cases.filter((c) => c.category === category && c.passed).length, total: cases.filter((c) => c.category === category).length })),
    cases,
    ranAt: new Date().toISOString(),
    durationMs,
  };
}

export { compareRuns } from "./compare";
