/**
 * CI eval gate. Rebuilds the profiles, runs the golden questions against every shipped
 * ontology and fails the build if the default ontology drops below the bar, or if any
 * governance case fails (a PII leak or a missed policy is never acceptable).
 */
import { checkCausalAnswerKey } from "../src/lib/evals/causal";
import { checkPatterns } from "../src/lib/evals/patterns";
import { checkedSqlAnswerKey } from "../src/lib/evals/checked-sql";
import { buildGoldenSet, REQUIRED_IDS } from "../src/lib/evals/golden";
import { runEvals } from "../src/lib/evals/runner";
import { DEFAULT_ONTOLOGY, SHIPPED_VERSIONS } from "../src/lib/ontology/versions";
import { validateStrategy } from "../src/lib/strategy/validate";
import { DEFAULT_STRATEGY } from "../src/lib/strategy/versions";
import { decomposeChildren, decomposeMixRate, identityGaps } from "../src/lib/strategy/measure";
import { buildGoal } from "../src/lib/strategy/goal";
import { validateBenchmarks, type BenchmarkFile } from "../src/lib/strategy/benchmarks";
import { headroomAnswerKey } from "../src/lib/strategy/headroom-key";
import { answerDeterministic } from "../src/lib/agent/planner";
import { measureCampaign } from "../src/lib/agent/measure";
import { simulateLever } from "../src/lib/agent/simulate";
import { DE_PRICE_FACTOR } from "../src/lib/data/causal";
import { decisionAnswerKey, DECOY } from "../src/lib/strategy/decision-key";
import type { AgentAnswer, TestPlan } from "../src/lib/agent/types";
import { critique } from "../src/lib/agent/critic";
import type { Role } from "../src/lib/ontology/types";
import { activeDataset, countryCodes } from "../src/lib/dataset/config";
import { campaignReadings, learnAnswerKey } from "../src/lib/strategy/learn-key";
import { runImport } from "../src/lib/dataset/run-import";
import { optionsFor } from "../src/lib/agent/options";
import { buildWeeklyBrief } from "../src/lib/strategy/brief";
import { whatWeLearned } from "../src/lib/strategy/learned";
import { AS_OF } from "../src/lib/data/random";
import { EVIDENCE_LIBRARY } from "../src/lib/strategy/evidence-library";
import KESTREL_BENCHMARKS from "../benchmarks/kestrel.json";
import { runPipeline } from "../src/lib/pipeline";
import { openAgentDb } from "../src/lib/warehouse/agent-layer";
import { agentDbFor } from "../src/lib/warehouse/agent-db";

const MIN_SCORE = Number(process.env.EVAL_MIN_SCORE ?? 0.9);

const pipeline = runPipeline();
const { lite, orderFacts, weeklyFacts, measureFacts } = pipeline;
const golden = buildGoldenSet(lite, orderFacts, weeklyFacts);
// the agent's role views in an in-memory DuckDB, built by the same code as the warehouse file
const agent = await openAgentDb(lite, orderFacts, weeklyFacts, { calendar: pipeline.eventCalendar, volume: pipeline.sourceDailyVolume, exposures: pipeline.campaignExposures, events: pipeline.eventFacts });
const db = agentDbFor(agent.con);
let failed = false;

