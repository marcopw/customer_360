import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic } from "@/lib/agent/planner";
import type { AgentDb } from "@/lib/agent/types";
import { buildGoldenSet, CHART_EXPECT, REQUIRED_IDS } from "@/lib/evals/golden";
import { runEvals } from "@/lib/evals/runner";
import { V3 } from "@/lib/ontology/versions";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { agentDbFor } from "@/lib/warehouse/agent-db";

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

describe("eval gate: required acceptance questions (R-EVAL-2)", () => {
  let r: PipelineOutput;
  let db: AgentDb;
  let close = () => {};
  beforeAll(async () => {
    r = runPipeline();
    const agent = await openAgentDb(r.lite, r.orderFacts);
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 60_000);
  afterAll(() => close());

  it("every required id is in the golden set and every chart expectation names a golden question", () => {
    const ids = new Set(buildGoldenSet(r.lite, r.orderFacts).map((q) => q.id));
    expect(REQUIRED_IDS.filter((id) => !ids.has(id))).toEqual([]);
    expect(Object.keys(CHART_EXPECT).filter((id) => !ids.has(id))).toEqual([]);
  });

  it("passes every required question on the governed ontology, with no personal data in analyst answers", async () => {
    const run = await runEvals(buildGoldenSet(r.lite, r.orderFacts), V3, db, "analyst");
    expect(run.cases.filter((c) => REQUIRED_IDS.includes(c.id) && !c.passed).map((c) => `${c.id}: ${c.failure}`)).toEqual([]);
    expect(run.cases.filter((c) => EMAIL.test(JSON.stringify(c.answer))).map((c) => c.id)).toEqual([]);
  });

  it("period and order answers never carry personal values, and a period never lists customers", async () => {
    for (const q of ["Show revenue by channel last month", "Show revenue by month this year", "How did revenue change last month?", "Which store has the most revenue?"]) {
      const a = await answerDeterministic(q, V3, db, "analyst");
      expect(a.status, q).toBe("answered");
      expect(JSON.stringify({ text: a.text, table: a.table, groups: a.groups, chart: a.chart }), q).not.toMatch(/@|K-\d{5}/);
    }
    // a customer list is a current snapshot: a period on it abstains rather than listing anyone
    const list = await answerDeterministic("List lapsed customers last month", V3, db, "analyst");
    expect(list.status).toBe("abstained");
    expect(list.table).toBeUndefined();
  });
});
