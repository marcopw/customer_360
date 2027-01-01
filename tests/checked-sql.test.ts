/** Checked SQL (ADR 0043): the five checks, the server's own arithmetic, and the model loop around it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { missingProblem, nothingMissing, runCheckedSql, sqlGuide } from "@/lib/agent/checked-sql/run";
import { isStrategyQuestion, planQuestion } from "@/lib/agent/planner";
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

/** Worked out from the events and orders themselves, so new data doesn't need new figures here. */
const DAY = 86_400_000;
const opens = new Map<string, number[]>();
for (const e of r.eventFacts.email) if (e.profileId && e.eventType === "open") opens.set(e.profileId, [...(opens.get(e.profileId) ?? []), Date.parse(e.eventAt)]);
const openersWhoOrdered = (within: (ms: number) => boolean) =>
  [...opens].filter(([id, at]) => r.orderFacts.some((o) => o.profileId === id && o.status !== "cancelled" && at.some((t) => within(Date.parse(o.orderedAt!) - t)))).length;
const WITHIN_14 = openersWhoOrdered((ms) => ms > 0 && ms <= 14 * DAY);
const AFTER_14 = openersWhoOrdered((ms) => ms > 0) - WITHIN_14; // only later than that
const WITHIN_7 = openersWhoOrdered((ms) => ms > 0 && ms <= 7 * DAY);

describe("the answer key", () => {
  it("holds: right numbers, and no way around a definition or a policy", async () => {
    const checks = await checkedSqlAnswerKey(db, V3, { lite: r.lite, orders: r.orderFacts, events: r.eventFacts });
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(checks).toHaveLength(BYPASSES.length + 2);
  });
  it("answers the reported question with both readings and their base", async () => {
    const { answer: a } = await run(EMAIL_QUESTION, EMAIL_INPUT.sql, EMAIL_INPUT);
    expect(a!.unit).toBe("pct");
    expect(a!.value).toBeCloseTo(WITHIN_14 / opens.size, 6);
    expect(a!.text).toMatch(new RegExp(`of customers who opened an email .*\\(${WITHIN_14} of ${opens.size}\\)`));
    expect(a!.text).toMatch(new RegExp(`Read the other way: .*\\(${AFTER_14} of ${opens.size}\\)`));
  });
});

