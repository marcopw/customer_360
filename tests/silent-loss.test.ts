import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "@/lib/agent/executor";
import { answerDeterministic, planQuestion } from "@/lib/agent/planner";
import type { AgentDb, Plan } from "@/lib/agent/types";
import { validatePlan } from "@/lib/agent/validate";
import { V3 } from "@/lib/ontology/versions";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });
const planned = (q: string) => planQuestion(q, V3);

describe("the parser declines rather than lose part of the question (ADR 0047)", () => {
  it.each([
    ["How many customers in Amsterdam or Rotterdam are active?", /has no "or"/],
    ["How many customers live in Gent, Leuven or Brussel?", /has no "or"/],
    ["How many customers spend between 500 and 1000 euros?", /can't fit "500"/],
    ["How many orders above 500 euros did we get?", /can't fit "500"/],
    ["Give me the 5 champions with the highest churn risk", /can't fit "5"/],
    ["What is the share of returned orders per channel?", /asks for a percentage/],
    ["What percentage of orders gets returned in Belgium?", /which orders the percentage is of/],
    ["Did we get fewer orders last quarter?", /"fewer" compares/],
  ])("%s", (q, why) => {
    const r = planned(q);
    expect(r.plan).toBeNull();
    expect(r.reason).toMatch(why);
  });
  it("keeps what it could already answer", () => {
    expect(planned("How many customers have a lifetime value over 500 euros?").plan).toMatchObject({ filters: [{ property: "lifetime_value", op: ">", value: 500 }] });
    expect(planned("Top 5 customers by lifetime value").plan).toMatchObject({ rank: { limit: 5 } });
    expect(planned("What percentage of our customers are champions?").plan).toMatchObject({ compare: "share_of_total" });
    expect(planned("How many fulfilled orders in the last 90 days?").plan).toMatchObject({ period: { label: "last 90 days" } });
    expect(planned("How many customers have more than 3 orders?").plan).not.toBeNull();
  });
});

describe("conditions that exclude each other are rejected for every engine", () => {
  const messages = (p: Partial<Plan>) => validatePlan(plan({ metric: "customer_count", ...p }), V3).map((x) => x.message).join(" ");
  it("two values of a property that holds one", () => {
    expect(messages({ filters: [{ property: "city", op: "=", value: "Amsterdam" }, { property: "city", op: "=", value: "Rotterdam" }] })).toMatch(/has no "or"/);
    expect(messages({ filters: [{ property: "city", op: "=", value: "Amsterdam" }, { property: "city", op: "=", value: "amsterdam" }] })).toBe("");
    expect(messages({ filters: [{ property: "categories_bought", op: "contains", value: "tents" }, { property: "categories_bought", op: "contains", value: "footwear" }] })).toBe("");
  });
  it("two segments nobody is in together", () => {
    expect(messages({ segments: ["champions", "lapsed"] })).toMatch(/No customer is in both/);
    expect(messages({ segments: ["high_value", "at_risk"] })).toBe("");
  });
});

describe("highest and lowest are looked up", () => {
  let db: AgentDb;
  let close: () => void;
  let r: PipelineOutput;
  beforeAll(async () => {
    r = runPipeline();
    const agent = await openAgentDb(r.lite, r.orderFacts);
    db = agentDbFor(agent.con);
    close = agent.close;
  }, 60_000);
  afterAll(() => close());
  const ask = (q: string) => answerDeterministic(q, V3, db, "analyst");

  it("the month with the most orders is November, not January", async () => {
    const perMonth = new Map<string, number>();
    for (const o of r.orderFacts) if (o.orderDate.startsWith("2026") && o.status !== "cancelled") perMonth.set(o.orderDate.slice(0, 7), (perMonth.get(o.orderDate.slice(0, 7)) ?? 0) + 1);
    const [month, n] = [...perMonth].sort((a, b) => b[1] - a[1])[0];
    const a = await ask("Which month had the most orders this year?");
    expect([a.label, a.value]).toEqual([month, n]);
    expect(month).toBe("2026-11");
    // the months keep calendar order, and the chart marks the winner
    expect(a.groups![0].key).toBe("2026-01");
    expect(JSON.stringify(a.chart)).toMatch(/2026-11/);
  });
  it("lowest and highest give opposite ends", async () => {
    const low = await ask("Which country has the lowest average order value?");
    const high = await ask("Which country has the highest average order value?");
    const values = low.groups!.filter((g) => g.key !== "Unknown").map((g) => g.value);
    expect(low.value).toBe(Math.min(...values));
    expect(high.value).toBe(Math.max(...values));
    expect(low.text).toMatch(/is lowest on/);
  });
  it("a spread over months names the real highest and lowest month", async () => {
    const a = await execute(plan({ intent: "group", metric: "orders", groupBy: "order_month", compare: "spread", period: { from: "2026-01-01", to: "2026-11-30", label: "this year" } }), { ontology: V3, role: "analyst", engine: "deterministic", db });
    const sorted = [...a.groups!].sort((x, y) => y.value - x.value);
    expect(a.status).toBe("answered");
    expect(a.text).toContain(sorted[0].key);
    expect(a.text).toContain(sorted.at(-1)!.key);
  });
});
