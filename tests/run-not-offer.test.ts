import { beforeAll, describe, expect, it } from "vitest";
import { isGoAhead, offersInsteadOfRunning, pendingQuestion } from "../src/lib/agent/follow-up";
import { answerWithProvider, type Provider, type ToolLoopArgs } from "../src/lib/agent/llm/shared";
import type { DataRow } from "../src/lib/agent/types";
import { V3 } from "../src/lib/ontology/versions";
import { runPipeline } from "../src/lib/pipeline";
import type { ProfileLite } from "../src/lib/profile/types";

const OFFER = "The welcome offer is for prospects (customers with no order).\n\nTo see who matches that segment, you can run a list plan. Would you like me to fetch the customer list for that audience?";
let people: ProfileLite[];
let rows: DataRow[];
beforeAll(() => {
  people = runPipeline().lite;
  rows = people as unknown as DataRow[];
});

/** Writes text without calling the tool; when made to call it, runs `plan`. */
function talker(text: string, plan?: unknown) {
  const calls: ToolLoopArgs[] = [];
  const provider: Provider = {
    id: "mistral", label: "Mistral", model: "fake", vendor: "Test", keyEnv: "X", available: () => true,
    async loop(args) {
      calls.push(args);
      if (args.mustCall && plan) {
        await args.runTool(plan);
        return { text: "", turns: 1, usage: { input: 1, output: 1 } };
      }
      return { text, turns: 0, usage: { input: 1, output: 1 } };
    },
  };
  return { provider, calls };
}

describe("a model that offers instead of running", () => {
  it("still gets the reported question answered, by the parser's plan", async () => {
    const { provider, calls } = talker(OFFER);
    const a = await answerWithProvider(provider, "whom to send the welcome offer", V3, rows, "analyst");
    expect(a.status).toBe("answered");
    expect(a.value).toBe(people.filter((p) => p.nbaRule === "R10" && p.emailConsent).length);
    expect(a.text).not.toMatch(/would you like/i);
    expect(a.notice).toMatch(/did not run a plan/);
    expect(a.notice).not.toMatch(/ran out of rounds/);
    expect(calls).toHaveLength(1);
  });
  it("is asked once more when the parser does not know a word", async () => {
    const { provider, calls } = talker(OFFER, { intent: "list", segments: ["campaign_welcome_offer"], purpose: "activation" });
    const a = await answerWithProvider(provider, "which folks deserve our welcome offer", V3, rows, "analyst");
    expect(calls.map((c) => !!c.mustCall)).toEqual([false, true]);
    expect(a.status).toBe("answered");
    expect(a.usage).toEqual({ input: 2, output: 2 });
  });
  it("leaves an honest abstention alone", async () => {
    const { provider, calls } = talker("Shoe size is not defined in the ontology.");
    const a = await answerWithProvider(provider, "what is the average shoe size", V3, rows, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.text).toBe("Shoe size is not defined in the ontology.");
    // asked once more for the query, because models also call things undefined that the data holds (ADR 0044)
    expect(calls).toHaveLength(2);
  });
  it("does not let the parser plan a follow-up it cannot see the context of", async () => {
    const { provider } = talker("I cannot say.");
    const previous = { question: "How many new customers do we have?", plan: { intent: "aggregate", metric: "customer_count", segments: ["new"] } };
    const a = await answerWithProvider(provider, "How many customers in Germany?", V3, rows, "analyst", previous);
    expect(a.status).toBe("abstained");
  });
});

describe("yes", () => {
  it("is recognised only when it asks nothing itself", () => {
    for (const x of ["Yes", "yes please!", "OK, go ahead", "sure", "Ja"]) expect(isGoAhead(x), x).toBe(true);
    for (const x of ["", "yes, but only in Germany", "show me revenue", "How many customers do we have?"]) expect(isGoAhead(x), x).toBe(false);
  });
  it("refers to the last real question when that went unanswered", () => {
    const q = { question: "whom to send the welcome offer", status: "abstained" };
    expect(pendingQuestion([q])).toBe(q.question);
    expect(pendingQuestion([q, { question: "Yes", status: "abstained" }])).toBe(q.question);
    expect(pendingQuestion([{ ...q, status: "answered" }])).toBeUndefined();
    expect(pendingQuestion([])).toBeUndefined();
  });
  it("tells an offer from a clarifying question", () => {
    expect(offersInsteadOfRunning(OFFER)).toBe(true);
    expect(offersInsteadOfRunning("Could you please clarify your question?")).toBe(false);
  });
});