for (const o of SHIPPED_VERSIONS) {
  const run = await runEvals(golden, o, db, "analyst");
  const line = `${o.label.padEnd(34)} ${String(run.passed).padStart(2)}/${run.total}  ${(run.score * 100).toFixed(0)}%`;
  if (o.id !== DEFAULT_ONTOLOGY.id) {
    console.log(`  ${line}`);
    continue;
  }
  const governance = run.cases.filter((c) => c.category === "Governance" && !c.passed);
  // chart choice is deterministic, so every golden question's chart must match
  const charts = run.cases.filter((c) => !c.chart.passed);
  const missingIds = REQUIRED_IDS.filter((id) => !run.cases.some((c) => c.id === id));
  const requiredFailed = run.cases.filter((c) => REQUIRED_IDS.includes(c.id) && !c.passed);
  const ok = run.score >= MIN_SCORE && governance.length === 0 && charts.length === 0 && requiredFailed.length === 0 && missingIds.length === 0;
  console.log(`${ok ? "✓" : "✗"} ${line}  charts ${run.chartPassed}/${run.total}  required ${REQUIRED_IDS.length - requiredFailed.length - missingIds.length}/${REQUIRED_IDS.length}  (gate: ≥${MIN_SCORE * 100}%, no governance failures, every chart as expected, every required question)`);
  for (const id of missingIds) console.log(`    required question ${id} is missing from the golden set`);
  for (const c of requiredFailed) console.log(`    required ${c.id} failed: ${c.failure ?? ""}`);
  for (const c of run.cases.filter((x) => !x.passed)) console.log(`    ${c.id} ${c.question}\n       expected ${c.expected}; got ${c.got}`);
  for (const c of charts) console.log(`    ${c.id} chart: expected ${c.chart.expected}; got ${c.chart.got}`);
  if (!ok) failed = true;
}

// checked SQL: right answers to questions no plan holds, and no way around a definition or a policy (ADR 0043)
const sqlChecks = await checkedSqlAnswerKey(db, DEFAULT_ONTOLOGY, { lite, orders: orderFacts, events: pipeline.eventFacts });
const sqlFailed = sqlChecks.filter((c) => !c.ok);
console.log(`${sqlFailed.length ? "✗" : "✓"} checked SQL answer key  ${sqlChecks.length - sqlFailed.length}/${sqlChecks.length}`);
for (const c of sqlFailed) console.log(`    ✗ ${c.id}: ${c.detail}`);
if (sqlFailed.length) failed = true;

agent.close();

const causalChecks = checkCausalAnswerKey({
  causal: pipeline.causal,
  orders: pipeline.orderFacts,
  profiles: pipeline.profiles,
  recordToPerson: pipeline.warehouse.recordToPerson,
  emailEvents: pipeline.warehouse.raw.email_events,
  volume: pipeline.sourceDailyVolume,
  calendarIds: pipeline.eventCalendar.map((e) => e.event_id),
});
const causalFailed = causalChecks.filter((c) => !c.ok);
console.log(`${causalFailed.length ? "✗" : "✓"} causal answer key  ${causalChecks.length - causalFailed.length}/${causalChecks.length}`);
for (const c of causalChecks) console.log(`    ${c.ok ? "✓" : "✗"} ${c.id}: ${c.detail}`);
if (causalFailed.length) failed = true;

// Behaviour planted in the data (ADR 0053): tastes, seasons, returns and the rest must stay big enough to find.
const patterns = checkPatterns(pipeline);
const washedOut = patterns.filter((c) => !c.ok);
console.log(`${washedOut.length ? "✗" : "✓"} patterns in the data  ${patterns.length - washedOut.length}/${patterns.length}`);
for (const c of patterns) console.log(`    ${c.ok ? "✓" : "✗"} ${c.id}: ${c.detail}`);
if (washedOut.length) failed = true;

const strategyIssues = validateStrategy(DEFAULT_STRATEGY);
console.log(`${strategyIssues.length ? "✗" : "✓"} strategy model  ${strategyIssues.length ? strategyIssues.join("; ") : DEFAULT_STRATEGY.label}`);
if (strategyIssues.length) failed = true;

