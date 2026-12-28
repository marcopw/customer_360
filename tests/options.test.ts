import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic, planQuestion } from "@/lib/agent/planner";
import type { AgentAnswer, AgentDb } from "@/lib/agent/types";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import { DECISION_SCENARIOS } from "@/lib/strategy/decision-key";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

describe("options memo planning", () => {
  it("plans 'what should we do' questions as an options memo for one country", () => {
    expect(planQuestion("What should we do to grow net revenue in Belgium?", DEFAULT_ONTOLOGY).plan).toMatchObject({ intent: "options", country: "Belgium" });
    expect(planQuestion("What are our options in the Netherlands?", DEFAULT_ONTOLOGY).plan).toMatchObject({ intent: "options", country: "Netherlands" });
  });
  it("asks for a country, and won't narrow to words it can't apply", () => {
    expect(planQuestion("What should we do to grow net revenue?", DEFAULT_ONTOLOGY).reason).toMatch(/needs a country/);
    expect(planQuestion("What should we do to grow repeat orders among champions in Belgium?", DEFAULT_ONTOLOGY).plan).toBeNull();
  });
});

describe("options memo on the planted scenarios", () => {
  let close: () => void;
  let db: AgentDb;
  const memo: Record<string, AgentAnswer> = {};
  beforeAll(async () => {
    const r = runPipeline();
    const a = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    close = a.close;
    db = agentDbFor(a.con);
    for (const s of DECISION_SCENARIOS) memo[s.id] = await answerDeterministic(s.question, DEFAULT_ONTOLOGY, db, s.role);
  }, 120_000);
  afterAll(() => close?.());

  it("recommends testing the seasonal email in Belgium, pooled, since its low end does not pay", () => {
    const top = memo.D1.options![0];
    expect(top).toMatchObject({ leverId: "spring_email", verdict: "test_first" });
    expect(top.net!.low).toBeLessThan(0);
    expect(top.net!.point).toBeGreaterThan(0);
    expect(top.test!.countries[0]).toBe("Belgium");
    expect(top.test!.holdoutPct).toBeGreaterThanOrEqual(10);
    expect(memo.D1.text).toMatch(/^Recommendation in Belgium/);
  });
  it("never recommends the decoy: its only past use overlapped the win-back programme", () => {
    const decoy = memo.D1.options!.find((o) => o.leverId === "points_promo")!;
    expect(decoy.verdict).toBe("dont");
    expect(decoy.reason).toMatch(/overlapped BE win-back programme/);
  });
  it("recommends the seasonal email in the Netherlands", () => {
    expect(memo.D2.options![0]).toMatchObject({ leverId: "spring_email", verdict: "test_first" });
  });
  it("recommends nothing to a steward in Germany: no test could tell a 5% price rise from zero", () => {
    expect(memo.D3.status).toBe("answered");
    expect(memo.D3.options!.every((o) => o.verdict === "dont")).toBe(true);
    expect(memo.D3.options![0].reason).toMatch(/no test could tell/);
    expect(memo.D3.text).toMatch(/none of the levers you may propose pays/);
  });
  it("has nothing to weigh for a role that may propose no lever", async () => {
    const a = await answerDeterministic("What should we do to grow net revenue in Belgium?", DEFAULT_ONTOLOGY, db, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/may not propose any lever/);
  });
});
