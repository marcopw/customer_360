/**
 * Asks a real Mistral model everyday questions and scores the answers (ADR 0049).
 *
 *   MISTRAL_API_KEY=... npm run evals:model -- --model mistral-large-4 --limit 20 --max-usd 3
 *
 * It spends money, so it is not part of `npm run evals`. It stops at --max-usd.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DuckDBInstance } from "@duckdb/node-api";
import { answerWithProvider, metered } from "../src/lib/agent/llm";
import { costUsd } from "../src/lib/agent/llm/meter";
import { mistralWith, PINNED_MODEL } from "../src/lib/agent/llm/mistral";
import { type Baseline, type ModelQuestion, type ModelScore, type Outcome, parseQuestions, regression, scoreAnswer } from "../src/lib/evals/model-score";
import type { AgentAnswer } from "../src/lib/agent/types";
import { DEFAULT_ONTOLOGY } from "../src/lib/ontology/versions";
import { agentDbFor } from "../src/lib/warehouse/agent-db";
import { plain } from "../src/lib/warehouse/guard";

const { values: arg } = parseArgs({ options: { model: { type: "string", default: PINNED_MODEL }, limit: { type: "string" }, "max-usd": { type: "string", default: "5" } } });
const model = arg.model;
const maxUsd = Number(arg["max-usd"]);
if (!process.env.MISTRAL_API_KEY) throw new Error("Set MISTRAL_API_KEY. In GitHub: Settings, Secrets and variables, Actions.");
if (!(maxUsd > 0)) throw new Error("--max-usd must be a positive number.");
if (costUsd(model, { input: 1, output: 0 }) === undefined) throw new Error(`No price for ${model} in src/lib/agent/llm/meter.ts, so the spending cap can't work. Add it first.`);

const all = parseQuestions(readFileSync("evals/model-questions.psv", "utf8"));
// a small run takes questions from the whole list, not only the first ones
const limit = Math.min(all.length, Number(arg.limit || all.length));
if (!(limit >= 1)) throw new Error("--limit must be 1 or more.");
const questions = Array.from({ length: limit }, (_, i) => all[Math.floor((i * all.length) / limit)]);

const instance = await DuckDBInstance.create("data/artifacts/kestrel.duckdb", { access_mode: "READ_ONLY" });
const goldCon = await instance.connect();
await goldCon.run("USE analyst");
const db = agentDbFor(await instance.connect());

interface Row {
  type: string;
  question: string;
  result: Outcome | "failed" | "not_asked";
  expected?: string;
  got?: string;
  computed?: string;
  /** Enough of the answer to score it again without paying for it again. */
  answer?: Partial<AgentAnswer>;
  ms?: number;
  usd?: number;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const statusOf = (e: unknown) => (e as { statusCode?: number }).statusCode;
let spent = 0;
let fatal: string | undefined;

async function measure(q: ModelQuestion): Promise<Row> {
  if (fatal || spent >= maxUsd) return { type: q.type, question: q.question, result: "not_asked" };
  const gold = q.sql ? (await goldCon.runAndReadAll(q.sql)).getRowsJS().map((r) => r.map((v) => plain(v) as string | number | null)) : [];
  const meter = metered(mistralWith(model));
  const t = Date.now();
  let row: Row | undefined;
  for (let attempt = 0; !row; attempt++) {
    try {
      const a = await answerWithProvider(meter.provider, q.question, DEFAULT_ONTOLOGY, db, "analyst");
      row = { type: q.type, question: q.question, result: scoreAnswer(q.kind, gold, a), expected: JSON.stringify(gold).slice(0, 200), got: a.text.slice(0, 300), computed: a.executed ?? a.checkedSql?.sql, answer: { status: a.status, value: a.value, label: a.label, ids: a.ids, groups: a.groups, hiddenGroups: a.hiddenGroups, table: a.table, periodChange: a.periodChange, shareOfTotal: a.shareOfTotal, plan: a.plan, modelWrote: a.modelWrote } };
    } catch (e) {
      const status = statusOf(e);
      if (status && status < 500 && ![408, 429].includes(status)) fatal = `Mistral answered ${status}: ${e instanceof Error ? e.message.slice(0, 200) : ""}`;
      if (fatal || attempt >= 3) row = { type: q.type, question: q.question, result: "failed", got: e instanceof Error ? e.message.slice(0, 200) : String(e) };
      else await wait(5000 * 3 ** attempt);
    }
  }
  const usd = costUsd(model, meter.usage) ?? 0;
  spent += usd;
  console.log(`${row.result.padEnd(9)} ${q.question}`);
  return { ...row, ms: Date.now() - t, usd };
}

// a few at a time: quicker, and still gentle on the provider's rate limit
const rows: Row[] = new Array(questions.length);
let next = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let i = next++; i < questions.length; i = next++) rows[i] = await measure(questions[i]);
}));

const count = (rs: Row[], r: Row["result"]) => rs.filter((x) => x.result === r).length;
const scored = rows.filter((r) => r.result !== "failed" && r.result !== "not_asked");
const score = (rs: Row[]): ModelScore => ({ total: rs.length, right: count(rs, "right"), wrong: count(rs, "wrong"), noAnswer: count(rs, "no_answer") });
const now = score(scored);
const baseline = JSON.parse(readFileSync("evals/model-baseline.json", "utf8")) as Baseline;
const complete = questions.length === all.length && scored.length >= all.length * 0.95;
const problem = fatal ?? (scored.length < questions.length * 0.95 ? `only ${scored.length} of ${questions.length} questions were answered by the model (${count(rows, "failed")} failed, ${count(rows, "not_asked")} not asked; spending cap $${maxUsd})` : complete ? regression(now, baseline[model]) : null);

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : "-");
const line = (name: string, s: ModelScore) => `| ${name} | ${s.total} | ${s.right} (${pct(s.right, s.total)}) | ${s.wrong} (${pct(s.wrong, s.total)}) | ${s.noAnswer} (${pct(s.noAnswer, s.total)}) |`;
const cell = (s: string) => s.replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 160);
const times = scored.map((r) => r.ms ?? 0).sort((a, b) => a - b);
const report = [
  `## ${model}`,
  "",
  "| Questions | Asked | Right | Wrong | No answer |",
  "| --- | --- | --- | --- | --- |",
  line("All", now),
  line("A fixed plan can hold it", score(scored.filter((r) => r.type === "T"))),
  line("Needs checked SQL", score(scored.filter((r) => r.type === "Q"))),
  line("Not in the data (right = no answer)", score(scored.filter((r) => r.type === "U"))),
  "",
  `Cost $${spent.toFixed(2)}, $${scored.length ? (spent / scored.length).toFixed(4) : "-"} per question. Half of the answers took under ${((times[Math.floor(times.length / 2)] ?? 0) / 1000).toFixed(1)} s.`,
  "",
  problem ? `**Not good enough:** ${problem}.` : baseline[model] && complete ? "No clear drop against the accepted score." : "No accepted score to compare this with, so it only reports.",
  "",
  "### Wrong answers",
  "",
  "| Question | Expected | Got |",
  "| --- | --- | --- |",
  ...scored.filter((r) => r.result === "wrong").map((r) => `| ${cell(r.question)} | ${cell(r.expected ?? "")} | ${cell(r.got ?? "")} |`),
  "",
].join("\n");
mkdirSync("model-eval", { recursive: true });
writeFileSync(`model-eval/${model}.json`, JSON.stringify({ model, measuredAt: new Date().toISOString(), score: now, usd: spent, rows }, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
console.log(`\n${report}`);
process.exit(problem ? 1 : 0);