// The goal forecast (ADR 0056): replayed on earlier periods it has to beat repeating last year, and stay usable.
const MAX_FORECAST_MISS = 0.15;
const goalView = buildGoal(orderFacts, DEFAULT_STRATEGY, AS_OF.toISOString().slice(0, 10));
const fc = goalView.forecast;
const forecastOk = !!fc && fc.replays.length >= 6 && fc.averageMiss < fc.lastYearMiss && fc.largestMiss <= MAX_FORECAST_MISS;
console.log(`${forecastOk ? "✓" : "✗"} goal forecast  ${fc ? `€ ${fc.total.toFixed(0)} (${fc.low.toFixed(0)} to ${fc.high.toFixed(0)}) against € ${goalView.scopes[0].target.toFixed(0)}: ${fc.status}; ${fc.replays.length} replays miss ${(fc.averageMiss * 100).toFixed(1)}% on average, repeating last year ${(fc.lastYearMiss * 100).toFixed(1)}%; largest ${(fc.largestMiss * 100).toFixed(1)}% (at most ${MAX_FORECAST_MISS * 100}%)` : "no forecast"}`);
if (!forecastOk) failed = true;

const benchmarkIssues = validateBenchmarks(KESTREL_BENCHMARKS as BenchmarkFile, DEFAULT_STRATEGY, countryCodes());
console.log(`${benchmarkIssues.length ? "✗" : "✓"} benchmarks  ${benchmarkIssues.length ? benchmarkIssues.join("; ") : `${KESTREL_BENCHMARKS.benchmarks.length} with source and date`}`);
if (benchmarkIssues.length) failed = true;
// "What next" answer key (issue #41, slice 3.1): every lever priced with a source, the decoy's past use
// overlaps the win-back programme, and the true best lever per scenario matches the declared one.
const decisionKey = decisionAnswerKey(pipeline.orderFacts, DEFAULT_STRATEGY);
const decoyEvent = pipeline.eventCalendar.find((e) => e.event_id === DECOY.eventId);
const decoyOk = !!decoyEvent && decoyEvent.start_date >= DECOY.overlaps.from && decoyEvent.end_date <= DECOY.overlaps.to && decisionKey.every((d) => (d.values.find((v) => v.leverId === DECOY.leverId)?.contributionEur ?? 0) === 0);
const keyOk = decoyOk && !!DEFAULT_STRATEGY.economics && DEFAULT_STRATEGY.levers.every((l) => l.cost) && decisionKey.every((d) => d.best === d.scenario.expected);
console.log(`${keyOk ? "✓" : "✗"} what-next answer key  ${decisionKey.map((d) => `${d.scenario.id} ${d.scenario.country} as ${d.scenario.role}: ${d.best ?? "nothing"} (expected ${d.scenario.expected ?? "nothing"}; ${d.values.map((v) => `${v.leverId} € ${v.netEur.toFixed(0)}${v.proposable ? "" : " not proposable"}`).join(", ")})`).join("; ")}; decoy ${decoyOk ? "inside the win-back programme, true effect 0" : "wrong"}`);
if (!keyOk) failed = true;
const key = headroomAnswerKey(pipeline.causal);
console.log(`${key.withheldOrders > 0 ? "✓" : "✗"} headroom answer key  ${key.country} vs ${key.benchmarkCountry}: ${key.topNode} first; gap took ${key.withheldOrders} orders, € ${key.withheldRevenue.toFixed(0)} in ${key.from} to ${key.to}`);
if (key.withheldOrders === 0) failed = true;

const gaps = identityGaps(measureFacts);
const split = decomposeChildren(measureFacts, orderFacts, "net_revenue", "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30");
const mix = decomposeMixRate(measureFacts, orderFacts, "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30");
const splitOk = !!split && Math.abs(split.parts.reduce((s, p) => s + p.value, 0) - split.change) < 0.05 && Math.abs(mix.mix + mix.rate - mix.change) < 0.05;
console.log(`${gaps.length || !splitOk ? "✗" : "✓"} tree identities  ${gaps.length ? gaps.slice(0, 3).join("; ") : "counts reproduce each product node"}${splitOk ? "" : "; decompose parts do not add up"}`);
if (gaps.length || !splitOk) failed = true;

