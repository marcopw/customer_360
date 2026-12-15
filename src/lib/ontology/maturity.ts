/**
 * The three shipped ontology versions told as data maturity levels. The home page, the
 * ontology studio and the evals page all read this, so the story is told once.
 */
export interface MaturityLevel {
  ontologyId: string;
  level: 1 | 2 | 3;
  name: string;
  /** One sentence: what the agent has to work with at this level. */
  has: string;
  /** What still goes wrong at this level (or, for level 3, what it now does right). */
  gap: string;
  /** A golden question that shows the step, with what the agent does at this level. */
  example: { question: string; outcome: string; good: boolean };
  /** What this level added over the one before. */
  adds: string[];
}

export const MATURITY: MaturityLevel[] = [
  {
    ontologyId: "v1-schema",
    level: 1,
    name: "Raw schema",
    has: "Only table and column names, generated from the warehouse. No business words, no definitions, no rules.",
    gap: "It can count rows and sum columns, but it does not know that 'churned' means Lapsed or what 'active' means, so most business questions end in 'I don't know'.",
    example: { question: "How many churned customers are there?", outcome: "Abstains: no column is called 'churned'.", good: false },
    adds: ["Tables become classes, columns become properties", "One relation: customer places order"],
  },
  {
    ontologyId: "v2-glossary",
    level: 2,
    name: "Business glossary",
    has: "Agreed business terms on top of the schema: segments, metrics and the synonyms people actually use.",
    gap: "Still has the old 2023 definition of 'active' (90 days instead of 365), cannot link orders to product categories, and has no privacy rules: asked for a customer's email address, it simply gives it.",
    example: { question: "How many customers bought tents?", outcome: "Abstains: no relation from orders to product categories.", good: false },
    adds: ["11 segments and 9 metrics with definitions", "Business synonyms ('churned' means Lapsed)", "Relations to tickets, loyalty, email and web"],
  },
  {
    ontologyId: "v3-governed",
    level: 3,
    name: "Governed ontology",
    has: "Definitions reviewed with Marketing and Legal, relations that join the tables, and PII and consent policies enforced on every answer.",
    gap: "Answers almost every golden question, refuses what it must, and abstains on what it cannot know instead of guessing.",
    example: { question: "What is the email address of K-00042?", outcome: "Refuses: email is PII and your role may not see it.", good: true },
    adds: ["Corrected 'active' definition", "Multi-hop relation: order contains product category", "PII, consent and export policies", "Richer vocabulary (VIP, dormant, big spenders)"],
  },
];

export const maturityFor = (ontologyId: string) => MATURITY.find((m) => m.ontologyId === ontologyId);

export const MATURITY_LEAD =
  "An AI agent is only as good as the data it stands on. A language model will happily answer from column names, and it will be confidently wrong. Each level below adds meaning the business agreed on: first words, then definitions and rules. The agent, the data and the questions stay the same; only the ontology changes.";

/** "Level 3 · Governed ontology" for a shipped version, the ontology's own label otherwise. */
export function levelName(ontologyId: string, fallback: string) {
  const m = maturityFor(ontologyId);
  return m ? `Level ${m.level} · ${m.name}` : fallback;
}
