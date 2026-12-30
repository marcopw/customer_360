import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic, planQuestion } from "@/lib/agent/planner";
import type { AgentDb } from "@/lib/agent/types";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

describe("test design planning", () => {
  it("plans a test of one lever in one country", () => {
    expect(planQuestion("Design a test for the seasonal email in Belgium", DEFAULT_ONTOLOGY).plan).toMatchObject({ intent: "test_design", lever: "spring_email", country: "Belgium" });
    expect(planQuestion("How should we test the seasonal email in the Netherlands?", DEFAULT_ONTOLOGY).plan).toMatchObject({ intent: "test_design", country: "Netherlands" });
  });
  it("asks for a lever and a country", () => {
    expect(planQuestion("Design a test in Belgium", DEFAULT_ONTOLOGY).reason).toMatch(/Name a lever/);
    expect(planQuestion("Design a test for the seasonal email", DEFAULT_ONTOLOGY).reason).toMatch(/needs a country/);
  });
});

describe("test design on the planted data", () => {
  let close: () => void;
  let db: AgentDb;
  beforeAll(async () => {
    const r = runPipeline();
    const a = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    close = a.close;
    db = agentDbFor(a.con);
  }, 120_000);
  afterAll(() => close?.());

  it("tests the seasonal email in the Netherlands on repeat orders, with a holdout of at least 10% and a review date", async () => {
    const a = await answerDeterministic("Design a test for the seasonal email in the Netherlands", DEFAULT_ONTOLOGY, db, "marketer");
    const t = a.testPlan!;
    expect(t).toMatchObject({ feasible: true, metric: "repeat orders per customer", countries: ["Netherlands"] });
    expect(t.holdoutPct).toBeGreaterThanOrEqual(10);
    expect(t.holdout).toBeGreaterThanOrEqual(5);
    expect(t.detectable).toBeLessThanOrEqual(t.expected);
    expect(t.review > t.start).toBe(true);
    expect(a.text).toMatch(/review it on/);
  }, 60_000);
  it("pools Belgium with another country because Belgium alone is too small, and says so with numbers", async () => {
    const t = (await answerDeterministic("Design a test for the seasonal email in Belgium", DEFAULT_ONTOLOGY, db, "marketer")).testPlan!;
    expect(t.feasible).toBe(true);
    expect(t.countries[0]).toBe("Belgium");
    expect(t.countries.length).toBeGreaterThan(1);
    expect(t.reason).toMatch(/Belgium alone is too small: even 6 months/);
  }, 60_000);
  it("says there are not enough customers to tell a 5% German price rise", async () => {
    const a = await answerDeterministic("Design a test for a price change in Germany", DEFAULT_ONTOLOGY, db, "steward");
    expect(a.testPlan).toMatchObject({ feasible: false, metric: "net revenue per customer" });
    expect(a.text).toMatch(/Not enough customers to tell/);
  }, 60_000);
  it("has nothing to size for the decoy, and refuses a role that may not propose the lever", async () => {
    expect((await answerDeterministic("Design a test for the loyalty points promotion in Belgium", DEFAULT_ONTOLOGY, db, "marketer")).text).toMatch(/not confounded/);
    const a = await answerDeterministic("Design a test for the seasonal email in Germany", DEFAULT_ONTOLOGY, db, "analyst");
    expect(a.status).toBe("refused");
    expect(a.policies).toContain("lever-scope");
  }, 60_000);
});