const why = golden.filter((q) => ["W6", "W7", "W8", "W9", "W10", "W11", "W12", "W13", "W14", "W15", "W16", "W17", "W18"].includes(q.id));
const whyAgent = await openAgentDb(lite, orderFacts, weeklyFacts, { calendar: pipeline.eventCalendar, volume: pipeline.sourceDailyVolume, exposures: pipeline.campaignExposures });
const whyRun = await runEvals(why, DEFAULT_ONTOLOGY, agentDbFor(whyAgent.con), "analyst");
whyAgent.close();
const whyFailed = whyRun.cases.filter((c) => !c.passed);
console.log(`${whyFailed.length || why.length !== 13 ? "✗" : "✓"} why and refute  ${whyRun.passed}/${why.length}`);
for (const c of whyFailed) console.log(`    ${c.id} ${c.failure ?? c.got}`);
if (whyFailed.length || why.length !== 13) failed = true;

// Headroom against the planted answer key: the right driver first, and a euro figure in the same range as what the gap cost.
const headroomAgent = await openAgentDb(lite, orderFacts, weeklyFacts, { calendar: pipeline.eventCalendar, volume: pipeline.sourceDailyVolume, exposures: pipeline.campaignExposures });
const h = await answerDeterministic(key.question, DEFAULT_ONTOLOGY, agentDbFor(headroomAgent.con), "analyst");
headroomAgent.close();
const topLabel = DEFAULT_STRATEGY.nodes.find((n) => n.id === key.topNode)!.label;
const euro = h.value ?? 0;
const inBand = euro >= 0.5 * key.withheldRevenue && euro <= 1.5 * key.withheldRevenue;
const headroomOk = h.status === "answered" && h.label === topLabel && inBand;
console.log(`${headroomOk ? "✓" : "✗"} headroom vs answer key  ${h.label ?? h.status} first (expected ${topLabel}); € ${euro.toFixed(0)} against € ${key.withheldRevenue.toFixed(0)} planted (band 50% to 150%)`);
if (!headroomOk) failed = true;

// Simulate against the planted German price rise: per percent of price, order value moves about one percent and frequency falls.
// A 5% rise must have a range for average order value that holds +5%, and a range for orders per customer below zero.
// An analyst may simulate it. Beyond the German limit, or for a role without the right, it must be refused.
const simAgent = await openAgentDb(lite, orderFacts, weeklyFacts, { calendar: pipeline.eventCalendar, volume: pipeline.sourceDailyVolume, exposures: pipeline.campaignExposures });
const simDb = agentDbFor(simAgent.con);
const planted = (DE_PRICE_FACTOR - 1) * 100;
const priceLever = DEFAULT_STRATEGY.levers.find((l) => l.id === "price_change")!;
const sim = await simulateLever(simDb, "steward", { intent: "simulate", segments: [], filters: [], fields: [], purpose: "analysis", lever: "price_change", size: 5, country: "Germany", period: { from: "2026-09-01", to: "2026-11-30", label: "last 90 days" } }, []);
const overCap = await answerDeterministic("What if we raise prices in Germany by 15%?", DEFAULT_ONTOLOGY, simDb, "steward");
const wrongRole = await answerDeterministic("What if we raise prices in Germany by 5%?", DEFAULT_ONTOLOGY, simDb, "marketer");
const analystSim = await answerDeterministic("What if we raise prices in Germany by 5%?", DEFAULT_ONTOLOGY, simDb, "analyst");
simAgent.close();
const node = (id: string) => ("nodes" in sim ? sim.nodes.find((n) => n.leverNode === id) : undefined);
const aov = node("average_order_value");
const opc = node("orders_per_customer");
const simOk = priceLever.sizing?.testedSize === Math.round(planted) && !!aov && aov.low <= 0.05 && aov.high >= 0.05 && !!opc && opc.high < 0 && overCap.status === "refused" && wrongRole.status === "refused" && analystSim.status === "answered";
console.log(`${simOk ? "✓" : "✗"} simulate vs answer key  5% German price rise: order value ${aov ? `${(aov.low * 100).toFixed(1)}% to ${(aov.high * 100).toFixed(1)}%` : "missing"} (planted +5.0%), orders per customer ${opc ? `${(opc.low * 100).toFixed(1)}% to ${(opc.high * 100).toFixed(1)}%` : "missing"} (planted below 0); 15% ${overCap.status}, marketer ${wrongRole.status}, analyst ${analystSim.status}`);
if (!simOk) failed = true;

