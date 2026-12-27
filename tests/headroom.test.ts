/** Issue #30, slice 2.2: the headroom operator sizes growth opportunities against benchmarks, in euros, on the tree's formula. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic } from "@/lib/agent/planner";
import { benchmarkFile } from "@/lib/agent/headroom";
import { KESTREL_DATASET, withDataset } from "@/lib/dataset/config";
import { runPipeline } from "@/lib/pipeline";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { headroomAnswerKey } from "@/lib/strategy/headroom-key";
import type { AgentDb } from "@/lib/agent/types";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

describe("headroom operator", () => {
  let db: AgentDb;
  let close = () => {};
  let withheld = 0;
  beforeAll(async () => {
    const r = runPipeline();
    withheld = headroomAnswerKey(r.causal).withheldRevenue;
    const agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 120_000);
  afterAll(() => close());
  const ask = (q: string) => answerDeterministic(q, DEFAULT_ONTOLOGY, db, "analyst");

  it("answers Marco's question: German orders per customer first, in the same range as the planted gap", async () => {
    const a = await ask("Compare Germany and the Netherlands in terms of growth opportunities in january to june");
    expect(a.status).toBe("answered");
    expect(a.plan?.intent).toBe("headroom");
    expect(a.plan?.country).toBe("Germany");
    expect(a.plan?.benchmarkCountry).toBe("Netherlands");
    expect(a.label).toBe("Orders per customer");
    expect(a.value!).toBeGreaterThan(0.5 * withheld);
    expect(a.value!).toBeLessThan(1.5 * withheld);
    expect(a.text).toMatch(/not forecasts/);
  });

  it("uses the last 90 days when no period is named, and says so", async () => {
    const a = await ask("Compare Germany and the Netherlands in terms of growth opportunities");
    expect(a.plan?.period?.label).toBe("last 90 days");
    expect(a.text).toMatch(/last 90 days/);
  });

  it("flags a benchmark country whose figure includes its own calendar event", async () => {
    const a = await ask("Compare Germany and the Netherlands in terms of growth opportunities");
    expect(a.text).toMatch(/Germany's figure includes DE price change/);
  });

  it("says there is no headroom when the country leads on the node asked", async () => {
    const a = await ask("What is the headroom for German average order value last month?");
    expect(a.status).toBe("answered");
    expect(a.value ?? 0).toBe(0);
    expect(a.text).toMatch(/level with or ahead/);
  });

  it("refuses a headroom question without a country", async () => {
    const a = await ask("What are our growth opportunities?");
    expect(a.status).not.toBe("answered");
  });

  it("falls back to best-country benchmarks on every rate node when no file is configured", async () => {
    const f = await withDataset({ ...KESTREL_DATASET, id: "other" }, () => benchmarkFile());
    expect(f.benchmarks.length).toBeGreaterThan(0);
    expect(f.benchmarks.every((b) => b.kind === "internal_best")).toBe(true);
  });
});
