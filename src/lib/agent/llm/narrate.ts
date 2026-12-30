/**
 * Narration of strategy answers (ADR 0031). The governed strategy operators compute the answer;
 * a language model only retells it for a business reader. The model sees the question and the
 * operators' own text, which holds aggregates only (no customer rows, no personal values). Its
 * wording is shown only when every figure in it appears in the computed answer, and when it names
 * no cause the checks did not support. Otherwise the operators' own text is shown, with a notice
 * that says why and the rejected wording one click away.
 */
import { critiqueText } from "../critic";
import type { AgentAnswer } from "../types";
import { unsupportedNumbers, type Provider, type ToolSpec } from "./shared";

const NO_TOOL: ToolSpec = {
  name: "no_tool",
  description: "Not needed. Answer from the facts in the message.",
  parameters: { type: "object", properties: {} },
};

const SYSTEM = `You retell an analysis for a business reader at Kestrel Outdoor B.V. The governed strategy operators already computed it; you only put it in plain, friendly words.

Rules:
- Use only the facts given. Add no figure, cause, date or event that is not in them.
- Keep every figure as written. You may round a percentage to a whole number.
- Keep every finding listed under "Findings you must keep", with its figure.
- Do not suggest a check the answer already made, such as comparing with last year.
- Keep the verdict: if the facts name no cause, say plainly that no cause is proven. If they name a cause, keep its evidence grade.
- Unless the facts name a cause, never write "due to", "because of", "caused by", "driven by" or "led to".
- At most four short sentences, no lists, no headings. End by offering the next step the facts suggest.`;

/** Causal wording that may only appear when the operators named a cause. */
const CAUSE_RE = /\b(caused by|is the cause|was the cause|were the cause|because of|due to|thanks to|driven by|led to)\b/i;

export interface Narration {
  status: "narrated" | "rejected";
  text: string;
  /** Why the model's wording was not shown. */
  reason?: string;
  usage: { input: number; output: number };
}

/** Whole-number forms of the decimals in a text ("47,4%" allows "47"), so rounding is not taken for invention. */
function roundedForms(text: string): string[] {
  return (text.match(/\d+[.,]\d+/g) ?? []).map((m) => String(Math.round(Number(m.replace(/\./g, "").replace(",", ".")))));
}

/** The text states a figure, exactly or rounded to a whole number ("54,3%" is kept by "54%"). */
function keeps(text: string, figure: string): boolean {
  const digits = (x: string) => x.replace(/[^\d]/g, "");
  const exact = digits(figure);
  const whole = String(Math.round(Number(figure.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."))));
  return (text.match(/\d[\d.,]*/g) ?? []).some((m) => [exact, whole].includes(digits(m.replace(/[.,]$/, ""))));
}

export async function narrateStrategy(p: Provider, question: string, a: AgentAnswer): Promise<Narration> {
  const facts = [
    `Question: ${question}`,
    `Verdict: ${a.label ?? a.status}${a.evidence ? ` (evidence grade ${a.evidence.grade})` : ""}`,
    `Computed answer: ${a.text}`,
    ...(a.keyFindings?.length ? [`Findings you must keep, with their figures: ${a.keyFindings.map((k) => k.what).join("; ")}`] : []),
  ].join("\n");
  const out = await p.loop({ system: SYSTEM, user: facts, tool: NO_TOOL, runTool: () => "Not needed: answer from the facts given." });
  const text = out.text.trim();
  if (!text || out.refused) return { status: "rejected", text, reason: `${p.label} returned no wording`, usage: out.usage };
  const invented = unsupportedNumbers(text, [question, a.text, ...roundedForms(a.text)]);
  if (invented.length) return { status: "rejected", text, reason: `${p.label}'s wording stated ${invented.map((x) => `"${x}"`).join(", ")}, which is not in the result`, usage: out.usage };
  const missing = (a.keyFindings ?? []).filter((k) => !k.figures.some((f) => keeps(text, f)));
  if (missing.length) return { status: "rejected", text, reason: `${p.label}'s wording left out ${missing.map((k) => k.what).join(" and ")}`, usage: out.usage };
  const critic = a.options || a.testPlan ? critiqueText(text, a, question) : [];
  if (critic.length) return { status: "rejected", text, reason: `${p.label}'s wording failed the what-next check: ${critic.join(" ")}`, usage: out.usage };
  if (!a.evidence?.cause && CAUSE_RE.test(text)) return { status: "rejected", text, reason: `${p.label}'s wording named a cause that the checks did not support`, usage: out.usage };
  return { status: "narrated", text, usage: out.usage };
}