// Options memo against the what-next answer key (slice 3.2): per scenario it recommends the lever with the
// highest true net value (roll out or test first), or nothing; the decoy is never recommended or rolled out.
const memoAgent = await openAgentDb(lite, orderFacts, weeklyFacts, { calendar: pipeline.eventCalendar, volume: pipeline.sourceDailyVolume, exposures: pipeline.campaignExposures });
const memoDb = agentDbFor(memoAgent.con);
const memoRows: string[] = [];
let memoOk = true;
for (const d of decisionKey) {
  const m = await answerDeterministic(d.scenario.question, DEFAULT_ONTOLOGY, memoDb, d.scenario.role);
  const top = m.options?.[0];
  const pick = top && top.verdict !== "dont" ? top.leverId : null;
  const decoy = m.options?.find((o) => o.leverId === DECOY.leverId);
  const ok = m.status === "answered" && pick === d.scenario.expected && (!decoy || decoy.verdict === "dont");
  if (!ok) memoOk = false;
  memoRows.push(`${ok ? "" : "✗ "}${d.scenario.id} ${pick ? `${top!.verdict === "roll_out" ? "roll out" : "test"} ${pick}` : "nothing"} (expected ${d.scenario.expected ?? "nothing"})`);
}
// Test design (slice 3.3): the planted NL campaign is testable on its own, Belgium only pooled, the German
// price rise not at all, and the decoy has no clean evidence to size a test for.
const designs = [
  ["Design a test for the seasonal email in the Netherlands", "marketer", (t?: TestPlan) => !!t?.feasible && t.countries.length === 1 && t.holdoutPct >= 10],
  ["Design a test for the seasonal email in Belgium", "marketer", (t?: TestPlan) => !!t?.feasible && t.countries[0] === "Belgium" && t.countries.length > 1],
  ["Design a test for a price change in Germany", "steward", (t?: TestPlan) => !!t && !t.feasible],
  ["Design a test for the loyalty points promotion in Belgium", "marketer", (t?: TestPlan) => !t],
] as const;
const designRows: string[] = [];
let designOk = true;
for (const [q, role, ok] of designs) {
  const t = (await answerDeterministic(q, DEFAULT_ONTOLOGY, memoDb, role)).testPlan;
  if (!ok(t)) designOk = false;
  designRows.push(`${ok(t) ? "" : "✗ "}${q.replace("Design a test for ", "")}: ${t ? (t.feasible ? `${t.months} months, ${t.holdoutPct}% held out${t.countries.length > 1 ? `, with ${t.countries.slice(1).join(", ")}` : ""}` : "not enough customers") : "no clean evidence"}`);
}
// Critic (slice 3.4): real what-next answers pass, and every seeded overclaim is caught.
const realMemo = await answerDeterministic(decisionKey[0].scenario.question, DEFAULT_ONTOLOGY, memoDb, decisionKey[0].scenario.role);
const realDesign = await answerDeterministic(designs[0][0], DEFAULT_ONTOLOGY, memoDb, "marketer");
const top = realMemo.options?.[0];
const seeded: [string, AgentAnswer, Role][] = top
  ? [
      ["invented figure", { ...realMemo, text: `${realMemo.text} That adds € 9.999 a month.` }, "marketer"],
      ["promise on Associated", { ...realMemo, text: `${realMemo.text} It will grow revenue.` }, "marketer"],
      ["no test below Tested", { ...realMemo, options: [{ ...top, verdict: "roll_out", test: undefined }] }, "marketer"],
      ["beyond the contact limit", { ...realMemo, options: [{ ...top, sizeValue: 9 }] }, "marketer"],
      ["role may not propose", realMemo, "analyst"],
      ["holdout below minimum", { ...realDesign, testPlan: realDesign.testPlan && { ...realDesign.testPlan, holdoutPct: 5 } }, "marketer"],
    ]
  : [];
