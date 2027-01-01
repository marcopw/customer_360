import { describe, expect, it } from "vitest";
import { recall, recalledTurn, recallKind } from "@/lib/agent/recall";
import { buildGoldenSet } from "@/lib/evals/golden";
import { runPipeline } from "@/lib/pipeline";
import type { AgentAnswer } from "@/lib/agent/types";

const answer = (x: Partial<AgentAnswer>): AgentAnswer => ({ status: "answered", text: "5 groups.", policies: [], citations: [], trace: [], confidence: 0.75, engine: "mistral", role: "marketer", ...x });
const SQL = { sql: "SELECT 1", reading: "The last five campaigns.", definitions: [], choices: [], ratios: [], dates: [], hiddenRows: 0 };

describe("questions about the previous answer (ADR 0045)", () => {
  it.each([
    "What was mistrals exact answer", // refused on the live site, 2027-01-01
    "What was Mistral's exact answer?",
    "Show me Mistral’s original wording",
    "What did Mistral say exactly?",
    "what did the model actually write",
    "Repeat your previous answer",
    "Repeat that please",
    "What was the last answer?",
    "Wat was het exacte antwoord?",
    "Wat zei Mistral precies?",
  ])("wording: %s", (q) => expect(recallKind(q)).toBe("wording"));
  it.each(["Show me the SQL", "Which query did you use?", "Can you show the query behind that answer?", "What was the exact query Mistral wrote?"])("query: %s", (q) => expect(recallKind(q)).toBe("query"));
  it.each(["Where do these numbers come from?", "Where did Mistral get those figures from?", "How did you calculate that?", "How was this number calculated?", "Waar komen de getallen vandaan?"])("origin: %s", (q) => expect(recallKind(q)).toBe("origin"));
  it.each([
    "Where do our customers come from?",
    "Where do these customers come from?",
    "What was the response to the last campaign?",
    "What was the response rate of the last campaign?",
    "Show me the last campaigns",
    "What was the first order value?",
    "Show customer engagement metrics of the five last campaigns",
    "How did you get more customers in Belgium?",
    "What did champions buy?",
    "How is lifetime value calculated?",
    "Show me the results",
    "Yes",
  ])("leaves a question about the data alone: %s", (q) => expect(recallKind(q)).toBeNull());
  it("takes none of the golden questions", () => {
    const r = runPipeline();
    const questions = buildGoldenSet(r.lite, r.orderFacts).map((g) => g.question);
    expect(questions.length).toBeGreaterThan(50);
    expect(questions.filter((q) => recallKind(q))).toEqual([]);
  }, 60_000);

  it("finds the latest answer of the model that is named, past unanswered turns", () => {
    const turns = [
      { question: "a", answer: answer({}) },
      { question: "b", answer: answer({ engine: "deterministic" }) },
      { question: "c" },
    ];
    expect(recalledTurn("What was Mistral's exact answer", turns)?.question).toBe("a");
    expect(recalledTurn("Repeat that", turns)?.question).toBe("b");
    expect(recalledTurn("Repeat that", [])).toBeUndefined();
  });

  it("shows a wording that was not used, why, and the answer that was shown", () => {
    const r = recall("wording", answer({ modelText: "861 sent.", notice: "not in the result", checkedSql: SQL }));
    expect(r.parts.map((p) => p.heading)).toEqual(["What Mistral wrote (not used as the answer)", "Why it was not used", "The answer shown"]);
    expect(r.parts[0].text).toBe("861 sent.");
  });
  it("credits the model only for words it wrote", () => {
    expect(recall("wording", answer({ modelWrote: true })).parts[0].heading).toBe("What Mistral wrote");
    expect(recall("wording", answer({})).parts[0].heading).toBe("The answer shown, in Ask's words, not Mistral's");
  });
  it("gives the query and the origin, and no origin without figures", () => {
    expect(recall("query", answer({ checkedSql: SQL })).parts[0]).toMatchObject({ text: "SELECT 1", code: true });
    expect(recall("query", answer({ status: "abstained" })).parts[0].heading).toBe("No query");
    expect(recall("origin", answer({ checkedSql: SQL })).parts[0].text).toMatch(/Mistral wrote the query, and the database worked out the figures/);
    expect(recall("origin", answer({ status: "abstained" })).parts[0].heading).toBe("No figures");
  });
});