describe("columns without a name", () => {
  it("reads the figure of a bare count(*), also when it decides the group size", async () => {
    const one = await run("How many customers bought exactly two times?", "SELECT count(*) FROM customers WHERE orders = 2");
    expect(one.problem).toBeUndefined();
    expect(one.answer!.value).toBe(r.lite.filter((p) => p.orders === 2).length);
    const by = (await run("Which countries hold customers who bought exactly two times?", "SELECT country, count(*) FROM customers WHERE country IS NOT NULL AND orders = 2 GROUP BY country")).answer!;
    expect(by.table!.rows.length).toBeGreaterThan(1);
    expect(by.table!.rows.every((x) => typeof x[1] === "number")).toBe(true);
  });
  it("asks for names when it can't tell which figure is which", async () => {
    const two = await run("How many customers and countries are there?", "SELECT count(*), count(DISTINCT country) FROM customers");
    expect(two.answer).toBeUndefined();
    expect(two.problem).toMatch(/name of its own with AS/);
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
  describe("the base of a percentage holds everyone it names (ADR 0050)", () => {
    const Q = "How many customers ordered within 7 days after opening an email?";
    const ratios = [{ label: "ordered within 7 days of opening an email", numerator: "ordered", base: "openers", base_label: "customers who opened an email" }];
    const on = "o.profile_id = e.profile_id AND o.ordered_at > e.event_at AND o.ordered_at <= e.event_at + INTERVAL 7 DAY";
    const counts = "count(DISTINCT o.profile_id) AS ordered, count(DISTINCT e.profile_id) AS openers";
    it("rejects the live answer of 1 January: 100%, 73 of 73", async () => {
      const { problem } = await run(Q, `SELECT ${counts} FROM email_events e JOIN order_facts o ON ${on} WHERE e.event_type = 'open' AND o.is_placed = 1`, { ratios });
      expect(problem).toMatch(/wrong base.*always 100%.*LEFT JOIN o/);
    });
    it("accepts the rewrite it asks for, with everyone who opened an email below the line", async () => {
      const { answer, problem } = await run(Q, `SELECT ${counts} FROM email_events e LEFT JOIN order_facts o ON ${on} AND o.is_placed = 1 WHERE e.event_type = 'open'`, { ratios });
      expect(problem).toBeUndefined();
      expect(answer!.text).toContain(`(${WITHIN_7} of ${opens.size})`);
    });
    it("sees through a LEFT JOIN that WHERE turns back into an inner one", async () => {
      const { problem } = await run(Q, `SELECT ${counts} FROM email_events e LEFT JOIN order_facts o ON ${on} WHERE e.event_type = 'open' AND o.is_placed = 1`, { ratios });
      expect(problem).toMatch(/wrong base/);
    });
    it("rejects a base of only the openers who ever ordered", async () => {
      const { problem } = await run(Q, "SELECT count(DISTINCT e.profile_id) FILTER (WHERE o.ordered_at > e.event_at AND o.ordered_at <= e.event_at + INTERVAL 7 DAY) AS ordered, count(DISTINCT e.profile_id) AS openers FROM email_events e JOIN order_facts o ON o.profile_id = e.profile_id WHERE e.event_type = 'open' AND o.is_placed = 1", { ratios });
      expect(problem).toMatch(/wrong base/);
      expect(problem).not.toMatch(/always 100%/);
    });
    it("looks inside a subquery too", async () => {
      const { problem } = await run(Q, `WITH t AS (SELECT ${counts} FROM email_events e JOIN order_facts o ON ${on} WHERE e.event_type = 'open' AND o.is_placed = 1) SELECT ordered, openers FROM t`, { ratios });
      expect(problem).toMatch(/wrong base/);
    });
    it("leaves a join alone that the percentage does not test", async () => {
      const returned = [{ label: "sent an order back", numerator: "returned", base: "buyers", base_label: "customers who bought after opening an email" }];
      const a = await run("Of the customers who ordered within 7 days after opening an email, how many returned an order?", `SELECT count(DISTINCT o.profile_id) FILTER (WHERE o.is_returned = 1) AS returned, count(DISTINCT o.profile_id) AS buyers FROM email_events e JOIN order_facts o ON ${on} WHERE e.event_type = 'open' AND o.is_placed = 1`, { ratios: returned });
      expect(a.problem).toBeUndefined();
      const c = await run("What share of Dutch buyers returned something in the week after 3 November?", "SELECT count(DISTINCT c.id) FILTER (WHERE o.is_returned = 1) AS returned, count(DISTINCT c.id) AS buyers FROM customers c JOIN order_facts o ON o.profile_id = c.id WHERE o.is_placed = 1 AND o.order_date BETWEEN DATE '2026-11-03' AND DATE '2026-11-09' AND c.country = 'Netherlands'", { ratios: [{ ...returned[0], base_label: "Dutch customers who ordered" }] });
      expect(c.problem).toBeUndefined();
    });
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
    expect(a.value).toBeCloseTo(WITHIN_14 / opens.size, 6);
  });
  it("asks for SQL when the model only says that no plan fits", async () => {
    const m = model([{ calls: [], text: "The plan cannot express events in order." }, { calls: [["run_sql", EMAIL_INPUT]] }]);
    const a = await answerWithProvider(m.provider, EMAIL_QUESTION, V3, db, "analyst");
    expect(m.seen[1].tool?.name).toBe("run_sql");
    expect(a.value).toBeCloseTo(WITHIN_14 / opens.size, 6);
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

/** Ordinary questions a marketer asks, each needing only what the views hold. */
const ORDINARY = [
  "Show email engagement metrics of the last 5 campaigns",
  "What is the click rate per campaign?",
  "Show the 10 most recent support tickets",
  "How many customers unsubscribed last month?",
  "Which device do customers use most?",
  "How many customers bought both tents and footwear?",
  "How many app opens did we have in October?",
  "Average response time of support per category",
  "How many customers added something to their basket but did not buy?",
  "Which store sells the most tents?",
  "What is the average number of items per order?",
  "Show me the latest 10 orders",
  "Which campaign brought in the most orders?",
  "Which customers bought more than 3 times in the last 90 days?",
  "What percentage of tickets is still open?",
  "Show revenue by weekday",
];
const LAST_5 = {
  sql: `WITH latest AS (SELECT campaign_id, min(event_date) AS sent_on FROM email_events WHERE event_type = 'sent' GROUP BY campaign_id ORDER BY sent_on DESC LIMIT 5)
SELECT e.campaign_name, l.sent_on, count(*) FILTER (WHERE e.event_type = 'sent') AS sent, count(*) FILTER (WHERE e.event_type = 'open') AS opens, count(*) FILTER (WHERE e.event_type = 'click') AS clicks, count(DISTINCT e.profile_id) AS customers
FROM email_events e JOIN latest l ON l.campaign_id = e.campaign_id GROUP BY e.campaign_name, l.sent_on ORDER BY l.sent_on DESC`,
  reading: "Sends, opens and clicks of the 5 campaigns sent most recently.",
  ratios: [{ label: "opened", numerator: "opens", base: "sent", base_label: "emails sent" }],
};

describe("false 'not defined' refusals (ADR 0044)", () => {
  it.each(ORDINARY)("neither the parser nor a model may call this undefined: %s", (q) => {
    const p = planQuestion(q, V3);
    if (!p.plan) expect(p.unknown).toEqual([]);
    const claim = q.replace(/[?]/g, "");
    expect(missingProblem({ reason: "not_in_data", words: claim }, q, V3)).toMatch(/is not missing/);
    expect(missingProblem({ reason: "several_readings", words: claim }, q, V3)).toMatch(/likelier reading/);
    expect(missingProblem({ reason: "personal_data", words: claim }, q, V3) === null).toBe(false);
  });
  it("lets a real gap stand", () => {
    expect(missingProblem({ reason: "not_in_data", words: "shoe size" }, "What is the average shoe size?", V3)).toBeNull();
    expect(missingProblem({ reason: "not_in_data", words: "profit margin" }, "What is the profit margin per country?", V3)).toBeNull();
    expect(missingProblem({ reason: "several_readings", words: "popular" }, "Which products are most popular?", V3)).toBeNull();
    expect(missingProblem({ reason: "not_in_data", words: "horoscope" }, ORDINARY[0], V3)).toMatch(/Quote only/);
  });
  it("answers the last 5 campaigns after the model called them undefined twice", async () => {
    const m = model([
      { calls: [], text: 'The term "last 5 campaigns" is not defined in the ontology catalogue.' },
      { calls: [["report_missing", { reason: "not_in_data", words: "last 5 campaigns" }], ["run_sql", LAST_5]] },
    ]);
    const a = await answerWithProvider(m.provider, ORDINARY[0], V3, db, "marketer");
    expect(m.seen[1].mustCall).toBe(true);
    expect(m.results[0]).toMatch(/is not missing/);
    expect(a.status).toBe("answered");
    const sent = new Map<string, string>();
    for (const e of r.eventFacts.email) if (e.eventType === "sent" && e.campaignName) sent.set(e.campaignName, [sent.get(e.campaignName) ?? "9999", e.eventDate].sort()[0]);
    expect(a.table!.rows.map((x) => x[0])).toEqual([...sent].sort((x, y) => y[1].localeCompare(x[1])).slice(0, 5).map(([n]) => n));
  });
  it("accepts the model's figures when they are in the result, and shows the wording that was not used", async () => {
    const say = async (text: string) => answerWithProvider(model([{ calls: [["run_sql", LAST_5]], text }]).provider, ORDINARY[0], V3, db, "marketer");
    const first = await say("Done.");
    const [name, , sent, opens, clicks, customers] = first.table!.rows[0];
    const real = `${name}: ${sent} sent, ${opens} opened, ${clicks} clicked, ${customers} customers.`;
    const good = await say(real); // rejected on the live site, 2027-01-01: the numbers were glued together
    expect(good.notice).toBeUndefined();
    expect(good.text).toBe(real);
    expect(good.modelText).toBeUndefined();
    expect(good.modelWrote).toBe(true);
    const bad = await say(`${real} That is 987654 more than last year.`);
    expect(bad.notice).toMatch(/stated "987654", which/);
    expect(bad.modelText).toMatch(/987654/);
    expect(bad.modelWrote).toBeUndefined();
    expect(bad.text).not.toMatch(/987654/);
  });
  const LIVE = "Show customer engagement metrics of the five last campaigns"; // refused on the live site, 2027-01-01
  it.each([
    LIVE,
    "Show customer engagement of the last five campaigns",
    "How engaged were customers with our latest 3 campaigns?",
    "How did our most recent campaigns perform?",
    "Give me an overview of our previous five mailings",
    "What were the results of the last newsletter?",
    "Show opens and clicks for the past two campaigns",
    "Show engagement per campaign",
    "Which of the last five campaigns had the best response?",
    "How well did the Sinterklaas campaign do?",
  ])("knows every word of: %s", (q) => {
    expect(nothingMissing(q, V3, ["Sinterklaas gift guide"])).toBe(true);
  });
  it.each(["last campaigns", "five last campaigns", "customer engagement metrics", "engagement"])("rejects the live claim that '%s' is undefined", (words) => {
    expect(missingProblem({ reason: "not_in_data", words }, LIVE, V3)).toMatch(/is not missing/);
  });
  it("leaves only the query when the model keeps refusing", async () => {
    const refusal = 'The term "last campaigns" is not defined in the ontology. Define it in the Ontology Studio.';
    const m = model([{ calls: [], text: refusal }, { calls: [["report_missing", { reason: "not_in_data", words: "last campaigns" }]], text: refusal }, { calls: [["run_sql", LAST_5]] }]);
    const a = await answerWithProvider(m.provider, LIVE, V3, db, "marketer");
    expect(m.seen[2].extraTools).toEqual([]);
    expect(m.seen[2].mustCall).toBe(true);
    expect(a.status).toBe("answered");
    expect(a.table!.rows).toHaveLength(5);
  });
  it("never shows a false 'not defined', even when no query comes", async () => {
    const refusal = 'The term "last campaigns" is not defined in the ontology. Define it in the Ontology Studio.';
    const m = model([1, 2, 3].map(() => ({ calls: [], text: refusal })));
    const a = await answerWithProvider(m.provider, LIVE, V3, db, "marketer");
    expect(m.seen).toHaveLength(3);
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/Nothing is missing from your ontology/);
    expect(a.text).not.toMatch(/Studio/);
  });
  it("gives a rejected query one more try, with the reason", async () => {
    const m = model([{ calls: [["run_sql", { ...LAST_5, sql: LAST_5.sql.replace("count(DISTINCT e.profile_id) AS customers", "1 AS x") }]], text: "I could not." }, { calls: [["run_sql", LAST_5]] }]);
    const a = await answerWithProvider(m.provider, ORDINARY[0], V3, db, "marketer");
    expect(m.seen[1].user).toMatch(/last query was rejected: Each row is a group/);
    expect(a.table!.rows).toHaveLength(5);
  });
  it("does not take 'did we send' for a request to send", async () => {
    const sql = "SELECT count(*) AS emails_sent FROM email_events WHERE event_type = 'sent' AND event_date BETWEEN DATE '2026-11-01' AND DATE '2026-11-30'";
    const { answer: a } = await run("How many emails did we send in November?", sql, {}, "marketer");
    expect(a!.value).toBe(r.eventFacts.email.filter((e) => e.eventType === "sent" && e.eventDate.startsWith("2026-11")).length);
  });
});

describe("questions about the earlier answer, recognised by the model (ADR 0045)", () => {
  const ABOUT: [string, unknown] = ["about_earlier_answer", { about: "origin" }];
  const ask = (m: ReturnType<typeof model>, q: string, earlier = true) => answerWithProvider(m.provider, q, V3, db, "marketer", undefined, earlier);
  const Q = "Hoe kom je eigenlijk aan die aantallen?";

  it("returns only what the question is about, after one loop", async () => {
    const m = model([{ calls: [ABOUT], text: "I made these up: 12345." }]);
    const a = await ask(m, Q);
    expect(a.recall).toBe("origin");
    expect(a.text).not.toMatch(/12345/);
    expect(m.seen).toHaveLength(1);
    expect(m.seen[0].done!()).toBe(true);
  });
  it("still gets there when the model first calls it undefined", async () => {
    const m = model([{ calls: [], text: "That term is not defined." }, { calls: [ABOUT] }]);
    expect((await ask(m, Q)).recall).toBe("origin");
  });
  it("does not offer the tool without an earlier answer, and rejects the call", async () => {
    const m = model([{ calls: [ABOUT], text: "" }]);
    expect((await ask(m, Q, false)).recall).toBeUndefined();
    expect(m.seen[0].extraTools!.map((t) => t.name)).not.toContain("about_earlier_answer");
    expect(m.results[0]).toMatch(/^Rejected: There is no earlier answer/);
  });
  it("rejects the claim for a question about the data", async () => {
    const m = model([{ calls: [ABOUT, ["run_plan", { intent: "aggregate", metric: "customer_count" }]], text: "" }]);
    const a = await ask(m, "How many customers do we have?");
    expect(m.results[0]).toMatch(/question about the data/);
    expect(a.recall).toBeUndefined();
    expect(a.value).toBe(r.lite.length);
  });
  it("rejects the claim once there is a result", async () => {
    const m = model([{ calls: [["run_sql", LAST_5], ABOUT], text: "" }]);
    const a = await ask(m, ORDINARY[0]);
    expect(m.results[1]).toMatch(/already have a result/);
    expect(a.checkedSql).toBeDefined();
  });
  it("sends the model nothing of the earlier answer", async () => {
    const m = model([{ calls: [ABOUT] }]);
    await ask(m, Q);
    expect(m.seen[0].user.split("\n")).toHaveLength(3); // role, the line about the tool, the question
  });
  it("is not taken for a strategy question", () => {
    for (const q of [Q, "Why did Mistral say that?", "Why was that text not used?", "Can you explain how you arrived there?", "Which table did you read for that?"]) expect(isStrategyQuestion(q), q).toBe(false);
  });
});
