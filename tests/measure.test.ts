import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic, planQuestion } from "../src/lib/agent/planner";
import { listCampaigns } from "../src/lib/agent/measure";
import { DEFAULT_ONTOLOGY } from "../src/lib/ontology/versions";
import { runPipeline } from "../src/lib/pipeline";
import { agentDbFor } from "../src/lib/warehouse/agent-db";
import { openAgentDb } from "../src/lib/warehouse/agent-layer";
import type { AgentDb } from "../src/lib/agent/types";

describe("measure planner", () => {
  it.each([
    ["Did the Dutch spring email work?", "CMP-NL-SPRING-26"],
    ["What was the ROI of the autumn email?", "CMP-DE-AUTUMN-26"],
    ["Did the German autumn email campaign pay off?", "CMP-DE-AUTUMN-26"],
  ])("plans %s", (q, id) => {
    expect(planQuestion(q, DEFAULT_ONTOLOGY).plan).toMatchObject({ intent: "measure", cause: id });
  });

  it("refuses a campaign in the wrong country, an unknown word, and leaves why questions alone", () => {
    expect(planQuestion("Did the Belgian spring email work?", DEFAULT_ONTOLOGY).plan).toBeNull();
    expect(planQuestion("Did the Dutch spring email work for loyal women?", DEFAULT_ONTOLOGY).unknown).toContain("women");
    expect(planQuestion("Why did the spring email work?", DEFAULT_ONTOLOGY).plan?.intent).not.toBe("measure");
  });
});

describe("measure operator", () => {
  let db: AgentDb;
  let close = () => {};
  beforeAll(async () => {
    const r = runPipeline();
    const a = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    db = agentDbFor(a.con);
    close = a.close;
  });
  afterAll(() => close());

  it("reports the zero-effect campaign as no effect, despite its before-and-after rise", async () => {
    const a = await answerDeterministic("Did the German autumn email work?", DEFAULT_ONTOLOGY, db, "analyst");
    expect(a.measure).toMatchObject({ verdict: "no_effect", grade: "Associated", lever: "spring_email" });
    expect(a.measure!.treatedMean).toBeGreaterThan(a.measure!.before.treated * 1.5);
    expect(a.text).toMatch(/that rise was not the email/);
    expect(a.text).toMatch(/return on margin/);
  });

  it("keeps the planted Dutch uplift inside its interval and does not call it no effect", async () => {
    const m = (await answerDeterministic("Did the Dutch spring email work?", DEFAULT_ONTOLOGY, db, "analyst")).measure!;
    expect(m.low).toBeLessThan(0.146);
    expect(m.high).toBeGreaterThan(0.146);
    expect(m.verdict).toBe("inconclusive");
    expect(m.costEur).toBeCloseTo(m.treated * 0.04 + 600, 6);
  });

  it("claims no uplift without a random holdout", async () => {
    const a = await answerDeterministic("Did the Sinterklaas gift guide work?", DEFAULT_ONTOLOGY, db, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.measure).toBeUndefined();
    expect(a.text).toMatch(/no random holdout/);
  });

  it("lists measured campaigns first and the rest without an uplift claim", async () => {
    const rows = await listCampaigns(db, "analyst");
    expect(rows.slice(0, 2).map((r) => r.id).sort()).toEqual(["CMP-DE-AUTUMN-26", "CMP-NL-SPRING-26"]);
    expect(rows.filter((r) => r.measured).length).toBe(2);
    expect(rows.find((r) => r.id === "CMP-SINT-26")).toMatchObject({ measured: null, note: expect.stringMatching(/no random holdout/) });
  });
});
