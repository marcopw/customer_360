/**
 * Questions about the previous answer ("what was Mistral's exact answer", "where do these numbers come from").
 * The browser answers them from the answer it already holds: no query, no language model (ADR 0045).
 */
import type { AgentAnswer, EngineId } from "./types";

export const RECALL_KINDS = ["wording", "query", "origin"] as const;
export type RecallKind = (typeof RECALL_KINDS)[number];

/** How a language model says that a question is about the earlier answer, whatever its wording or language. */
export const ABOUT_EARLIER = {
  name: "about_earlier_answer",
  description:
    "Only when the question is about the earlier answer itself, not about the customers or campaigns: what you said or wrote, the query behind it, or where its figures come from. The app then shows the stored answer. You do not repeat it. Examples: 'can you say that again', 'hoe kom je aan die cijfers', 'which SQL was that'. Not for: 'and in Belgium?', 'how many of those opened it?', 'why did revenue drop?'.",
  parameters: {
    type: "object",
    properties: { about: { type: "string", enum: [...RECALL_KINDS], description: "wording = what was said or written, or why a text was not used. query = the SQL or plan. origin = where the figures come from or how they were worked out." } },
    required: ["about"],
  },
} as const;

const WHO = "(?:mistrals?|claudes?|the models?|the ais?|your|its|je|jouw)";
const WHO_DID = "(?:mistral|claude|the model|the ai|you|it)";
const ADJ = "(?:exact|original|full|complete|previous|last|own|raw|literal|actual|first|rejected|unused|exacte|originele|vorige|laatste|eigen)";
const ASK = "(?:(?:can|could) (?:you|i) (?:please )?)?(?:please )?(?:what was|what were|what is|what are|whats|show|show me|see|give me|tell me|repeat|wat was|wat is|toon|laat me zien)";
const THAT = "(?:this|that|these|those|it)";
const FIGURES = "(?:numbers?|figures?|values?|percentages?|results?|answer|getallen|cijfers)";
const END = "(?: (?:again|exactly|please|precies|nog eens))*";

/** Whole sentences only, so that a question about the data is never taken for one of these. */
const PATTERNS: [RecallKind, RegExp][] = [
  ["wording", new RegExp(`^${ASK} (?:(?:${WHO}|the|de|het) (?:${ADJ} )+|${WHO} |(?:${ADJ} )+)(?:answer|response|reply|wording|words|text|antwoord|tekst)${END}$`)],
  ["wording", new RegExp(`^(?:show me |tell me )?what (?:exactly )?did ${WHO_DID} (?:actually |exactly |originally |really )?(?:say|write|answer|reply|respond)${END}$`)],
  ["wording", /^(?:show me |tell me )?what (?:mistral|claude|the model|the ai|you) (?:actually |exactly |originally )?(?:said|wrote|answered)$/],
  ["wording", /^wat (?:zei|schreef|antwoordde) (?:mistral|claude|je|het model)(?: precies)?$/],
  ["wording", new RegExp(`^(?:please )?(?:repeat|say) ${THAT}${END}$`)],
  ["query", new RegExp(`^${ASK} (?:(?:${WHO}|the|de) )?(?:${ADJ} )*(?:sql|sql query|query|query plan)(?: (?:you|it|mistral|claude|the model) (?:ran|used|wrote))?(?: (?:for|behind|of) (?:${THAT}|(?:that|this|the|your) (?:${ADJ} )?answer))?${END}$`)],
  ["query", new RegExp(`^(?:what|which) (?:sql|query|sql query) did ${WHO_DID} (?:run|use|write)(?: for (?:${THAT}|that answer))?$`)],
  ["origin", new RegExp(`^where (?:do|did|does) (?:${THAT}|the|your|mistrals|claudes) (?:${FIGURES} )?(?:come|came) from$`)],
  ["origin", new RegExp(`^where (?:did|do) ${WHO_DID} get (?:${THAT}|the|your|its)(?: ${FIGURES})?(?: from)?$`)],
  ["origin", new RegExp(`^how (?:did|do) ${WHO_DID} (?:get|calculate|compute|find|know|work out|come up with|arrive at) (?:${THAT}|the|your|its)(?: ${FIGURES})?(?: out)?$`)],
  ["origin", new RegExp(`^how (?:was|were|is|are) (?:${THAT}|your)(?: ${FIGURES})? (?:calculated|computed|worked out)$`)],
  ["origin", new RegExp(`^waar komen (?:deze|die|de) ${FIGURES} vandaan$`)],
];

