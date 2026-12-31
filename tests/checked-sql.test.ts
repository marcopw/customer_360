/** Checked SQL (ADR 0043): the five checks, the server's own arithmetic, and the model loop around it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCheckedSql, sqlGuide } from "@/lib/agent/checked-sql/run";
import { answerWithProvider, type Provider, type ToolLoopArgs, unsupportedNumbers } from "@/lib/agent/llm/shared";
import { BYPASSES, checkedSqlAnswerKey, EMAIL_INPUT, EMAIL_QUESTION } from "@/lib/evals/checked-sql";
import { V1, V3 } from "@/lib/ontology/versions";
import type { Ontology, Role } from "@/lib/ontology/types";
import { runPipeline } from "@/lib/pipeline";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const r = runPipeline();
let agent: Awaited<ReturnType<typeof openAgentDb>>;
let db: ReturnType<typeof agentDbFor>;
beforeAll(async () => {
  agent = await openAgentDb(r.lite, r.orderFacts, [], { events: r.eventFacts });
  db = agentDbFor(agent.con);
});
afterAll(() => agent.close());

const run = (question: string, sql: string, extra: object = {}, role: Role = "analyst", o: Ontology = V3) => runCheckedSql({ sql, reading: "As asked.", ...extra }, { question, ontology: o, source: db, role, engine: "mistral", unsupported: unsupportedNumbers });
const NOVEMBER = "SELECT profile_id FROM email_events WHERE event_type = 'open' AND event_date BETWEEN DATE '2026-11-01' AND DATE '2026-11-30'";

describe("the answer key", () => {
  it("holds: right numbers, and no way around a definition or a policy", async () => {
    const checks = await checkedSqlAnswerKey(db, V3, { lite: r.lite, orders: r.orderFacts, events: r.eventFacts });
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(checks).toHaveLength(BYPASSES.length + 2);
  });
  it("answers the reported question with both readings and their base", async () => {
    const { answer: a } = await run(EMAIL_QUESTION, EMAIL_INPUT.sql, EMAIL_INPUT);
    expect(a!.unit).toBe("pct");
    expect(a!.value).toBeCloseTo(0.152, 3);
    expect(a!.text).toMatch(/of customers who opened an email .*\(121 of 796\)/);
    expect(a!.text).toMatch(/Read the other way: .*\(212 of 796\)/);
  });
});

describe("definitions", () => {
  const Q = "Which of our least valuable customers opened an email in November?";
  const sql = `SELECT r.profile_id, r.position FROM {{ranking:least_valuable}} r WHERE r.position <= 100 AND r.profile_id IN (${NOVEMBER}) ORDER BY r.position`;
  it("fills in a ranking, its group included, and follows a change in the ontology", async () => {
    const before = (await run(Q, sql)).answer!;
    const buyers = new Set(r.lite.filter((p) => p.orders >= 1).map((p) => p.id));
    expect(before.ids!.length).toBeGreaterThan(0);
    expect(before.ids!.every((id) => buyers.has(id))).toBe(true);
    expect(before.checkedSql!.definitions[0].meaning).toMatch(/lifetime value/i);
    expect(before.checkedSql!.dates).toEqual(["2026-11-01", "2026-11-30"]);
    const edited: Ontology = { ...V3, rankings: V3.rankings.map((x) => (x.id === "least_valuable" ? { ...x, conditions: [] } : x)) };
    const after = (await run(Q, sql, {}, "analyst", edited)).answer!;
    expect(after.ids!.some((id) => !buyers.has(id))).toBe(true);
  });
  it("gives a metric the value a fixed plan gives it", async () => {
    const { answer: a } = await run("What was the revenue per country in the week after 3 November?", "SELECT f.country, {{metric:order_revenue}} AS revenue, count(DISTINCT f.profile_id) AS customers FROM order_facts f WHERE f.order_date BETWEEN DATE '2026-11-03' AND DATE '2026-11-09' GROUP BY f.country");
    // country is not a column of order_facts here: the message says so instead of guessing
    expect(a).toBeUndefined();
    const ok = await run("What was the revenue per country in the week after 3 November?", "SELECT c.country, {{metric:order_revenue}} AS revenue, count(DISTINCT f.profile_id) AS customers FROM order_facts f JOIN customers c ON c.id = f.profile_id WHERE f.order_date BETWEEN DATE '2026-11-03' AND DATE '2026-11-09' GROUP BY c.country");
    const want = r.orderFacts.filter((x) => x.orderDate >= "2026-11-03" && x.orderDate <= "2026-11-09" && x.country === "Netherlands").reduce((s, x) => s + x.netEur, 0);
    const shown = String(ok.answer!.table!.rows.find((x) => x[0] === "Netherlands")![1]);
    expect(shown.replace(/[^\d]/g, "")).toBe(want.toFixed(2).replace(/[^\d]/g, ""));
  });
  it("rejects ids the ontology does not have", async () => {
    expect((await run(Q, "SELECT id FROM customers WHERE id IN {{segment:whales}}")).problem).toMatch(/no segment "whales"/);
  });
  it("does not let a value of the question disappear", async () => {
    expect((await run("How many customers in Germany ordered twice within a week?", "SELECT count(DISTINCT profile_id) AS customers FROM order_facts WHERE is_placed = 1")).problem).toMatch(/no condition on it/);
  });
});

describe("policies", () => {
  it("hides small groups, and says so", async () => {
    const { answer: a } = await run("How many customers per city ordered within a week of an email?", "SELECT c.city, count(DISTINCT c.id) AS customers FROM customers c JOIN order_facts f ON f.profile_id = c.id WHERE f.is_placed = 1 AND EXISTS (SELECT 1 FROM email_events e WHERE e.profile_id = f.profile_id AND e.event_type = 'open' AND f.ordered_at > e.event_at AND f.ordered_at <= e.event_at + INTERVAL 7 DAY) GROUP BY c.city");
    expect(a!.hiddenGroups).toBeGreaterThan(0);
    expect(a!.policies).toContain("min_group_size");
    expect(a!.table!.rows.every((x) => Number(x[1]) >= 5)).toBe(true);
  });
  it("keeps an audience to customers with consent", async () => {
    const consent = new Set(r.lite.filter((p) => p.emailConsent).map((p) => p.id));
    const { answer: a } = await run("Build an audience of customers who opened an email in November but did not order after it", `SELECT DISTINCT profile_id FROM email_events WHERE event_type = 'open' AND profile_id IN (${NOVEMBER}) AND profile_id NOT IN (SELECT profile_id FROM order_facts WHERE is_placed = 1 AND order_date >= DATE '2026-11-01')`, {}, "marketer");
    expect(a!.ids!.length).toBeGreaterThan(0);
    expect(a!.ids!.every((id) => consent.has(id))).toBe(true);
    expect(a!.policies).toContain("consent_for_activation");
  });
  it("tells the model of no personal column", () => {
    expect(sqlGuide(V3).split("\nVIEWS")[1]).not.toMatch(/^\s+- (?:name|email|phone|postcode|age):/m);
  });
});

describe("joins and percentages", () => {
  const Q = "Average number of days between the first and second order";
  it("accepts a customer's first and second order side by side", async () => {
    const { answer: a, problem } = await run(Q, "WITH r AS (SELECT profile_id, order_date, row_number() OVER (PARTITION BY profile_id ORDER BY order_date, order_id) AS n FROM order_facts WHERE is_placed = 1) SELECT avg(date_diff('day', a.order_date, b.order_date)) AS days FROM r a JOIN r b ON a.profile_id = b.profile_id AND a.n = 1 AND b.n = 2");
    expect(problem).toBeUndefined();
    const dates = new Map<string, string[]>();
    for (const o of r.orderFacts.filter((x) => x.isPlaced)) dates.set(o.profileId, [...(dates.get(o.profileId) ?? []), o.orderDate]);
    const gaps = [...dates.values()].filter((d) => d.length > 1).map((d) => d.sort()).map((d) => (Date.parse(d[1]) - Date.parse(d[0])) / 86_400_000);
    expect(a!.value).toBeCloseTo(gaps.reduce((s, x) => s + x, 0) / gaps.length, 2);
  });
  it("rejects the same join when the rows are not pinned", async () => {
    expect((await run(Q, "WITH r AS (SELECT profile_id, order_date, row_number() OVER (PARTITION BY profile_id ORDER BY order_date) AS n FROM order_facts WHERE is_placed = 1) SELECT avg(date_diff('day', a.order_date, b.order_date)) AS days FROM r a JOIN r b ON a.profile_id = b.profile_id AND b.n = 2")).problem).toMatch(/repeat its rows|more than once/);
  });
  it("rejects a percentage above 100% and one of two different things", async () => {
    const q = "What percentage of customers ordered again within 30 days?";
    const ratio = (numerator: string, base: string) => ({ ratios: [{ label: "ordered again", numerator, base, base_label: "customers" }] });
    const sql = "SELECT count(DISTINCT profile_id) AS buyers, count(*) AS placed, count(DISTINCT profile_id) FILTER (WHERE channel = 'web') AS web FROM order_facts WHERE is_placed = 1";
    expect((await run(q, sql, ratio("placed", "buyers"))).problem).toMatch(/two different things/);
    expect((await run(q, sql, ratio("buyers", "web"))).problem).toMatch(/above 100%/);
  });
  it("asks for the other reading of 'after 2 weeks'", async () => {
    expect((await run(EMAIL_QUESTION, EMAIL_INPUT.sql, { ratios: EMAIL_INPUT.ratios.slice(0, 1) })).problem).toMatch(/only later than that/);
  });
  it("rejects results written into the reading", async () => {
    expect((await run(EMAIL_QUESTION, EMAIL_INPUT.sql, { ...EMAIL_INPUT, reading: "About 73 of them bought." })).problem).toMatch(/73/);
  });
});

/** A model that makes these tool calls, one list per loop, and then writes `text`. */
function model(loops: { calls: [string, unknown][]; text?: string }[]) {
  const seen: ToolLoopArgs[] = [];
  const results: string[] = [];
  const provider: Provider = {
    id: "mistral", label: "Mistral", model: "fake", vendor: "Test", keyEnv: "X", available: () => true,
    async loop(args) {
      const step = loops[seen.length] ?? { calls: [] };
      seen.push(args);
      for (const [name, input] of step.calls) results.push(await args.runTool(input, name));
      return { text: step.text ?? "", turns: 1, usage: { input: 1, output: 1 } };
    },
  };
  return { provider, seen, results };
}

