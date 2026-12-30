import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { critique, critiqueText } from "@/lib/agent/critic";
import { answerDeterministic } from "@/lib/agent/planner";
import type { AgentAnswer } from "@/lib/agent/types";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

/** Seeded overclaims (slice 3.4): each doctored copy of a real answer must be caught. */
describe("what-next critic", () => {
  let close: () => void;
  let memo: AgentAnswer;
  let design: AgentAnswer;
  beforeAll(async () => {
    const r = runPipeline();
    const a = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    close = a.close;
    const db = agentDbFor(a.con);
    memo = await answerDeterministic("What should we do to grow net revenue in Belgium?", DEFAULT_ONTOLOGY, db, "marketer");
    design = await answerDeterministic("Design a test for the seasonal email in the Netherlands", DEFAULT_ONTOLOGY, db, "marketer");
  }, 120_000);
  afterAll(() => close?.());
  const crit = (a: AgentAnswer, role: "marketer" | "analyst" = "marketer") => critique(a, "", role, "Belgium");

  it("passes the real memo and test design, and says which rules ran", () => {
    expect(memo.status).toBe("answered");
    expect(memo.critic).toMatchObject({ findings: [] });
    expect(memo.critic!.rules).toHaveLength(4);
    expect(design.critic).toMatchObject({ findings: [] });
    expect(memo.trace.some((t) => t.step === "Critic" && /^Passed/.test(t.detail))).toBe(true);
  });
  it("catches a figure no computed value supports", () => {
    expect(crit({ ...memo, text: `${memo.text} That adds € 9.999 a month.` }).join(" ")).toMatch(/"9.999"/);
  });
  it("catches a promise on Associated evidence", () => {
    expect(crit({ ...memo, text: `${memo.text} The seasonal email will grow revenue.` }).join(" ")).toMatch(/"will grow" on Associated evidence/);
    expect(critiqueText("This is proven to work.", design, "")).toHaveLength(1);
  });
  it("catches a recommendation below Tested without a test", () => {
    const top = { ...memo.options![0], verdict: "roll_out" as const, test: undefined };
    expect(crit({ ...memo, options: [top, ...memo.options!.slice(1)] }).join(" ")).toMatch(/without a random holdout/);
    const tiny = { ...memo.options![0], verdict: "roll_out" as const, test: { ...memo.options![0].test!, holdout: 2 } };
    expect(crit({ ...memo, options: [tiny, ...memo.options!.slice(1)] }).join(" ")).toMatch(/without a random holdout/);
    const untestable = { ...memo.options![0], verdict: "test_first" as const, test: { ...memo.options![0].test!, feasible: false } };
    expect(crit({ ...memo, options: [untestable, ...memo.options!.slice(1)] }).join(" ")).toMatch(/without a test that can tell/);
  });
  it("catches an option that breaks a limit or the role's rights", () => {
    const top = { ...memo.options![0], sizeValue: 9 };
    expect(crit({ ...memo, options: [top, ...memo.options!.slice(1)] }).join(" ")).toMatch(/breaks a limit/);
    expect(crit(memo, "analyst").join(" ")).toMatch(/may not propose/);
    expect(crit({ ...design, testPlan: { ...design.testPlan!, holdoutPct: 5 } }).join(" ")).toMatch(/below the minimum/);
  });
});