/** What the text asks about the previous answer, or null when it is an ordinary question. */
export function recallKind(text: string): RecallKind | null {
  const t = text
    .toLowerCase()
    .replace(/['’`´]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return PATTERNS.find(([, re]) => re.test(t))?.[0] ?? null;
}

interface PastTurn {
  question: string;
  answer?: AgentAnswer;
}

/** The answer a question is about: the latest one, or the latest by the model it names. */
export function recalledTurn<T extends PastTurn>(text: string, turns: T[]): (T & { answer: AgentAnswer }) | undefined {
  const past = turns.filter((t): t is T & { answer: AgentAnswer } => !!t.answer).reverse();
  const engine: EngineId | undefined = /mistral/i.test(text) ? "mistral" : /claude/i.test(text) ? "claude" : undefined;
  return (engine && past.find((t) => t.answer.engine === engine)) || past[0];
}

export interface Recall {
  /** Each part with who or what it comes from. */
  parts: { heading: string; text: string; code?: boolean }[];
  table?: AgentAnswer["table"];
}

const NAMES: Record<EngineId, string> = { deterministic: "The ontology parser", claude: "Claude", mistral: "Mistral" };

/** The previous answer's own words, query or sources, only from what the answer carries. */
export function recall(kind: RecallKind, a: AgentAnswer): Recall {
  const name = NAMES[a.engine];
  const query: Recall["parts"] = a.checkedSql
    ? [{ heading: a.engine === "deterministic" ? "The SQL" : `The SQL ${name} wrote`, text: a.checkedSql.sql, code: true }]
    : [...(a.executed ? [{ heading: "What was computed", text: `${a.executed}.` }] : []), ...(a.plan ? [{ heading: "The plan", text: JSON.stringify(a.plan, null, 2), code: true }] : [])];
  const unused: Recall["parts"] = a.modelText ? [{ heading: `What ${name} wrote (not used as the answer)`, text: a.modelText }] : [];

  if (kind === "query") return { parts: query.length ? query : [{ heading: "No query", text: "No query was run for that answer." }] };
  if (kind === "wording") {
    const byModel = a.modelWrote || !!a.fixedText;
    return {
      parts: [
        ...unused,
        ...(unused.length && a.notice ? [{ heading: "Why it was not used", text: a.notice }] : []),
        { heading: byModel ? `What ${name} wrote` : unused.length || a.engine === "deterministic" ? "The answer shown" : `The answer shown, in Ask's words, not ${name}'s`, text: a.text },
      ],
      ...(a.table ? { table: a.table } : {}),
    };
  }
  if (a.status !== "answered") return { parts: [{ heading: "No figures", text: "That question was not answered, so there are no figures to trace." }] };
  const source = a.checkedSql
    ? `The figures come from a query on the customer data. ${name} wrote the query, and the database worked out the figures. Read as: ${a.checkedSql.reading}`
    : a.plan
      ? "The figures come from a fixed plan that ran on the customer data, not from a language model."
      : "The figures come from the steps in the reasoning trace under that answer.";
  return {
    parts: [
      { heading: "Where the figures come from", text: source },
      ...query,
      ...(unused.length && a.notice ? [{ heading: `About the figures ${name} wrote`, text: a.notice }, ...unused] : []),
    ],
  };
}
