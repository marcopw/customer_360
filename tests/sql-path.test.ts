import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic } from "@/lib/agent/planner";
import { compileCustomerQuery } from "@/lib/agent/sql";
import type { AgentDb, Plan } from "@/lib/agent/types";
import { buildGoldenSet, type GoldenQuestion } from "@/lib/evals/golden";
import { V3 } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { agentDbFor } from "@/lib/warehouse/agent-db";

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });

let golden: GoldenQuestion[];
let inner: AgentDb & { statements: string[] };
let close = () => {};
/** Counts the rows every statement brings back into the process. */
let fetched: number[] = [];
const counting: AgentDb = {
  async query(sql, params, role) {
    const rows = await inner.query(sql, params, role);
    fetched.push(rows.length);
    return rows;
  },
};

beforeAll(async () => {
  const r = runPipeline();
  golden = buildGoldenSet(r.lite, r.orderFacts);
  const agent = await openAgentDb(r.lite, r.orderFacts);
  inner = agentDbFor(agent.con);
  close = agent.close;
}, 60_000);
afterAll(() => close());

describe("trusted answers run as compiled SQL (R-SQL-1, P1)", () => {
  it("answers a customer-grain aggregate with one SELECT over the role's view", async () => {
    inner.statements.length = 0;
    const a = await answerDeterministic("How many lapsed customers are in Rotterdam?", V3, inner, "analyst");
    expect(a.status).toBe("answered");
    expect(inner.statements).toHaveLength(1);
    expect(inner.statements[0]).toMatch(/FROM analyst\.customers c WHERE/);
    expect(a.trace.some((t) => t.step === "SQL")).toBe(true);
  });
  it("binds values as parameters, never as SQL text", () => {
    const q = compileCustomerQuery(plan({ metric: "customer_count", filters: [{ property: "city", op: "=", value: "Rotterdam' OR 1=1 --" }] }), V3, "analyst", { conditions: [{ p: V3.properties.find((p) => p.id === "city")!, c: { property: "city", op: "=", value: "Rotterdam' OR 1=1 --" } }] }, { kind: "aggregate" });
    expect(q.sql).not.toContain("Rotterdam");
    expect(Object.values(q.params)).toContain("Rotterdam' OR 1=1 --");
  });
});

describe("no full scan into the process (R-SQL-4, R-PERF-1, P2)", () => {
  it("the ask route never loads the profile table", () => {
    const route = readFileSync("src/app/api/ask/route.ts", "utf8");
    expect(route).not.toMatch(/getRowsFromDb|getLiteFromDb|profile_summary/);
    expect(route).toMatch(/getAgentDb/);
  });
  it("every golden answer fetches no more rows than it shows, within the latency budget", async () => {
    const times: number[] = [];
    for (const q of golden) {
      fetched = [];
      const t0 = performance.now();
      const a = await answerDeterministic(q.question, V3, counting, "analyst");
      times.push(performance.now() - t0);
      if (a.status !== "answered") continue;
      // what the answer itself carries: shown rows, groups (with the hidden ones), or a 101-point Pareto curve
      const shown = Math.max(a.table?.rows.length ?? 0, (a.groups?.length ?? 0) + (a.hiddenGroups ?? 0), a.pareto ? 101 : 0, a.ids?.length ?? 0, 1);
      for (const n of fetched) expect(n, `${q.id} fetched ${n} rows to show ${shown}`).toBeLessThanOrEqual(shown + 20);
    }
    const sorted = [...times].sort((x, y) => x - y);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    console.log(`golden set: ${golden.length} questions, p50 ${sorted[Math.floor(sorted.length / 2)].toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`);
    // target 300 ms on a normal runner; the hard rule is the row check above, so CI gets a generous allowance
    expect(p95).toBeLessThan(1500);
  });
});

describe("role check on compiled SQL (R-SQL-5, P3)", () => {
  it("refuses a statement that reaches another role's schema", async () => {
    const q = compileCustomerQuery(plan({ metric: "customer_count" }), V3, "steward", { conditions: [] }, { kind: "aggregate" });
    expect(q.sql).toMatch(/steward\.customers/);
    await expect(inner.query(q.sql, q.params, "analyst")).rejects.toThrow(/cannot read the steward schema/);
    await expect(inner.query(q.sql.replace("steward.customers", "marts.profile_summary"), q.params, "marketer")).rejects.toThrow(/cannot read the marts schema/);
  });
  it("does not compute on columns the role's view masks", async () => {
    const a = await answerDeterministic("How many customers are aged over 40?", V3, inner, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/masked in the analyst view/);
    expect((await answerDeterministic("How many customers are aged over 40?", V3, inner, "steward")).status).toBe("answered");
  });
});
