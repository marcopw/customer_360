import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runGoal } from "@/lib/agent/goal";
import { AS_OF_DATE } from "@/lib/agent/calendar";
import { answerDeterministic, planQuestion } from "@/lib/agent/planner";
import type { AgentDb } from "@/lib/agent/types";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { eur } from "@/lib/money";
import { runPipeline } from "@/lib/pipeline";
import { buildGoal } from "@/lib/strategy/goal";
import { SHARED_METRICS, sharedDefinition } from "@/lib/strategy/shared-metrics";
import { measureSql } from "@/lib/strategy/measures";
import type { StrategyModel } from "@/lib/strategy/types";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const plan = (q: string) => planQuestion(q, DEFAULT_ONTOLOGY);

describe("goal questions", () => {
  it.each(["Will we make the June goal?", "Are we on track for our goal?", "Are we on track?", "What is our goal?", "How far are we from the goal?", "Will we hit the net revenue target?", "Do we reach the goal by 30 June 2027?"])("plans %s", (q) => {
    expect(plan(q).plan).toMatchObject({ intent: "goal" });
  });
  it("does not bend other questions into the goal", () => {
    expect(plan("Will we make the March goal?").reason).toMatch(/runs to 30 June 2027/);
    expect(plan("Will we make the goal in 2028?").reason).toMatch(/2028/);
    expect(plan("Will we make the goal in Belgium?").reason).toMatch(/all countries together/);
    expect(plan("How can we reach our goal?").reason).toMatch(/What should we do/);
    expect(plan("Will we make the goal for champions?").reason).toMatch(/champions/);
    expect(plan("Will we make the goal for champions?").plan).toBeNull();
    expect(plan("Build a target audience of lapsed customers").plan?.intent).not.toBe("goal");
  });
});

describe("one goal and one revenue everywhere", () => {
  let close: () => void;
  let db: AgentDb;
  const r = runPipeline();
  beforeAll(async () => {
    const a = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    close = a.close;
    db = agentDbFor(a.con);
  }, 120_000);
  afterAll(() => close?.());

  it("answers with the scorecard's own forecast, for every role", async () => {
    const g = buildGoal(r.orderFacts, DEFAULT_STRATEGY, AS_OF_DATE);
    for (const role of ["analyst", "marketer", "steward"] as const) {
      const a = await answerDeterministic("Will we make the June goal?", DEFAULT_ONTOLOGY, db, role);
      expect(a).toMatchObject({ status: "answered", label: "at risk", unit: "eur" });
      expect(a.value).toBe(Math.round(g.forecast!.total));
      expect(a.text).toContain(eur(g.scopes[0].target));
    }
  });
  it("uses the approved model that is sent along", async () => {
    const low: StrategyModel = { ...DEFAULT_STRATEGY, goal: { ...DEFAULT_STRATEGY.goal, target: { ...DEFAULT_STRATEGY.goal.target, value: -0.3 } } };
    expect(await answerDeterministic("Will we make the goal?", DEFAULT_ONTOLOGY, db, "analyst", low)).toMatchObject({ label: "on track" });
  });
  it("tells how an ended goal went, and abstains when days can't add up to the goal", async () => {
    const goal = (g: Partial<StrategyModel["goal"]>, more: Partial<StrategyModel> = {}) => runGoal(db, "analyst", [], { ...DEFAULT_STRATEGY, ...more, goal: { ...DEFAULT_STRATEGY.goal, ...g } });
    expect((await goal({ startDate: "2026-07-01", date: "2026-09-30" })).label).toMatch(/^goal (reached|missed)$/);
    expect(await goal({ startDate: undefined })).toMatchObject({ status: "abstained" });
    const customers = DEFAULT_STRATEGY.nodes.find((n) => n.binding === "customers")!;
    expect((await goal({ nodeId: customers.id })).text).toMatch(/distinct customers/);
  });

  it("defines the shared numbers as the ontology does", () => {
    for (const id of Object.keys(SHARED_METRICS)) expect(sharedDefinition(id, DEFAULT_STRATEGY.measures, DEFAULT_ONTOLOGY), id).toMatchObject({ same: true });
    const edited = structuredClone(DEFAULT_ONTOLOGY);
    edited.metrics.find((m) => m.id === "order_revenue")!.calc = { kind: "sum", property: "order_is_placed" };
    expect(sharedDefinition("revenue_eur", DEFAULT_STRATEGY.measures, edited)).toMatchObject({ same: false });
    expect(sharedDefinition("repeat_orders", DEFAULT_STRATEGY.measures, DEFAULT_ONTOLOGY)).toBeNull();
  });
  it("gives the same revenue, orders and order value in Ask and in the tree", async () => {
    const ask = { revenue_eur: "What is total revenue last month?", orders: "How many orders last month?", aov_eur: "What is the average order value last month?" };
    for (const [id, q] of Object.entries(ask)) {
      const a = await answerDeterministic(q, DEFAULT_ONTOLOGY, db, "analyst");
      const [row] = await db.query(`SELECT ${measureSql(id, DEFAULT_STRATEGY.measures)} AS v FROM analyst.order_facts WHERE order_date BETWEEN '2026-10-01' AND '2026-10-31'`, {}, "analyst");
      expect(a.value, q).toBeCloseTo(Number(row.v), 2);
    }
  });
});
