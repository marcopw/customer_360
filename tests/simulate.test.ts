/** Issue #30, slice 2.3: simulate a lever through the tree, with side effects, limits per country and role, as a range. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic } from "@/lib/agent/planner";
import { leverLimit } from "@/lib/agent/simulate";
import type { AgentDb } from "@/lib/agent/types";
import { runPipeline } from "@/lib/pipeline";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { validateStrategy } from "@/lib/strategy/validate";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const lever = (id: string) => DEFAULT_STRATEGY.levers.find((l) => l.id === id)!;

describe("lever limits", () => {
  it("refuses beyond the country's cap, outside the role, and without sizing", () => {
    expect(leverLimit(lever("price_change"), "Germany", 5, "steward")).toBeNull();
    expect(leverLimit(lever("price_change"), "Germany", 6, "steward")).toMatch(/5% price change limit for Germany/);
    expect(leverLimit(lever("price_change"), "Netherlands", -10, "steward")).toBeNull();
    expect(leverLimit(lever("price_change"), "Germany", 5, "marketer")).toMatch(/Only an analyst or a steward may simulate/);
    expect(leverLimit(lever("price_change"), "Germany", 5, "analyst")).toBeNull();
    // a draft saved before the simulate right existed: only its proposers may simulate
    const old = { ...lever("price_change"), scope: { ...lever("price_change").scope, roles: { propose: ["steward" as const], approve: ["steward" as const] } } };
    expect(leverLimit(old, "Germany", 5, "analyst")).toMatch(/Only a steward/);
    expect(leverLimit(lever("spring_email"), "Germany", 2, "marketer")).toMatch(/limit of 1 for Germany/);
    expect(leverLimit({ ...lever("spring_email"), sizing: undefined }, "Belgium", 1, "marketer")).toMatch(/no sizing/);
  });

  it("validates sizing against the limits", () => {
    const bad = { ...DEFAULT_STRATEGY, levers: [{ ...lever("spring_email"), sizing: { unit: "pct" as const, testedSize: 0 } }] };
    const issues = validateStrategy(bad);
    expect(issues).toContain("lever spring_email needs a positive tested size");
    expect(issues.some((i) => /sized in percent but NL allows no price change/.test(i))).toBe(true);
  });
});

describe("simulate operator", () => {
  let db: AgentDb;
  let close = () => {};
  beforeAll(async () => {
    const r = runPipeline();
    const agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 120_000);
  afterAll(() => close());

  it("gives a range for a price rise, with the frequency side effect pulling the other way", async () => {
    const a = await answerDeterministic("What if we raise prices in Germany by 5%?", DEFAULT_ONTOLOGY, db, "steward");
    expect(a.status).toBe("answered");
    expect(a.plan).toMatchObject({ intent: "simulate", lever: "price_change", size: 5, country: "Germany" });
    const [low, high] = a.groups!.map((g) => g.value);
    expect(low).toBeLessThan(a.value!);
    expect(high).toBeGreaterThan(a.value!);
    expect(a.text).toMatch(/Orders per customer −/);
    expect(a.text).toMatch(/not a forecast/);
    expect(a.evidence?.grade).toBe("Associated");
  });

  it("reads a price cut as negative", async () => {
    const a = await answerDeterministic("What if we cut prices in Belgium by 5%?", DEFAULT_ONTOLOGY, db, "steward");
    expect(a.plan?.size).toBe(-5);
  });

  it("sizes an email lever on customers who may be contacted, from the holdout", async () => {
    const a = await answerDeterministic("Simulate the seasonal email campaign in the Netherlands at 1 contact per month", DEFAULT_ONTOLOGY, db, "marketer");
    expect(a.status).toBe("answered");
    expect(a.text).toMatch(/customers who may be contacted/);
    expect(a.text).toMatch(/random holdout/);
  });

  it("refuses beyond a limit or a role, with the lever-scope policy", async () => {
    const over = await answerDeterministic("What if we send 2 seasonal emails a month in Germany?", DEFAULT_ONTOLOGY, db, "marketer");
    expect(over.status).toBe("refused");
    expect(over.policies).toContain("lever-scope");
    const role = await answerDeterministic("What if we raise prices in Germany by 5%?", DEFAULT_ONTOLOGY, db, "marketer");
    expect(role.status).toBe("refused");
    const analyst = await answerDeterministic("What if we raise prices in Germany by 5%?", DEFAULT_ONTOLOGY, db, "analyst");
    expect(analyst.status).toBe("answered");
    expect(analyst.text).toMatch(/A steward has to approve it/);
  });

  it("asks for a size and a country instead of guessing", async () => {
    expect((await answerDeterministic("What if we raise prices in Germany?", DEFAULT_ONTOLOGY, db, "steward")).status).not.toBe("answered");
    expect((await answerDeterministic("What if we raise prices by 5%?", DEFAULT_ONTOLOGY, db, "steward")).status).not.toBe("answered");
  });
});