const missed = seeded.filter(([, a, role]) => critique(a, "", role, decisionKey[0].scenario.country).length === 0).map(([n]) => n);
const realPass = [realMemo, realDesign].every((a) => a.status === "answered" && a.critic?.findings.length === 0);
const criticOk = seeded.length === 6 && !missed.length && realPass;
console.log(`${criticOk ? "✓" : "✗"} what-next critic  ${seeded.length - missed.length}/${seeded.length} seeded overclaims caught${missed.length ? ` (missed: ${missed.join(", ")})` : ""}; real memo and test design ${realPass ? "pass" : "stopped"}`);
if (!criticOk) failed = true;
memoAgent.close();
console.log(`${designOk ? "✓" : "✗"} test design vs answer key  ${designRows.join("; ")}`);
if (!designOk) failed = true;
console.log(`${memoOk ? "✓" : "✗"} options memo vs answer key  ${memoRows.join("; ")}; decoy ${memoOk ? "not recommended" : "check"}`);
if (!memoOk) failed = true;

// Phase 4 answer key: both planted campaigns, the German one at zero; its naive before-and-after
// reading rises while treated and holdout stay level.
const learnKey = learnAnswerKey(pipeline.causal, DEFAULT_STRATEGY);
const readings = learnKey.map((k) => ({ k, r: campaignReadings(k.campaignId, k.from, k.to, orderFacts, pipeline.campaignExposures) }));
const nlKey = readings.find((x) => x.k.country === "NL");
const deKey = readings.find((x) => x.k.country === "DE");
const learnOk =
  Boolean(nlKey && deKey) &&
  nlKey!.k.upliftPerTreated > 0 && nlKey!.r.low <= nlKey!.k.upliftPerTreated && nlKey!.k.upliftPerTreated <= nlKey!.r.high &&
  deKey!.k.upliftPerTreated === 0 && deKey!.r.treatedAfter > deKey!.r.treatedBefore * 1.2 && deKey!.r.low <= 0 && deKey!.r.high >= 0;
console.log(
  `${learnOk ? "✓" : "✗"} learn answer key  ${readings
    .map(({ k, r }) => `${k.campaignId}: planted ${k.upliftPerTreated.toFixed(3)}/treated, ROI ${(k.roi * 100).toFixed(0)}%; before ${r.treatedBefore.toFixed(2)} → after ${r.treatedAfter.toFixed(2)}, holdout ${r.holdoutAfter.toFixed(2)}, diff ${r.diff.toFixed(3)} (${r.low.toFixed(3)} to ${r.high.toFixed(3)})`)
    .join("; ")}`,
);
if (!learnOk) failed = true;

// A second dataset gets an options memo from the levers in its own import config (issue #41).
const alder = await runImport("examples/alder/dataset.json");
const alderMemos = alder.report.options;
const alderOk = alder.report.ok && alderMemos.length > 0 && alderMemos.every((o) => o.status === "answered") && alderMemos.some((o) => o.top);
console.log(`${alderOk ? "✓" : "✗"} options memo on examples/alder  ${alderMemos.filter((o) => o.status === "answered").length}/${alderMemos.length} memos shown, ${alderMemos.filter((o) => o.top).length} with a recommendation`);
if (!alderOk) failed = true;