describe("the model loop", () => {
  it("offers both tools and shows a checked SQL answer with its label", async () => {
    const m = model([{ calls: [["run_sql", EMAIL_INPUT]], text: "15.2% did." }]);
    const a = await answerWithProvider(m.provider, EMAIL_QUESTION, V3, db, "marketer");
    expect(m.seen[0].extraTools?.map((t) => t.name)).toEqual(["run_sql"]);
    expect(m.seen).toHaveLength(1);
    expect(a.status).toBe("answered");
    expect(a.checkedSql!.choices).toEqual(EMAIL_INPUT.choices);
    expect(a.plan).toBeUndefined();
    expect(a.text).toMatch(/Read the other way/); // the server's words keep the base and the other reading
  });
  it("sends back a plan that ignores the order of events", async () => {
    const easier = { intent: "aggregate", metric: "customer_count", segments: ["opened_email"], compare: "share_of_total" };
    const m = model([{ calls: [["run_plan", easier], ["run_sql", EMAIL_INPUT]] }]);
    const a = await answerWithProvider(m.provider, EMAIL_QUESTION, V3, db, "analyst");
    expect(m.results[0]).toMatch(/^Rejected.*run_sql/);
    expect(a.value).toBeCloseTo(0.152, 3);
  });
  it("asks for SQL when the model only says that no plan fits", async () => {
    const m = model([{ calls: [], text: "The plan cannot express events in order." }, { calls: [["run_sql", EMAIL_INPUT]] }]);
    const a = await answerWithProvider(m.provider, EMAIL_QUESTION, V3, db, "analyst");
    expect(m.seen[1].tool?.name).toBe("run_sql");
    expect(a.value).toBeCloseTo(0.152, 3);
    expect(a.usage).toEqual({ input: 2, output: 2 });
  });
  it("abstains with the model's words when no SQL passes", async () => {
    const m = model([{ calls: [["run_sql", { ...EMAIL_INPUT, sql: "SELECT email FROM customers" }]], text: "I could not answer this." }]);
    const a = await answerWithProvider(m.provider, EMAIL_QUESTION, V3, db, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.checkedSql).toBeUndefined();
    expect(a.trace.some((t) => /run_sql \(rejected\)/.test(t.step))).toBe(true);
  });
  it("never uses SQL to get round a policy that refused the question", async () => {
    const m = model([{ calls: [["run_plan", { intent: "lookup", entity: "K-00001", fields: ["email_address"] }], ["run_sql", { sql: "SELECT id FROM customers", reading: "All." }]] }]);
    const a = await answerWithProvider(m.provider, "What is the email address of K-00001?", V3, db, "analyst");
    expect(a.status).toBe("refused");
    expect(m.results[1]).toMatch(/policy refused/);
  });
  it("is not offered where the ontology has no views to query", async () => {
    const m = model([{ calls: [], text: "No." }]);
    await answerWithProvider(m.provider, EMAIL_QUESTION, { ...V1, relations: [] }, db, "analyst");
    expect(m.seen).toHaveLength(1);
    expect(m.seen[0].extraTools).toEqual([]);
    expect(m.seen[0].system).not.toMatch(/CHECKED SQL/);
  });
});
