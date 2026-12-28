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

  it("reads cause words as a why question: reason, cause, drove, made, drivers", () => {
    for (const q of ["What is the reason for revenue change", "What caused the drop in reactivated customers in Belgium in october", "What drove the increase in average order value in Germany in july", "What are the drivers of net revenue", "What made repeat orders go up in the Netherlands in april", "Revenue dropped last month, what is the cause"]) {
      expect(planQuestion(q, DEFAULT_ONTOLOGY).plan?.intent, q).toBe("diagnose");
    }
    expect(planQuestion("What is the reason for revenue change", DEFAULT_ONTOLOGY).plan).toMatchObject({ node: "net_revenue", period: { label: "last month" } });
  });

  it("reads 'vs last quarter' as this quarter so far against last quarter", () => {
    const r = planQuestion("What is the reason for the revenue to improve vs last quarter", DEFAULT_ONTOLOGY);
    expect(r.plan).toMatchObject({ intent: "diagnose", node: "net_revenue", period: { label: "this quarter", from: "2026-10-01", to: "2026-11-30" } });
    expect(planQuestion("Why did revenue change in the last quarter", DEFAULT_ONTOLOGY).plan?.period?.label).toBe("last quarter");
  });

  it("keeps a move word without a cause word descriptive", () => {
    expect(isStrategyQuestion("How did revenue change last month")).toBe(false);
    expect(isStrategyQuestion("Did revenue increase this year")).toBe(false);
  });

  it("sends only strategy questions past the language model", () => {
    expect(isStrategyQuestion("Explain the revenue trend")).toBe(true);
    expect(isStrategyQuestion("Compare Germany and the Netherlands in terms of growth opportunities")).toBe(true);
    expect(isStrategyQuestion("Show revenue by month this year")).toBe(false);
    expect(isStrategyQuestion("How did revenue change last month")).toBe(false);
    expect(isStrategyQuestion("Which customers are the best ones in what region?")).toBe(false);
  });
});
