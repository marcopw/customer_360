/**
 * Critic check (issue #41, slice 3.4). Fixed rules, no language model (Marco, 2026-12-28). It runs on
 * every "what next" answer (options memo, test design) before it is shown, and on a model's retelling
 * of one. An answer that breaks a rule is not shown; the person sees which rule stopped it (ADR 0034).
 *
 * 1. Figures trace: every number in the text is a computed value (or a fixed setting such as 80% power).
 * 2. No overclaim: below Tested evidence, the wording may not promise an outcome ("will grow", "proven").
 * 3. Tested or tested: "test first" comes with a test that can tell; a roll-out below Tested keeps a random holdout (ADR 0037).
 * 4. Limits: the recommended lever is in scope for the country and the role, within its size limit,
 *    and a pooled test only uses countries where the lever may run.
 */
import { countryCode, activeDataset } from "../dataset/config";
import type { Role } from "../ontology/types";
import type { StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { DECISION_MONTHS } from "../strategy/decision-key";
import { unsupportedNumbers } from "./llm/shared";
import { leverLimit } from "./simulate";
import { MAX_TEST_MONTHS, MIN_ARM } from "./test-design";
import type { AgentAnswer, OptionLine, TestPlan } from "./types";

export const CRITIC_RULES = ["figures trace to computed values", "no overclaim below Tested evidence", "a recommendation below Tested has a test", "no option breaks a limit"] as const;

/** Wording that promises an outcome. Allowed only on Tested evidence. */
export const OVERCLAIM_RE = /\b(will (?:certainly |definitely |surely )?(?:grow|increase|raise|lift|boost|deliver|bring|generate|add|pay(?: off| for itself)?|double|win)|guarantee[sd]?|certain(?:ly)?|definitely|proven|proves|is sure to|without (?:a )?doubt|risk[- ]free)\b/i;

/** Every way a computed value may be written: whole, 1 to 3 decimals, as a percentage. */
function forms(v: number | undefined): string[] {
  if (v === undefined || !Number.isFinite(v)) return [];
  const a = Math.abs(v);
  return [String(Math.round(a)), a.toFixed(1), a.toFixed(2), a.toFixed(3), String(Math.round(a * 100)), (a * 100).toFixed(1)];
}

const dateParts = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return [y, String(Number(m)), String(Number(d))];
};

function lineFacts(l: OptionLine): string[] {
  const t = l.test;
  return [
    l.size ?? "",
    ...(l.confounded ?? []),
    ...[l.sizeValue, l.cost, l.reach, l.net?.low, l.net?.point, l.net?.high, l.revenue?.low, l.revenue?.point, l.revenue?.high].flatMap(forms),
    ...(t ? [t.holdoutPct, t.holdout, t.treated, t.months, t.detectable, t.expected, t.alone?.detectable, t.alone?.expected].flatMap(forms) : []),
  ];
}

function planFacts(t: TestPlan): string[] {
  return [...[t.months, t.holdoutPct, t.holdout, t.treated, t.expected, t.detectable, t.alone?.detectable, t.alone?.expected].flatMap(forms), ...dateParts(t.start), ...dateParts(t.review)];
}

/** Every computed value of a what-next answer, plus the fixed settings its wording may state. */
export function answerFacts(a: Pick<AgentAnswer, "options" | "testPlan">, model: StrategyModel): string[] {
  const fixed = ["80", "5", "2.8", String(DECISION_MONTHS), String(MAX_TEST_MONTHS), String(MIN_ARM), "10", "50", String(model.economics?.grossMarginPct ?? "")];
  return [...fixed, ...(a.options ?? []).flatMap(lineFacts), ...(a.testPlan ? planFacts(a.testPlan) : [])];
}

const isWhatNext = (a: Pick<AgentAnswer, "options" | "testPlan">) => Boolean(a.options || a.testPlan);

/** The evidence grade a what-next answer rests on: the recommended option's, or Associated for a test design. */
function grade(a: Pick<AgentAnswer, "options" | "testPlan">): "Tested" | "Associated" | null {
  const top = a.options?.[0];
  if (top && top.verdict !== "dont") return top.grade ?? null;
  return a.testPlan ? "Associated" : null;
}

/** Findings on wording alone: rules 1 and 2. Used on a model's retelling too. */
export function critiqueText(text: string, a: Pick<AgentAnswer, "options" | "testPlan">, question: string, model: StrategyModel = DEFAULT_STRATEGY): string[] {
  const out: string[] = [];
  const invented = unsupportedNumbers(text, [question, ...answerFacts(a, model)]);
  if (invented.length) out.push(`It states ${invented.map((x) => `"${x}"`).join(", ")}, which no computed value supports.`);
  const claim = OVERCLAIM_RE.exec(text);
  if (claim && grade(a) !== "Tested") out.push(`It says "${claim[0]}" on ${grade(a) ?? "no"} evidence; only Tested evidence may promise an outcome.`);
  return out;
}

/** All four rules on a what-next answer. Empty when it may be shown. */
export function critique(a: AgentAnswer, question: string, role: Role, country: string | undefined, model: StrategyModel = DEFAULT_STRATEGY): string[] {
  if (!isWhatNext(a)) return [];
  const out = critiqueText(a.text, a, question, model);
  const ds = activeDataset();
  const top = a.options?.[0];
  if (top && top.verdict !== "dont") {
    // "Test first" needs a test that can tell. A roll-out below Tested pays even at its low end, so it
    // needs a random holdout of at least the minimum, not a test that can tell (ADR 0034, amended).
    if (top.verdict === "test_first" && !top.test?.feasible) out.push(`It recommends testing ${top.label.toLowerCase()} without a test that can tell its effect.`);
    if (top.verdict === "roll_out" && top.grade !== "Tested" && !(top.test && top.test.holdoutPct >= 10 && top.test.holdout >= MIN_ARM))
      out.push(`It recommends ${top.label.toLowerCase()} on ${top.grade ?? "no"} evidence without a random holdout to measure it.`);
    const lever = model.levers.find((l) => l.id === top.leverId);
    if (!lever) out.push(`It recommends ${top.label}, which is not a lever in the strategy model.`);
    else {
      if (!lever.scope.roles.propose.includes(role)) out.push(`It recommends ${lever.label.toLowerCase()}, which a ${role} may not propose.`);
      const limit = country && top.sizeValue !== undefined ? leverLimit(lever, country, top.sizeValue, lever.scope.roles.propose.includes(role) ? role : lever.scope.roles.propose[0]) : null;
      if (limit) out.push(`It breaks a limit: ${limit}`);
      for (const c of top.test?.countries ?? []) if (!lever.scope.countries.includes(countryCode(c, ds) ?? c)) out.push(`Its test pools ${c}, where ${lever.label.toLowerCase()} is not in scope.`);
    }
  }
  const t = a.testPlan;
  if (t?.feasible) {
    const lever = model.levers.find((l) => l.id === t.lever);
    if (lever && !lever.scope.roles.propose.includes(role)) out.push(`It designs a test of ${lever.label.toLowerCase()}, which a ${role} may not propose.`);
    for (const c of t.countries) if (lever && !lever.scope.countries.includes(countryCode(c, ds) ?? c)) out.push(`Its test pools ${c}, where ${lever.label.toLowerCase()} is not in scope.`);
    if (t.holdoutPct < 10 || t.holdout < MIN_ARM || t.treated < MIN_ARM) out.push(`Its holdout (${t.holdoutPct}%, ${t.holdout} customers) is below the minimum.`);
  }
  return out;
}
