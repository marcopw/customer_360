/** ADR 0031: a language model may retell a strategy answer, never change its figures or its verdict. */
import { describe, expect, it } from "vitest";
import { narrateStrategy } from "@/lib/agent/llm/narrate";
import type { Provider } from "@/lib/agent/llm/shared";
import type { AgentAnswer } from "@/lib/agent/types";

const fake = (text: string): Provider & { seen: string[] } => {
  const seen: string[] = [];
  return { id: "mistral", label: "Mistral", model: "test", vendor: "test", keyEnv: "X", available: () => true, seen, loop: async ({ user }) => (seen.push(user), { text, turns: 1, usage: { input: 10, output: 5 } }) };
};
const answer = (patch: Partial<AgentAnswer> = {}): AgentAnswer => ({
  status: "answered",
  label: "no cause named",
  text: "Net revenue last month (1 October 2026 to 31 October 2026) was € 49.477, up 47,4% on € 33.576 in the period before. That is mostly the season: a year earlier the same months moved +54,3%.",
  evidence: { grade: "Associated", cause: null, checks: { dataQuality: true, placebo: true, comparison: false } },
  policies: [],
  citations: [],
  trace: [],
  confidence: 0.8,
  engine: "deterministic",
  role: "analyst",
  ...patch,
});

describe("narrating a strategy answer", () => {
  it("shows the model's wording when every figure comes from the answer, rounding allowed", async () => {
    const p = fake("October revenue was € 49.477, up about 47% on September, much like last year's 54% rise. No cause is proven.");
    const n = await narrateStrategy(p, "Explain the change in revenue", answer());
    expect(n.status).toBe("narrated");
    expect(p.seen[0]).toContain("Computed answer: Net revenue last month");
  });

  it("rejects wording with a figure that is not in the answer, and keeps it to show on request", async () => {
    const n = await narrateStrategy(fake("Revenue rose 52% in October."), "Explain the change in revenue", answer());
    expect(n.status).toBe("rejected");
    expect(n.reason).toMatch(/"52"/);
    expect(n.text).toBe("Revenue rose 52% in October.");
  });

  it("rejects causal wording when the operators named no cause", async () => {
    const n = await narrateStrategy(fake("Revenue rose 47% because of the Autumn layers email."), "Explain the change in revenue", answer());
    expect(n.status).toBe("rejected");
    expect(n.reason).toMatch(/named a cause/);
  });

  it("allows causal wording when the operators named the cause", async () => {
    const cause = answer({ label: "DE price change", text: "DE price change is the cause. Average order value was € 278,45, up 56,0%.", evidence: { grade: "Supported", cause: "EVT-DE-PRICE", checks: { dataQuality: true, placebo: true, comparison: true } } });
    const n = await narrateStrategy(fake("Order value rose 56% because of the July price change."), "Why did German average order value rise in July?", cause);
    expect(n.status).toBe("narrated");
  });
});

describe("key findings", () => {
  const withSeason = answer({ keyFindings: [{ what: "the move: up 47,4%", figures: ["47,4%"] }, { what: "the season: a year earlier the same months moved +54,3%", figures: ["54,3%"] }] });
  it("rejects a retelling that drops the season finding", async () => {
    const n = await narrateStrategy(fake("Net revenue rose 47% from € 33.576 to € 49.477. No cause is proven."), "Explain the change in revenue", withSeason);
    expect(n.status).toBe("rejected");
    expect(n.reason).toMatch(/left out the season/);
  });
  it("accepts it when the season is kept, rounded", async () => {
    const n = await narrateStrategy(fake("Revenue rose 47%, much like the 54% rise a year earlier, so it is mostly the season. No cause is proven."), "Explain the change in revenue", withSeason);
    expect(n.status).toBe("narrated");
  });
});
