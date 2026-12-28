/** Everyday wording for why questions, and which questions skip the language model for the strategy operators. */
import { describe, expect, it } from "vitest";
import { isStrategyQuestion, planQuestion } from "@/lib/agent/planner";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";

describe("strategy wording", () => {
  it("reads 'explain the revenue trend' as a why question on net revenue, last month by default", () => {
    const r = planQuestion("Explain the revenue trend", DEFAULT_ONTOLOGY);
    expect(r.plan).toMatchObject({ intent: "diagnose", node: "net_revenue", period: { label: "last month" } });
    expect(r.trace.some((t) => t.detail === "No period named: last month")).toBe(true);
  });

  it("keeps the longest node phrase: revenue per order is not net revenue", () => {
    expect(planQuestion("What is behind the revenue per order trend in october", DEFAULT_ONTOLOGY).plan?.node).toBe("revenue_per_order");
  });

  it("sends only strategy questions past the language model", () => {
    expect(isStrategyQuestion("Explain the revenue trend")).toBe(true);
    expect(isStrategyQuestion("Compare Germany and the Netherlands in terms of growth opportunities")).toBe(true);
    expect(isStrategyQuestion("Show revenue by month this year")).toBe(false);
    expect(isStrategyQuestion("How did revenue change last month")).toBe(false);
    expect(isStrategyQuestion("Which customers are the best ones in what region?")).toBe(false);
  });
});
