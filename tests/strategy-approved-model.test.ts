/** Slice 3.0 (issue #41): questions run on the visitor's Studio-approved strategy model when the browser sends one. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { answerDeterministic, isStrategyQuestion, planQuestion } from "@/lib/agent/planner";
import type { AgentDb } from "@/lib/agent/types";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import type { StrategyModel, TreeNode } from "@/lib/strategy/types";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { agentDbFor } from "@/lib/warehouse/agent-db";

vi.mock("server-only", () => ({}));

const edited = (patch: (m: StrategyModel) => void): StrategyModel => {
  const m = structuredClone(DEFAULT_STRATEGY);
  m.version = "1.1";
  patch(m);
  return m;
};
const planned: TreeNode = { id: "gift_cards", label: "Gift cards", description: "", unit: "count", grain: "week_country_segment", binding: null, formula: null, driverOf: "net_revenue", normalRange: { method: "trailing_weeks", weeks: 8 }, owner: "x" };

describe("the approved strategy model drives the strategy operators", () => {
  let db: AgentDb;
  let close = () => {};
  beforeAll(async () => {
    const r = runPipeline();
    const agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 60_000);
  afterAll(() => close());

  it("a new alias in the edited model is understood; the shipped model does not know it", () => {
    const m = edited((x) => x.nodes.find((n) => n.id === "net_revenue")!.aliases!.push("turnover"));
    expect(isStrategyQuestion("Explain the turnover trend")).toBe(false);
    expect(planQuestion("Explain the turnover trend", DEFAULT_ONTOLOGY, m).plan).toMatchObject({ intent: "diagnose", node: "net_revenue" });
  });

  it("a raised country limit lets a simulation through that the shipped limit refuses", async () => {
    const q = "What if we raise prices in Germany by 15%?";
    expect((await answerDeterministic(q, DEFAULT_ONTOLOGY, db, "analyst")).status).toBe("refused");
    const m = edited((x) => (x.levers.find((l) => l.id === "price_change")!.scope.constraintsByCountry.DE!.priceChangeCapPct = 20));
    expect((await answerDeterministic(q, DEFAULT_ONTOLOGY, db, "analyst", m)).status).toBe("answered");
  });

  it("a planned box abstains instead of failing", async () => {
    const m = edited((x) => x.nodes.push(planned));
    const a = await answerDeterministic("Why did gift cards fall in october", DEFAULT_ONTOLOGY, db, "analyst", m);
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/planned/);
  });

  it("the server refuses a posted model that fails the Studio checks", async () => {
    const { parseStrategy } = await import("@/lib/server/governance");
    expect(parseStrategy(undefined)).toBeUndefined();
    expect(parseStrategy(edited(() => {}))?.version).toBe("1.1");
    const bad = edited((x) => (x.measures = [...x.measures, { id: "evil", label: "x", unit: "eur", agg: "sum", column: "netEur; DROP TABLE x" as never, where: [] }]));
    expect(() => parseStrategy(bad)).toThrow(/Invalid strategy model/);
    expect(() => parseStrategy({ id: "x" })).toThrow(/Invalid strategy model/);
  });
});