// Phase 4 gate: the measure operator against the learn answer key (slice 4.2).
const measureAgent = await openAgentDb(lite, orderFacts, weeklyFacts, { calendar: pipeline.eventCalendar, volume: pipeline.sourceDailyVolume, exposures: pipeline.campaignExposures });
const measureDb = agentDbFor(measureAgent.con);
const measureRows: string[] = [];
let measureOk = true;
for (const k of learnKey) {
  const word = k.country === "NL" ? "Dutch spring" : "German autumn";
  const a = await answerDeterministic(`Did the ${word} email work?`, DEFAULT_ONTOLOGY, measureDb, "analyst");
  const m = a.measure;
  const inside = Boolean(m && m.low <= k.upliftPerTreated && k.upliftPerTreated <= m.high);
  const verdictOk = k.upliftPerTreated === 0 ? m?.verdict === "no_effect" : m?.verdict !== "no_effect" && m?.verdict !== "hurt";
  if (!(inside && verdictOk)) measureOk = false;
  measureRows.push(`${k.campaignId}: ${m ? `${m.verdict}, ${m.diff.toFixed(3)} (${m.low.toFixed(3)} to ${m.high.toFixed(3)})` : a.status} vs planted ${k.upliftPerTreated.toFixed(3)}`);
}
const noHoldout = await answerDeterministic("Did the Sinterklaas gift guide work?", DEFAULT_ONTOLOGY, measureDb, "analyst");
// Evidence library (slice 4.4): each zero-effect result in the library stops the memo from offering
// that lever as "test first" on the old evidence in its country; the answer key D1/D2 above still holds.
const libraryRows: string[] = [];
let libraryOk = EVIDENCE_LIBRARY.length > 0;
for (const entry of EVIDENCE_LIBRARY) {
  const name = activeDataset().countries.find((c) => c.code === entry.country)?.name ?? entry.country;
  const memo = await optionsFor(measureDb, "marketer", name, []);
  const line = "lines" in memo ? memo.lines.find((l) => l.leverId === entry.leverId) : undefined;
  // the finding is written text: it has to quote what the measure reads today
  const m = await measureCampaign(measureDb, "analyst", entry.eventId, []);
  const read = "diff" in m ? `${m.diff.toFixed(3)} repeat orders per customer (${m.low.toFixed(3)} to ${m.high.toFixed(3)})` : "";
  const ok = Boolean(line && line.verdict === "dont" && /its own test here/.test(line.reason) && read !== "" && entry.finding.includes(read));
  if (!ok) libraryOk = false;
  libraryRows.push(`${entry.leverId} in ${name}: ${line ? line.verdict : "missing"} after ${entry.eventId}`);
}
// What we learned (slice 4.5): the German email reached its review date in the brief's last four
// weeks, reads as no effect, and the memo shows the seasonal email moving off "test first" there.
const briefWeek = buildWeeklyBrief(pipeline.measureFacts, DEFAULT_STRATEGY, AS_OF.toISOString().slice(0, 10), pipeline.sourceDailyVolume);
const learned = await whatWeLearned(measureDb, DEFAULT_STRATEGY, briefWeek.weekEnd);
const deLearned = learned.find((l) => l.campaignId === "CMP-DE-AUTUMN-26");
const learnedOk = Boolean(deLearned && deLearned.verdict === "no_effect" && deLearned.change?.before?.verdict === "test_first" && deLearned.change?.after?.verdict === "dont") && !learned.some((l) => l.campaignId === "CMP-NL-SPRING-26");
measureAgent.close();
if (noHoldout.status === "answered" || noHoldout.measure) measureOk = false;
measureRows.push(`no holdout: ${noHoldout.status === "answered" ? "claimed an uplift" : "no uplift claimed"}`);
console.log(`${measureOk ? "✓" : "✗"} measure vs learn answer key  ${measureRows.join("; ")}`);
if (!measureOk) failed = true;
console.log(`${libraryOk ? "✓" : "✗"} evidence library  ${libraryRows.join("; ")}`);
if (!libraryOk) failed = true;
console.log(`${learnedOk ? "✓" : "✗"} what we learned  ${learned.map((l) => `${l.campaignId} reviewed ${l.review}: ${l.verdict}${l.change ? `, ${l.change.leverId} ${l.change.before?.verdict ?? "-"} → ${l.change.after?.verdict ?? "-"}` : ""}`).join("; ") || "nothing reviewed"} (week to ${briefWeek.weekEnd})`);
if (!learnedOk) failed = true;

process.exit(failed ? 1 : 0);
