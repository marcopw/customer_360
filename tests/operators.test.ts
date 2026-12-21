import { describe, expect, it } from "vitest";
import { answerDeterministic } from "@/lib/agent/planner";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import { decomposeChildren, decomposeMixRate, detectNode, identityGaps } from "@/lib/strategy/measure";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const r = runPipeline();

describe("detect and decompose", () => {
  it("keeps product identities after counts are aggregated", () => {
    expect(identityGaps(r.weeklyFacts)).toEqual([]);
  });

  it("adds decompose contributions back to the parent change", () => {
    const split = decomposeChildren(r.weeklyFacts, "net_revenue", "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30");
    expect(split).not.toBeNull();
    expect(split!.parts.reduce((s, p) => s + p.value, 0)).toBeCloseTo(split!.change, 5);
    const mix = decomposeMixRate(r.weeklyFacts, "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30");
    expect(mix.mix + mix.rate).toBeCloseTo(mix.change, 5);
  });

  it("answers detect and decompose through compiled SQL", async () => {
    const agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts);
    const db = agentDbFor(agent.con);
    const detected = detectNode(r.weeklyFacts, "net_revenue", "2026-10-01", "2026-10-31");
    const a = await answerDeterministic("Is net revenue outside its normal range last month?", DEFAULT_ONTOLOGY, db, "analyst");
    expect(a.status).toBe("answered");
    expect(a.plan?.intent).toBe("detect");
    expect(a.label).toBe(detected?.outside ? "outside" : "inside");
    const split = decomposeChildren(r.weeklyFacts, "net_revenue", "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30");
    const b = await answerDeterministic("Decompose the change in net revenue last month", DEFAULT_ONTOLOGY, db, "analyst");
    expect(b.status).toBe("answered");
    expect(b.plan?.intent).toBe("decompose");
    expect(b.value).toBeCloseTo(split!.change, 4);
    const mixAnswer = await answerDeterministic("Was the change in net revenue last month mix or rate?", DEFAULT_ONTOLOGY, db, "analyst");
    expect(mixAnswer.status).toBe("answered");
    const parts = mixAnswer.text.match(/mix (-?\d+(?:\.\d+)?), rate (-?\d+(?:\.\d+)?)/);
    expect(parts).not.toBeNull();
    expect(Number(parts![1]) + Number(parts![2])).toBeCloseTo(mixAnswer.value!, 1);
    agent.close();
  });
});
