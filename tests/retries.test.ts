import { describe, expect, it } from "vitest";
import { answerWithProvider, CAPS, type Provider } from "../src/lib/agent/llm/shared";
import { droppedParts, isLooser } from "../src/lib/agent/llm/retries";
import type { DataRow, Plan } from "../src/lib/agent/types";
import { V3 } from "../src/lib/ontology/versions";

// 20 customers in Noord-Holland with skewed revenue (one big spender), 10 elsewhere
const rows: DataRow[] = [
  ...Array.from({ length: 20 }, (_, i) => ({ id: `K-${String(i + 1).padStart(5, "0")}`, name: "Ann Bee", region: "Noord-Holland", revenue: i === 0 ? 1000 : 100, clv: 100, segment: "Loyal" })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `K-${String(i + 21).padStart(5, "0")}`, name: "Bo Cee", region: "Utrecht", revenue: 50, clv: 100, segment: "Loyal" })),
];

const QUESTION = "How many customers in percentage vs the total comprise 20 percent of revenue in north holland";
const NH = [{ property: "region", op: "=", value: "Noord-Holland" }];

/** Replays a model that sends these plans in order and then writes `text` (empty = ran out of rounds). */
function replay(plans: unknown[], text = "", turns: number = CAPS.maxTurns): Provider {
  return {
    id: "mistral",
    label: "Mistral",
    model: "fake",
    vendor: "Test",
    keyEnv: "X",
    available: () => true,
    async loop({ runTool }) {
      for (const p of plans) await runTool(p);
      return { text, turns, usage: { input: 0, output: 0 } };
    },
  };
}

describe("answer selection across plan retries", () => {
  it("regression: does not answer the Noord-Holland Pareto question with a bare customer count", async () => {
    // the exact plans Mistral sent in production (2026-12-19)
    const plans = [
      { intent: "group", metric: "total_revenue", filters: NH, groupBy: "region", share: { property: "customer_revenue", order: "desc", percent: 20, perGroup: false }, compare: "spread" },
      { intent: "aggregate", metric: "customer_count", filters: NH, share: { property: "customer_revenue", order: "desc", percent: 20, perGroup: false } },
      { intent: "aggregate", metric: "customer_count", filters: NH },
    ];
    const a = await answerWithProvider(replay(plans), QUESTION, V3, rows, "analyst");
    expect(a.value).not.toBe(20);
    expect(a.text).not.toMatch(/Number of customers \(region Noord-Holland\): 20\b/);
    // the answered plans dropped the comparison of the rejected one, so the agent refuses
    expect(a.status).toBe("refused");
    expect(a.text).toMatch(/leaving out part of its earlier plan \(.*comparison/);
    expect(a.plan?.share).toBeDefined();
  });

  it("answers the same question correctly with one Pareto plan", async () => {
    const plan = { intent: "pareto", filters: NH, pareto: { property: "customer_revenue", percent: 20 } };
    const a = await answerWithProvider(replay([plan]), QUESTION, V3, rows, "analyst");
    expect(a.status).toBe("answered");
    // revenue 1000 + 19 × 100 = 2900; 20% = 580, reached by the one big spender: 1 of 20 customers (5%)
    expect(a.pareto).toMatchObject({ customers: 1, ofCustomers: 20, customerShare: 0.05 });
  });

  it("keeps the most complete answered plan as the answer when a later plan only fetches a total", async () => {
    const top = { intent: "aggregate", metric: "customer_count", filters: NH, share: { property: "customer_revenue", order: "desc", percent: 20, perGroup: false } };
    const total = { intent: "aggregate", metric: "customer_count", filters: NH };
    const a = await answerWithProvider(replay([top, total]), "how many of the top 20% by revenue are in Noord-Holland, out of all there", V3, rows, "analyst");
    expect(a.status).toBe("answered");
    expect(a.value).toBe(4);
    expect(a.plan?.share).toBeDefined();
    expect(a.trace.some((t) => t.step === "Pick answer")).toBe(true);
    expect(a.notice).toMatch(/ran out of rounds/);
  });

  it("lets the model quote the supporting total in its own wording", async () => {
    const top = { intent: "aggregate", metric: "customer_count", filters: NH, share: { property: "customer_revenue", order: "desc", percent: 20, perGroup: false } };
    const total = { intent: "aggregate", metric: "customer_count", filters: NH };
    const a = await answerWithProvider(replay([top, total], "4 of the 20 customers in Noord-Holland.", 2), "top 20% vs all in Noord-Holland", V3, rows, "analyst");
    expect(a.text).toBe("4 of the 20 customers in Noord-Holland.");
    expect(a.notice).toBeUndefined();
  });

  it("allows a retry that fixes a filter value or an unknown id", async () => {
    const bad = { intent: "aggregate", metric: "customer_count", filters: [{ property: "region", op: "=", value: "North Holland" }], segments: ["not_a_segment"] };
    const good = { intent: "aggregate", metric: "customer_count", filters: NH };
    const a = await answerWithProvider(replay([bad, good], "20 customers.", 2), "customers in north holland", V3, rows, "analyst");
    expect(a.status).toBe("answered");
    expect(a.value).toBe(20);
  });
});

describe("plan comparison", () => {
  const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });
  it("calls a plan looser only when it has a strict subset of the parts of the same question", async () => {
    const strict = plan({ metric: "customer_count", filters: [{ property: "region", op: "=", value: "Utrecht" }], share: { property: "customer_revenue", order: "desc", percent: 20, perGroup: false } });
    const bare = plan({ metric: "customer_count", filters: [{ property: "region", op: "=", value: "Utrecht" }] });
    expect(isLooser(bare, strict)).toBe(true);
    expect(isLooser(strict, bare)).toBe(false);
    expect(isLooser(plan({ metric: "total_revenue" }), strict)).toBe(false);
    expect(droppedParts(strict, bare)).toEqual(["the top/bottom operator"]);
  });
});
