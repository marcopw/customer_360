/**
 * Deterministic, ontology-grounded semantic parser.
 *
 * It knows only a small grammar of question words ("how many", "top", "by", "which"...).
 * Every domain word must be linked to an ontology element (class, property, value, metric,
 * segment, ranking, relation). Anything it cannot link is reported and the agent abstains
 * instead of guessing, so the ontology directly controls what the agent understands.
 */
import type { ElementRef, Ontology, Role } from "../ontology/types";
import { execute } from "./executor";
import { type AgentAnswer, type AgentSource, groupKeys, type Plan, sourceCtx, type TraceStep } from "./types";
import { findPeriod, periodWindows, resolvePeriod, type Period } from "./calendar";
import { eventCalendarRows } from "../data/causal";
import { activeDataset, countryCode } from "../dataset/config";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import type { StrategyModel } from "../strategy/types";
import { type Link, type LinkRef, unrepresentedLinks } from "./coverage";
import { ORDER_INTENTS, metricGrain, propertyGrain } from "./validate";

const PRIORITY: Record<LinkRef["kind"], number> = { metric: 0, segment: 1, ranking: 2, value: 3, property: 4, relation: 5, class: 6 };

/** Grammar words: question scaffolding that carries no domain meaning. */
const STRUCTURAL = new Set(
  (
    "how many much what whats which who whom whose is are was were be been being the a an of in on at to for from with by per each across our we us you " +
    "do does did have has had there their them they me my i show list give tell about all top best highest most lowest least largest biggest smallest " +
    "number count total average avg mean more than over above under below less fewer greater and or that this these those any some it its " +
    "live lives living based located can could should get gets please into build create make find get audience target send export activate " +
    "overall currently now today right sum leads lead largest compare breakdown split rank ranked one ones between bottom determine determines account accounts drive drives represent represents generate generates contribute contributes responsible up share hold holds proportion percentage compared"
  ).split(" "),
);

const RANK_WORDS = new Set(["top", "best", "highest", "most", "largest", "biggest", "lowest", "least", "smallest", "bottom"]);
const ASC_WORDS = new Set(["lowest", "least", "smallest", "bottom"]);
const ACTIVATION_WORDS = new Set(["audience", "target", "send", "export", "activate", "build"]);
const LIST_WORDS = new Set(["list", "show", "who", "whom", "give"]);
const GROUP_WORDS = new Set(["by", "per", "each", "across", "between"]);
const QUESTION_GROUP_WORDS = new Set(["which", "what"]);
const COMPARE_WORDS = new Set(["difference", "differences", "differ", "gap", "spread", "versus", "vs"]);
/** Words that ask how a measure moved from one period to the one before. */
const CHANGE_WORDS = new Set(["change", "changed", "changes", "grow", "grew", "growth", "increase", "increased", "decrease", "decreased", "drop", "dropped", "rise", "rose", "fall", "fell"]);
const PERCENT_RE = /^(\d+(?:\.\d+)?)%$/;
const QUALITY_WORDS = new Set(["best", "top"]);
const AVG_WORDS = new Set(["average", "avg", "mean"]);
const TOTAL_WORDS = new Set(["total", "sum"]);
const COMPARATORS: [string[], ">" | ">=" | "<" | "<="][] = [
  [["more", "than"], ">"],
  [["greater", "than"], ">"],
  [["over"], ">"],
  [["above"], ">"],
  [["at", "least"], ">="],
  [["fewer", "than"], "<"],
  [["less", "than"], "<"],
  [["under"], "<"],
  [["below"], "<"],
];

export function tokenize(q: string): string[] {
  return q
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[€£]\s?/g, " € ")
    .replace(/(\d)\s?(euros?|eur)\b/g, "$1 €")
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/[?!.,;:()"]/g, " ")
    .replace(/'s\b/g, "")
    .replace(/'/g, "")
    .split(/\s+/)
    .filter(Boolean);
}

const stem = (t: string) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);
const keyOf = (tokens: string[]) => tokens.map(stem).join(" ");

export function buildLexicon(o: Ontology): Map<string, LinkRef[]> {
  const lex = new Map<string, LinkRef[]>();
  const add = (phrase: string, ref: LinkRef) => {
    const k = keyOf(tokenize(phrase));
    if (!k) return;
    const list = lex.get(k) ?? [];
    if (!list.some((r) => JSON.stringify(r) === JSON.stringify(ref))) list.push(ref);
    lex.set(k, list);
  };
  for (const c of o.classes) [c.label, ...c.synonyms].forEach((s) => add(s, { kind: "class", id: c.id, label: c.label }));
  for (const p of o.properties) {
    [p.label, ...p.synonyms].forEach((s) => add(s, { kind: "property", id: p.id, label: p.label }));
    for (const v of p.values ?? []) {
      add(v, { kind: "value", property: p.id, value: v, label: `${p.label} = ${v}` });
      for (const syn of p.valueSynonyms?.[v] ?? []) add(syn, { kind: "value", property: p.id, value: v, label: `${p.label} = ${v}` });
    }
  }
  for (const r of o.relations) [r.label, ...r.synonyms].forEach((s) => add(s, { kind: "relation", id: r.id, label: `${r.from} ${r.label} ${r.to}` }));
  for (const m of o.metrics) [m.label, ...m.synonyms].forEach((s) => add(s, { kind: "metric", id: m.id, label: m.label }));
  for (const s of o.segments) [s.label, ...s.synonyms].forEach((x) => add(x, { kind: "segment", id: s.id, label: s.label }));
  for (const r of o.rankings) [r.label, ...r.synonyms].forEach((x) => add(x, { kind: "ranking", id: r.id, label: r.label }));
  return lex;
}

export function linkTokens(tokens: string[], lex: Map<string, LinkRef[]>): { links: Link[]; covered: boolean[] } {
  const links: Link[] = [];
  const covered = tokens.map(() => false);
  let i = 0;
  while (i < tokens.length) {
    let matched = false;
    for (let len = Math.min(7, tokens.length - i); len >= 1; len--) {
      const refs = lex.get(keyOf(tokens.slice(i, i + len)));
      if (!refs) continue;
      // a single structural word is never linked on its own (e.g. "most", "top")
      if (len === 1 && STRUCTURAL.has(tokens[i]) && !refs.some((r) => r.kind === "value")) continue;
      // "which store", "by channel": after a grouping word a property beats a value with the same name
      const grouping = GROUP_WORDS.has(tokens[i - 1] ?? "") || QUESTION_GROUP_WORDS.has(tokens[i - 1] ?? "");
      const ref = (grouping && refs.find((r) => r.kind === "property")) || [...refs].sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind])[0];
      links.push({ start: i, end: i + len, text: tokens.slice(i, i + len).join(" "), ref });
      for (let k = i; k < i + len; k++) covered[k] = true;
      i += len;
      matched = true;
      break;
    }
    if (!matched) i++;
  }
  return { links, covered };
}

export interface PlannerResult {
  plan: Plan | null;
  links: Link[];
  unknown: string[];
  trace: TraceStep[];
  reason?: string;
}

/** Strategy node words come from the model's labels, longest first ("orders per customer" before "orders"). */
const nodeWords = (model: StrategyModel): [string, string][] =>
  model.nodes.flatMap((n) => [n.label, ...(n.aliases ?? [])].map((w): [string, string] => [w.toLowerCase(), n.id])).sort((x, y) => y[0].length - x[0].length);
/** Country words come from the active dataset: the name in the data, the name in a sentence and any extra words. */
const countryWords = (): [string, string][] =>
  activeDataset().countries.flatMap((c) => [c.name, (c.inSentence ?? "").replace(/^the /i, ""), ...(c.words ?? [])].filter(Boolean).map((w): [string, string] => [w.toLowerCase(), c.name]));
const hasWord = (q: string, w: string) => new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "u").test(q);
/** Words that ask for a cause. Movement words ("change", "drop") count only next to one of these. */
const WHY = /\b(why|explain|explains|explained|behind|driving|drove|drives|driver|drivers|reason|reasons|cause|causes|caused|trends?)\b|\bwhat (made|led to)\b|\bdue to\b/;
/** Movement words a why question may carry; they add nothing to the plan beyond the period comparison. */
const MOVE_WORDS = ["improve", "improved", "improves", "improving", "improvement", "worsen", "worsened", "better", "worse", "change", "changes", "changing", "drop", "drops", "dropped", "increase", "increases", "increased", "decrease", "decreased", "decline", "declined", "grow", "grew", "growth", "jump", "jumped", "dip", "dipped", "spike", "up", "down", "went", "go", "goes", "move", "moved", "movement", "shift", "shifted", "rising", "falling", "lower", "higher"];
const STRATEGY_WORDS = new Set([...MOVE_WORDS, "compared", "against", "than", "explained", "drives", "driver", "drivers", "reason", "reasons", "causes", "caused", "made", "led", "due", "main", "outside", "normal", "range", "detect", "decompose", "mix", "rate", "versus", "vs", "or", "change", "changed", "why", "did", "rise", "rose", "fall", "fell", "refute", "cause", "explain", "explains", "trend", "trends", "behind", "driving", "drove", "happened", "happening", "going", "on"]);

const HEADROOM = /\b(growth opportunit(y|ies)|headroom|room to grow)\b/;
const HEADROOM_WORDS = new Set(["compare", "growth", "opportunity", "opportunities", "headroom", "room", "grow", "terms", "biggest", "largest", "where", "is", "are", "what", "versus", "vs", "against", "with", "between"]);

/** Headroom: "Compare Germany and the Netherlands in terms of growth opportunities in january to june". */
function planHeadroom(question: string, model: StrategyModel): PlannerResult | null {
  const q = question.toLowerCase();
  if (!HEADROOM.test(q)) return null;
  const trace: TraceStep[] = [{ step: "Strategy operator", detail: "headroom" }];
  const words = countryWords()
    .map(([w, name]) => ({ w, name, at: q.search(new RegExp(`(?<![\\p{L}])${w}(?![\\p{L}])`, "u")) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at);
  const countries = [...new Set(words.map((x) => x.name))];
  if (countries.length === 0) return { plan: null, links: [], unknown: [], trace, reason: "Headroom needs a country, such as Germany, or two to compare." };
  if (countries.length > 2) return { plan: null, links: [], unknown: [], trace, reason: "Headroom compares at most two countries at a time." };
  const tokens = tokenize(question);
  const named = findPeriod(tokens);
  if (named && "unknown" in named) return { plan: null, links: [], unknown: [], trace, reason: "This strategy question needs an agreed period, such as last month." };
  // No period named: size the last 90 days, and say so in the trace and the answer.
  const found = named ?? { start: 0, end: 0, period: resolvePeriod("last 90 days")! };
  if (!named) trace.push({ step: "Period", detail: "No period named: the last 90 days" });
  const nodeWord = nodeWords(model).find(([w]) => q.includes(w));
  const covered = tokens.map(() => false);
  const mark = (phrase: string) => {
    const ws = phrase.split(" ");
    for (let i = 0; i <= tokens.length - ws.length; i++) if (ws.every((w, k) => tokens[i + k] === w)) for (let k = 0; k < ws.length; k++) covered[i + k] = true;
  };
  for (const x of words) mark(x.w);
  if (nodeWord) mark(nodeWord[0]);
  for (let i = found.start; i < found.end; i++) covered[i] = true;
  const unknown = tokens.filter((t, i) => !covered[i] && !STRUCTURAL.has(t) && !STRATEGY_WORDS.has(t) && !HEADROOM_WORDS.has(t));
  if (unknown.length) {
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links: [], unknown, trace, reason: `I can't apply ${unknown.map((u) => `"${u}"`).join(", ")} to this headroom question, so I won't widen it.` };
  }
  trace.push({ step: "Check coverage", detail: "Every strategy word is represented in the plan" });
  const plan: Plan = {
    intent: "headroom",
    segments: [],
    filters: [],
    fields: [],
    purpose: "analysis",
    country: countries[0],
    ...(countries[1] ? { benchmarkCountry: countries[1] } : {}),
    ...(nodeWord ? { node: nodeWord[1] } : {}),
    period: { from: found.period.from, to: found.period.to, label: found.period.label },
  };
  trace.push({ step: "Plan", detail: `headroom ${countries.join(" and ")} ${found.period.label}${plan.node ? ` on ${plan.node}` : ""}` });
  return { plan, links: [], unknown: [], trace };
}

const SIMULATE = /\b(simulate|what if|what happens if|what would happen if)\b/;
const SIMULATE_WORDS = new Set(["simulate", "if", "happen", "happens", "would", "raise", "raised", "increase", "increased", "lift", "lower", "lowered", "cut", "reduce", "reduced", "decrease", "run", "ran", "use", "used", "send", "sent", "%", "percent", "contacts", "contact", "emails", "email", "mails", "month", "times", "time", "a", "had", "over", "prices", "price"]);
const SIZE_UP = /\b(raise|raised|increase|increased|lift|up)\b/;
const SIZE_DOWN = /\b(lower|lowered|cut|reduce|reduced|decrease|down)\b/;

/** Words that name a lever: its full label, and each word of its label that no other lever uses (stems compared). */
function leverWords(model: StrategyModel): [string, string][] {
  const words = (l: string) => l.toLowerCase().split(/[\s-]+/).filter((w) => w.length > 3);
  const out: [string, string][] = model.levers.map((l) => [l.label.toLowerCase(), l.id]);
  for (const l of model.levers) for (const w of words(l.label)) if (model.levers.filter((x) => words(x.label).map(stem).includes(stem(w))).length === 1) out.push([w, l.id]);
  return out.sort((a, b) => b[0].length - a[0].length);
}

function planSimulate(question: string, model: StrategyModel): PlannerResult | null {
  const q = question.toLowerCase();
  if (!SIMULATE.test(q)) return null;
  const trace: TraceStep[] = [{ step: "Strategy operator", detail: "simulate" }];
  const tokens = tokenize(question.replace(/(\d)\s*%/g, "$1 %"));
  const hits = leverWords(model).filter(([w]) => w.split(" ").every((x) => tokens.some((t) => stem(t) === stem(x))));
  const levers = [...new Set(hits.map(([, id]) => id))];
  if (levers.length !== 1) return { plan: null, links: [], unknown: [], trace, reason: levers.length ? "Simulate one lever at a time." : `Name a lever to simulate: ${model.levers.map((l) => l.label.toLowerCase()).join(", ")}.` };
  const lever = model.levers.find((l) => l.id === levers[0])!;
  const country = countryWords().find(([w]) => hasWord(q, w));
  if (!country) return { plan: null, links: [], unknown: [], trace, reason: "Simulate needs a country: limits are set per country." };
  const num = tokens.findIndex((t) => /^\d+(\.\d+)?$/.test(t));
  const pctLever = lever.sizing?.unit === "pct";
  let size = num >= 0 ? Number(tokens[num]) : NaN;
  if (Number.isNaN(size) && !pctLever && /\b(an|one)\b/.test(q)) size = 1;
  if (Number.isNaN(size)) return { plan: null, links: [], unknown: [], trace, reason: pctLever ? "Say how big the change is, such as 5%." : "Say how many contacts per customer per month, such as 1." };
  if (pctLever && SIZE_DOWN.test(q) && !SIZE_UP.test(q)) size = -size;
  const named = findPeriod(tokens);
  if (named && "unknown" in named) return { plan: null, links: [], unknown: [], trace, reason: "This strategy question needs an agreed period, such as last month." };
  const found = named ?? { start: 0, end: 0, period: resolvePeriod("last 90 days")! };
  if (!named) trace.push({ step: "Period", detail: "No period named: the last 90 days" });
  const covered = tokens.map((t, i) => i === num || SIMULATE_WORDS.has(t) || STRUCTURAL.has(t) || STRATEGY_WORDS.has(t) || (i >= found.start && i < found.end));
  for (const [w] of [...hits, country]) {
    const ws = w.split(" ");
    for (let i = 0; i <= tokens.length - ws.length; i++) if (ws.every((x, k) => stem(tokens[i + k]) === stem(x))) for (let k = 0; k < ws.length; k++) covered[i + k] = true;
  }
  const unknown = tokens.filter((_, i) => !covered[i]);
  if (unknown.length) {
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links: [], unknown, trace, reason: `I can't apply ${unknown.map((u) => `"${u}"`).join(", ")} to this simulation, so I won't guess.` };
  }
  trace.push({ step: "Check coverage", detail: "Every strategy word is represented in the plan" });
  const plan: Plan = { intent: "simulate", segments: [], filters: [], fields: [], purpose: "analysis", lever: lever.id, size, country: country[1], period: { from: found.period.from, to: found.period.to, label: found.period.label } };
  trace.push({ step: "Plan", detail: `simulate ${lever.id} ${size} in ${country[1]} over ${found.period.label}` });
  return { plan, links: [], unknown: [], trace };
}

const OPTIONS = /\b(what (should|could|can) (we|i) do|what (are|is) (our|the|my) (best )?options?|what next|what to do next|how (should|could|can) (we|i) grow|options? memo)\b/;
const OPTIONS_WORDS = new Set(["what", "should", "could", "can", "we", "i", "do", "to", "grow", "growing", "increase", "raise", "lift", "improve", "boost", "net", "revenue", "sales", "turnover", "options", "option", "memo", "next", "how", "best", "our", "my", "are", "is", "levers", "lever"]);

/** "What should we do to grow net revenue in Belgium?": every lever the role may propose there, with a verdict. */
function planOptions(question: string): PlannerResult | null {
  const q = question.toLowerCase();
  if (!OPTIONS.test(q)) return null;
  const trace: TraceStep[] = [{ step: "Strategy operator", detail: "options memo" }];
  const country = countryWords().find(([w]) => hasWord(q, w));
  if (!country) return { plan: null, links: [], unknown: [], trace, reason: "An options memo needs a country: levers, limits and costs are set per country." };
  const tokens = tokenize(question);
  const cw = country[0].split(" ");
  const covered = tokens.map((t) => OPTIONS_WORDS.has(t) || STRUCTURAL.has(t));
  for (let i = 0; i <= tokens.length - cw.length; i++) if (cw.every((x, k) => tokens[i + k] === x)) for (let k = 0; k < cw.length; k++) covered[i + k] = true;
  const unknown = tokens.filter((_, i) => !covered[i]);
  if (unknown.length) {
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links: [], unknown, trace, reason: `The options memo weighs levers on the goal, net revenue, over the next three months. I can't apply ${unknown.map((u) => `"${u}"`).join(", ")}, so I won't narrow or widen it.` };
  }
  trace.push({ step: "Check coverage", detail: "Every word is represented in the plan" });
  trace.push({ step: "Plan", detail: `options memo for ${country[1]}` });
  return { plan: { intent: "options", segments: [], filters: [], fields: [], purpose: "analysis", country: country[1] }, links: [], unknown: [], trace };
}

const MEASURE = /\b(did|has|have)\b.*\bwork(ed)?\b|\b(uplift|roi|return on (margin|investment)|pay (off|back)|paid (off|back))\b|\bmeasure (the )?(campaign|email|effect)/;
const MEASURE_WORDS = new Set(["did", "has", "have", "the", "our", "my", "a", "work", "worked", "it", "uplift", "lift", "roi", "return", "on", "margin", "investment", "of", "what", "was", "is", "were", "measure", "campaign", "email", "emails", "mailing", "effect", "pay", "paid", "off", "back", "how", "much", "really", "actually", "in", "and", "for", "against", "holdout"]);
const CAMPAIGN_GENERIC = new Set(["email", "campaign", "programme", "mailing", "launch"]);

/** "Did the Dutch spring email work?": a campaign on the calendar, read against its random holdout. */
function planMeasure(question: string): PlannerResult | null {
  const q = question.toLowerCase();
  if (!MEASURE.test(q) || WHY.test(q)) return null;
  const trace: TraceStep[] = [{ step: "Strategy operator", detail: "measure a campaign" }];
  const tokens = tokenize(question);
  const has = (w: string) => tokens.some((t) => stem(t) === stem(w));
  const named = countryWords().filter(([w]) => hasWord(q, w));
  const codes = new Set(named.map(([, c]) => countryCode(c, activeDataset())));
  const campaigns = eventCalendarRows().filter((e) => e.kind === "campaign");
  // a campaign is named when every distinctive word of its name is in the question; a country, if named, must be its own
  const words = (e: (typeof campaigns)[number]) => e.name.toLowerCase().split(/\s+/).filter((w) => !CAMPAIGN_GENERIC.has(w) && w.toUpperCase() !== e.country);
  const hits = campaigns.filter((e) => q.includes(e.event_id.toLowerCase()) || (words(e).length > 0 && words(e).every(has) && (!codes.size || (e.country !== null && codes.has(e.country)))));
  if (hits.length !== 1)
    return { plan: null, links: [], unknown: [], trace, reason: hits.length ? `Which one: ${hits.map((e) => e.name).join(" or ")}?` : "Name a campaign on the event calendar to measure, such as the Dutch spring email." };
  const hit = hits[0];
  const covered = tokens.map((t) => MEASURE_WORDS.has(t) || STRUCTURAL.has(t) || words(hit).some((w) => stem(w) === stem(t)) || t === hit.event_id.toLowerCase());
  for (const [w] of named) {
    const ws = w.split(" ");
    for (let i = 0; i <= tokens.length - ws.length; i++) if (ws.every((x, k) => tokens[i + k] === x)) for (let k = 0; k < ws.length; k++) covered[i + k] = true;
  }
  const unknown = tokens.filter((_, i) => !covered[i]);
  if (unknown.length) {
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links: [], unknown, trace, reason: `A measure reads repeat orders against the campaign's random holdout. I can't apply ${unknown.map((u) => `"${u}"`).join(", ")}, so I won't guess.` };
  }
  trace.push({ step: "Check coverage", detail: "Every word is represented in the plan" });
  trace.push({ step: "Plan", detail: `measure ${hit.event_id} against its holdout` });
  return { plan: { intent: "measure", segments: [], filters: [], fields: [], purpose: "analysis", cause: hit.event_id }, links: [], unknown: [], trace };
}

const TEST_DESIGN = /\b((design|plan|set up|run) (a |an )?(randomi[sz]ed )?(test|experiment)|how (should|could|would|do|can) (we|i) test|test (design|plan))\b/;
const TEST_WORDS = new Set(["design", "plan", "set", "up", "run", "a", "an", "test", "experiment", "randomised", "randomized", "how", "should", "could", "would", "do", "can", "we", "i", "for", "of", "the", "in", "our", "with", "holdout", "email", "emails", "mail", "mailing", "campaign", "promotion", "programme", "change"]);

/** "Design a test for the seasonal email in Belgium": holdout, group sizes, duration and review date. */
function planTestDesign(question: string, model: StrategyModel): PlannerResult | null {
  const q = question.toLowerCase();
  if (!TEST_DESIGN.test(q)) return null;
  const trace: TraceStep[] = [{ step: "Strategy operator", detail: "test design" }];
  const tokens = tokenize(question);
  const hits = leverWords(model).filter(([w]) => w.split(" ").every((x) => tokens.some((t) => stem(t) === stem(x))));
  const levers = [...new Set(hits.map(([, id]) => id))];
  if (levers.length !== 1) return { plan: null, links: [], unknown: [], trace, reason: levers.length ? "Design a test for one lever at a time." : `Name a lever to test: ${model.levers.map((l) => l.label.toLowerCase()).join(", ")}.` };
  const country = countryWords().find(([w]) => hasWord(q, w));
  if (!country) return { plan: null, links: [], unknown: [], trace, reason: "A test design needs a country: customers, limits and consent are per country." };
  const covered = tokens.map((t) => TEST_WORDS.has(t) || STRUCTURAL.has(t));
  for (const [w] of [...hits, country]) {
    const ws = w.split(" ");
    for (let i = 0; i <= tokens.length - ws.length; i++) if (ws.every((x, k) => stem(tokens[i + k]) === stem(x))) for (let k = 0; k < ws.length; k++) covered[i + k] = true;
  }
  const unknown = tokens.filter((_, i) => !covered[i]);
  if (unknown.length) {
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links: [], unknown, trace, reason: `I can't apply ${unknown.map((u) => `"${u}"`).join(", ")} to this test design, so I won't guess.` };
  }
  trace.push({ step: "Check coverage", detail: "Every word is represented in the plan" });
  trace.push({ step: "Plan", detail: `test design for ${levers[0]} in ${country[1]}` });
  return { plan: { intent: "test_design", segments: [], filters: [], fields: [], purpose: "analysis", lever: levers[0], country: country[1] }, links: [], unknown: [], trace };
}

/** Detect, decompose, why and refute run only when the question names a strategy node. Other questions fall through. */
function planStrategy(question: string, model: StrategyModel): PlannerResult | null {
  const measure = planMeasure(question);
  if (measure) return measure;
  const simulate = planSimulate(question, model);
  if (simulate) return simulate;
  const testDesign = planTestDesign(question, model);
  if (testDesign) return testDesign;
  const options = planOptions(question);
  if (options) return options;
  const headroom = planHeadroom(question, model);
  if (headroom) return headroom;
  const q = question.toLowerCase();
  const detect = /\b(outside|normal range|detect)\b/.test(q);
  const decompose = /\b(decompose|mix or rate|mix versus rate)\b/.test(q);
  const refute = /\brefute\b/.test(q);
  // "Explain the revenue trend", "what is the reason for the revenue change", "what drove the drop":
  // the why playbook, in words people use. A move word alone ("how did revenue change") stays descriptive.
  const why = WHY.test(q);
  if (!detect && !decompose && !refute && !why) return null;
  const nodeWord = nodeWords(model).find(([w]) => hasWord(q, w));
  if (!nodeWord) return null;
  const countryWord = countryWords().find(([w]) => hasWord(q, w));
  const tokens = tokenize(question);
  const raw = findPeriod(tokens);
  const named = vsLast(tokens, raw);
  // A why question without a period explains the last complete month against the month before, and says so.
  const found = named ?? (why && !refute ? { start: 0, end: 0, period: resolvePeriod("last month")! } : null);
  const cause = refute ? eventCalendarRows().find((e) => q.includes(e.name.toLowerCase()) || q.includes(e.event_id.toLowerCase())) : undefined;
  const intent = refute ? "refute" : why ? "diagnose" : detect ? "detect" : "decompose";
  const trace: TraceStep[] = [{ step: "Strategy operator", detail: intent }];
  if (!named && found) trace.push({ step: "Period", detail: "No period named: last month" });
  if (raw && named && !("unknown" in raw) && !("unknown" in named) && raw.period !== named.period) trace.push({ step: "Period", detail: `Compared with ${raw.period.label}: ${named.period.label} against it` });
  if (!found || "unknown" in found) return { plan: null, links: [], unknown: [], trace, reason: "This strategy question needs an agreed period, such as last month." };
  if (refute && !cause) return { plan: null, links: [], unknown: [], trace, reason: "Refute needs a cause named on the event calendar." };
  const covered = tokens.map(() => false);
  const mark = (phrase: string) => {
    const words = phrase.split(" ");
    for (let i = 0; i <= tokens.length - words.length; i++) {
      if (words.every((w, k) => tokens[i + k] === w)) for (let k = 0; k < words.length; k++) covered[i + k] = true;
    }
  };
  mark(nodeWord[0]);
  if (countryWord) mark(countryWord[0]);
  if (cause) {
    mark(cause.name.toLowerCase());
    mark(cause.event_id.toLowerCase());
  }
  for (let i = found.start; i < found.end; i++) covered[i] = true;
  const unknown = tokens.filter((t, i) => !covered[i] && !STRUCTURAL.has(t) && !STRATEGY_WORDS.has(t));
  if (unknown.length) {
    const reason = `I can't apply ${unknown.map((u) => `"${u}"`).join(", ")} to this strategy question, so I won't widen it.`;
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links: [], unknown, trace, reason };
  }
  trace.push({ step: "Check coverage", detail: "Every strategy word is represented in the plan" });
  const plan: Plan = {
    intent,
    segments: [],
    filters: [],
    fields: [],
    purpose: "analysis",
    node: nodeWord[1],
    period: { from: found.period.from, to: found.period.to, label: found.period.label },
    ...(countryWord ? { country: countryWord[1] } : {}),
    ...(decompose && !why && !refute ? { decomposeBy: /\bmix\b/.test(q) ? "segment" : "children" } : {}),
    ...(cause ? { cause: cause.event_id } : {}),
  };
  trace.push({ step: "Plan", detail: `${plan.intent} ${plan.node} ${found.period.label}${plan.country ? ` ${plan.country}` : ""}` });
  return { plan, links: [], unknown: [], trace };
}

/**
 * "Revenue vs last quarter", "compared with last month": last quarter is the baseline, not the window
 * explained. The window becomes this quarter (or month) so far, which the why playbook compares with
 * the same days of the period named.
 */
function vsLast(tokens: string[], found: ReturnType<typeof findPeriod>): ReturnType<typeof findPeriod> {
  if (!found || "unknown" in found) return found;
  const unit = /^last (month|quarter)$/.exec(found.period.label)?.[1];
  const before = tokens.slice(Math.max(0, found.start - 2), found.start).join(" ");
  if (!unit || !/(^|\s)(vs|versus|against|than|on|compared to|compared with)$/.test(before)) return found;
  const current = resolvePeriod(`this ${unit}`);
  return current ? { ...found, period: current } : found;
}

/** True when the question is for a strategy operator (why, detect, decompose, refute, headroom, simulate). */
export const isStrategyQuestion = (question: string, model: StrategyModel = DEFAULT_STRATEGY) => planStrategy(question, model) !== null;

export function planQuestion(question: string, o: Ontology, model: StrategyModel = DEFAULT_STRATEGY): PlannerResult {
  const strategy = planStrategy(question, model);
  if (strategy) return strategy;
  const tokens = tokenize(question);
  const lex = buildLexicon(o);
  // an agreed period ("last month") wins over a concept inside it ("month"), but not over a longer
  // ontology phrase that contains it (a synonym such as "shopped with us in the last year")
  let { links, covered } = linkTokens(tokens, lex);
  const early = findPeriod(tokens);
  if (early && !("unknown" in early)) {
    const inside = (l: Link) => l.start < early.end && l.end > early.start && !(l.start <= early.start && l.end >= early.end && l.end - l.start > early.end - early.start);
    if (links.some(inside)) ({ links, covered } = linkTokens(tokens.map((t, i) => (i >= early.start && i < early.end ? "\u0000" : t)), lex));
  }
  const trace: TraceStep[] = [];
  trace.push({
    step: "Link terms",
    detail: links.length ? links.map((l) => `"${l.text}" → ${l.ref.kind} ${l.ref.label}`).join("; ") : "No ontology terms recognised",
  });

  // period phrases ("last month", "last 90 days") are resolved by the calendar module, never guessed
  let period: Period | undefined;
  const found = findPeriod(tokens.map((t, i) => (covered[i] ? "\u0000" : t)));
  if (found && "unknown" in found) {
    const reason = `"${found.unknown}" is not an agreed period, so I won't guess its dates. Agreed periods: ${Object.keys(periodWindows()).join(", ")}.`;
    trace.push({ step: "Resolve period", detail: reason });
    return { plan: null, links, unknown: [found.unknown], trace, reason };
  }
  if (found) {
    period = found.period;
    for (let k = found.start; k < found.end; k++) covered[k] = true;
    trace.push({ step: "Resolve period", detail: `"${period.label}" → order date ${period.from} to ${period.to}` });
  }

  // numbers, ids and comparators
  const isNum = (t: string) => /^\d+(\.\d+)?k?$/.test(t);
  const num = (t: string) => (t.endsWith("k") ? Number(t.slice(0, -1)) * 1000 : Number(t));
  let entity: string | undefined;
  tokens.forEach((t, i) => {
    if (/^k-\d{5}$/.test(t)) {
      entity = t.toUpperCase();
      covered[i] = true;
    }
    if (isNum(t) || t === "€") covered[i] = true;
    if (PERCENT_RE.test(t) || ((t === "percent" || t === "pct") && isNum(tokens[i - 1] ?? ""))) covered[i] = true;
    if (COMPARE_WORDS.has(t) || CHANGE_WORDS.has(t)) covered[i] = true;
  });
  // operator phrases: "top 10%", "bottom 5 percent"
  let sharePhrase: { percent: number; order: "asc" | "desc"; at: number } | undefined;
  tokens.forEach((t, i) => {
    const pm = t.match(PERCENT_RE);
    const percent = pm ? Number(pm[1]) : (tokens[i + 1] === "percent" || tokens[i + 1] === "pct") && isNum(t) ? num(t) : null;
    if (percent === null || sharePhrase) return;
    const before = tokens[i - 1];
    if (before && RANK_WORDS.has(before)) sharePhrase = { percent, order: ASC_WORDS.has(before) ? "asc" : "desc", at: i };
  });
  let consumedPareto: number | undefined;
  // "average lifetime value of the top 10 customers": a count of customers, when the question aggregates them
  let countPhrase: { count: number; order: "asc" | "desc"; at: number } | undefined;
  const aggregating = tokens.some((t) => AVG_WORDS.has(t) || TOTAL_WORDS.has(t)) || links.some((l) => l.ref.kind === "metric") || (tokens.includes("how") && tokens.includes("many"));
  if (!sharePhrase && aggregating)
    tokens.forEach((t, i) => {
      if (countPhrase || !/^\d+$/.test(t) || !RANK_WORDS.has(tokens[i - 1] ?? "")) return;
      const next = links.find((l) => l.start === i + 1);
      if (next?.ref.kind === "class" && next.ref.id === "customer") countPhrase = { count: Number(t), order: ASC_WORDS.has(tokens[i - 1]) ? "asc" : "desc", at: i };
    });
  // Pareto: "how many customers make up 80% of revenue" (a percent of a measure, not of customers)
  let paretoPhrase: { percent: number; property: string; at: number } | undefined;
  if (!sharePhrase)
    tokens.forEach((t, i) => {
      if (paretoPhrase) return;
      const pm = t.match(PERCENT_RE);
      const percent = pm ? Number(pm[1]) : (tokens[i + 1] === "percent" || tokens[i + 1] === "pct") && isNum(t) ? num(t) : null;
      if (percent === null) return;
      let j = i + (pm ? 1 : 2);
      if (tokens[j] !== "of") return;
      j++;
      if (tokens[j] === "the" || tokens[j] === "our" || tokens[j] === "all") j++;
      const l = links.find((x) => x.start === j);
      if (!l) return;
      let property: string | undefined;
      if (l.ref.kind === "property" && o.properties.find((p) => p.id === (l.ref as { id: string }).id)?.datatype === "number") property = l.ref.id;
      if (l.ref.kind === "metric") {
        const m = o.metrics.find((x) => x.id === (l.ref as { id: string }).id);
        if (m?.calc.kind === "sum") property = m.calc.property;
      }
      if (property) {
        paretoPhrase = { percent, property, at: i };
        consumedPareto = l.start;
      }
    });
  const wantsShareOfTotal =
    tokens.includes("proportion") || tokens.includes("percentage") || (tokens.includes("share") && tokens.includes("total")) || ((tokens.includes("vs") || tokens.includes("versus") || tokens.includes("compared")) && tokens.includes("total"));
  const wantsCompare = tokens.some((t) => COMPARE_WORDS.has(t)) || tokens.includes("compare");
  const changeWord = tokens.find((t) => CHANGE_WORDS.has(t));

  const unknown = tokens.filter((t, i) => !covered[i] && !STRUCTURAL.has(t));
  if (unknown.length) {
    const reason = `I can't ground ${unknown.map((u) => `"${u}"`).join(", ")} in the ontology, so I won't guess. Add ${unknown.length > 1 ? "these terms" : "this term"} as a synonym in the Ontology Studio if ${unknown.length > 1 ? "they mean" : "it means"} something we track.`;
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links, unknown, trace, reason };
  }
  trace.push({ step: "Check coverage", detail: "Every domain word is grounded in the ontology" });

  const has = (w: string) => tokens.includes(w);
  const linkAt = (i: number) => links.find((l) => l.start <= i && i < l.end);
  const plan: Plan = { intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis" };
  if (tokens.some((t) => ACTIVATION_WORDS.has(t))) plan.purpose = "activation";

  // comparators: "more than 5 orders", "lifetime value over €2000"
  const consumed = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    for (const [words, op] of COMPARATORS) {
      if (words.some((w, k) => tokens[i + k] !== w)) continue;
      let j = i + words.length;
      if (tokens[j] === "€") j++;
      if (!isNum(tokens[j] ?? "")) continue;
      const value = num(tokens[j]);
      // the measure compared: a numeric property, or the property a total metric sums ("more than 5 orders")
      const measureOf = (l: Link | undefined): string | undefined => {
        if (l?.ref.kind === "property") return l.ref.id;
        if (l?.ref.kind === "metric") {
          const m = o.metrics.find((x) => x.id === (l.ref as { id: string }).id);
          return m?.calc.kind === "sum" ? m.calc.property : undefined;
        }
        return undefined;
      };
      const after = linkAt(j + 1);
      const before = linkAt(i - 1);
      const target = measureOf(after) ? after : measureOf(before) ? before : undefined;
      if (target) {
        plan.filters.push({ property: measureOf(target)!, op, value });
        consumed.add(target.start);
      }
    }
  }

  // group by: "by region", "in each segment", "which city"
  let groupBy: string | undefined;
  /** A second grouping: "by region and country". */
  let groupBy2: string | undefined;
  let lastGroupEnd = -1;
  for (const l of entity ? [] : links) {
    const ref = l.ref;
    if (ref.kind !== "property") continue;
    const prev = tokens[l.start - 1];
    const prop = o.properties.find((p) => p.id === ref.id);
    if (!prop?.groupable) continue;
    if (prev && (GROUP_WORDS.has(prev) || QUESTION_GROUP_WORDS.has(prev) || (prev === "and" && groupBy && lastGroupEnd === l.start - 1))) {
      if (!groupBy) groupBy = prop.id;
      else if (prev === "and" && !groupBy2 && prop.id !== groupBy) groupBy2 = prop.id;
      else groupBy = prop.id;
      lastGroupEnd = l.end;
      consumed.add(l.start);
    } else if (l.text === "monthly" && !groupBy) {
      // "monthly revenue this year" is a series by month
      groupBy = prop.id;
      consumed.add(l.start);
    }
  }

  // "top 10% ... by lifetime value": the property after "by" is the operator's measure
  let shareMeasure: string | undefined;
  if (sharePhrase || countPhrase) {
    const at = (sharePhrase ?? countPhrase)!.at;
    const byLink = links.find((l) => l.start > at && tokens[l.start - 1] === "by" && l.ref.kind === "property" && o.properties.find((p) => p.id === (l.ref as { id: string }).id)?.datatype === "number");
    if (byLink) {
      shareMeasure = (byLink.ref as { id: string }).id;
      consumed.add(byLink.start);
    }
  }

  if (consumedPareto !== undefined) consumed.add(consumedPareto);
  for (const l of links) {
    if (consumed.has(l.start)) continue;
    const r = l.ref;
    if (r.kind === "segment") {
      if (!plan.segments.includes(r.id)) plan.segments.push(r.id);
    }
    else if (r.kind === "metric") plan.metric = plan.metric ?? r.id;
    else if (r.kind === "value") {
      const prop = o.properties.find((p) => p.id === r.property)!;
      plan.filters.push({ property: r.property, op: prop.datatype === "list" ? "contains" : "=", value: r.value });
    } else if (r.kind === "ranking") {
      const rk = o.rankings.find((x) => x.id === r.id)!;
      plan.rank = { property: rk.property, order: rk.order, limit: rk.defaultLimit, ranking: rk.id };
    } else if (r.kind === "property") {
      const prop = o.properties.find((p) => p.id === r.id)!;
      // a property mentioned only as context for a value filter ("bought tents") is not a requested field
      const hasValueLink = links.some((x) => x.ref.kind === "value" && x.ref.property === prop.id);
      if (!hasValueLink && prop.id !== "customer_id") plan.fields.push(prop.id);
    }
  }

  const n = countPhrase ? undefined : tokens.find((t, i) => isNum(t) && (RANK_WORDS.has(tokens[i - 1]) || tokens[i - 1] === "which"));
  // a rank word that opens a percentage ("top 10%") belongs to that operator
  const opAt = sharePhrase?.at ?? countPhrase?.at;
  const rankWord = tokens.find((t, i) => RANK_WORDS.has(t) && !(opAt !== undefined && i === opAt - 1));
  if (plan.rank && n) plan.rank.limit = num(n);
  const propOf = (id: string) => o.properties.find((p) => p.id === id)!;
  const wantsAvg = tokens.some((t) => AVG_WORDS.has(t));
  const wantsTotal = tokens.some((t) => TOTAL_WORDS.has(t));
  const abstainWith = (reason: string, terms: string[] = []): PlannerResult => {
    trace.push({ step: "Plan", detail: reason });
    return { plan: null, links, unknown: terms, trace, reason };
  };

  /**
   * Aggregations always name their metric. A numeric property asked about ("which country
   * spends the most", "average churn risk") becomes the ontology metric that sums or
   * averages it; if the ontology defines no such metric, the agent abstains.
   */
  const resolveMetric = (): string | { reason: string; terms?: string[] } => {
    if (plan.metric) return plan.metric;
    // "how many orders" names a measure: it is the total of that measure, never a customer count.
    // ("how many customers ... by lifetime value" does not get here: the operator consumed the property.)
    const countQuestion = has("how") && has("many");
    const numeric = plan.fields.map(propOf).find((p) => p.datatype === "number");
    if (numeric) {
      const kind = wantsAvg ? "avg" : "sum";
      const m = o.metrics.find((x) => x.calc.kind === kind && x.calc.property === numeric.id);
      if (!m)
        return {
          reason: `The ontology has no metric for the ${kind === "avg" ? "average" : "total"} of "${numeric.label}", so I won't compute one${countQuestion ? " or count customers instead" : ""}. Define it as a metric in the Ontology Studio if the business agrees on it.`,
          terms: [numeric.label.toLowerCase()],
        };
      plan.fields = plan.fields.filter((f) => f !== numeric.id);
      return m.id;
    }
    const count = o.metrics.find((x) => x.calc.kind === "count");
    return count ? count.id : { reason: "No metric is defined for counting customers in this ontology version." };
  };
  const setMetric = (): PlannerResult | null => {
    const m = resolveMetric();
    if (typeof m !== "string") return abstainWith(m.reason, m.terms);
    plan.metric = m;
    // properties mentioned only as context ("customers by city") are not extra output
    plan.fields = [];
    return null;
  };

  if (paretoPhrase && !entity) {
    plan.intent = "pareto";
    plan.pareto = { property: paretoPhrase.property, percent: paretoPhrase.percent };
    plan.fields = [];
    plan.metric = undefined;
    return finish();
  }
  if (entity) {
    plan.intent = "lookup";
    plan.entity = entity;
    if (plan.metric) {
      // "lifetime value of K-00001" may have linked a metric synonym; use the matching property instead
      const m = o.metrics.find((x) => x.id === plan.metric)!;
      if (m.calc.kind === "sum" || m.calc.kind === "avg") plan.fields.push(m.calc.property);
      plan.metric = undefined;
    }
  } else if (groupBy && plan.rank) {
    // "best customers in each region": rank within every group
    if (groupBy2) return abstainWith(`Ranking customers within groups works on one grouping, not on ${propOf(groupBy).label.toLowerCase()} and ${propOf(groupBy2).label.toLowerCase()} together.`, [propOf(groupBy2).label.toLowerCase()]);
    plan.groupBy = groupBy;
    plan.intent = "top_per_group";
    if (!n) plan.rank.limit = 3;
    if (plan.metric) return abstainWith(`"${o.metrics.find((x) => x.id === plan.metric)?.label}" is a metric, but this question ranks individual customers within groups. Ask for one or the other.`);
  } else if (groupBy) {
    plan.groupBy = groupBy2 ? [groupBy, groupBy2] : groupBy;
    plan.intent = rankWord && QUESTION_GROUP_WORDS.has(tokens[0]) ? "top_group" : "group";
    // a winner over pairs ("which region and country has the most revenue") is not supported: say so
    if (plan.intent === "top_group" && groupBy2)
      return abstainWith(`Picking the top ${propOf(groupBy).label.toLowerCase()} and ${propOf(groupBy2).label.toLowerCase()} together is not supported; ask for the breakdown by both, or for the top ${propOf(groupBy).label.toLowerCase()}.`, [propOf(groupBy2).label.toLowerCase()]);
    const measured = !!plan.metric || plan.fields.some((f) => propOf(f).datatype === "number");
    // "most customers" is a count, but "best" is a judgement: it needs a measure the ontology defines
    if (!measured && rankWord && QUALITY_WORDS.has(rankWord))
      return abstainWith(`"${rankWord}" needs a measure, and this question names none. The ontology defines "best customers" as highest lifetime value: try "best customers in each ${o.properties.find((p) => p.id === groupBy)!.label.toLowerCase()}".`, [rankWord]);
    const stop = setMetric();
    if (stop) return stop;
  } else if (plan.rank || (rankWord && !has("how") && !wantsAvg && !wantsTotal)) {
    if (!plan.rank) {
      const numericField = plan.fields.map(propOf).find((p) => p.datatype === "number");
      if (!numericField) return abstainWith(`"${rankWord}" needs a measure to rank by, and none is defined for this question in the ontology.`, [rankWord!]);
      plan.fields = plan.fields.filter((f) => f !== numericField.id);
      plan.rank = { property: numericField.id, order: ASC_WORDS.has(rankWord!) ? "asc" : "desc", limit: n ? num(n) : 10 };
    }
    plan.intent = "rank";
  } else if (!plan.metric && (wantsAvg || wantsTotal) && plan.fields.some((f) => propOf(f).datatype === "number")) {
    plan.intent = "aggregate";
    const stop = setMetric();
    if (stop) return stop;
  } else if (!plan.metric && (plan.fields.some((f) => propOf(f).pii !== "none") || (tokens.some((t) => LIST_WORDS.has(t)) && !has("how")))) {
    plan.intent = "list";
  } else {
    plan.intent = "aggregate";
    const stop = setMetric();
    if (stop) return stop;
  }

  // operators: they only attach to an intent whose contract allows them (checked again by the executor)
  const op = sharePhrase ?? countPhrase;
  if (op) {
    const opWord = sharePhrase ? `${sharePhrase.percent}%` : `${countPhrase!.count}`;
    if (!["aggregate", "group", "top_group", "list"].includes(plan.intent))
      return abstainWith(`A top share of customers can't be combined with this kind of question (${plan.intent}).`, [opWord]);
    // the measure: a named ranking, else the property the metric is computed from
    const rankingLink = links.find((l) => l.ref.kind === "ranking");
    const m = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
    const measure = shareMeasure ?? (rankingLink ? o.rankings.find((r) => r.id === (rankingLink.ref as { id: string }).id)!.property : m && (m.calc.kind === "avg" || m.calc.kind === "sum") ? m.calc.property : plan.fields.find((f) => propOf(f).datatype === "number"));
    if (!measure) return abstainWith(`"${tokens[op.at - 1] ?? "top"} ${opWord}" needs a measure to rank customers by, and this question names none.`, [opWord]);
    plan.share = sharePhrase
      ? { property: measure, order: sharePhrase.order, percent: sharePhrase.percent, perGroup: !!plan.groupBy }
      : { property: measure, order: countPhrase!.order, count: countPhrase!.count, perGroup: !!plan.groupBy };
    if (plan.rank && plan.intent !== "top_per_group") plan.rank = undefined;
  }
  // named comparison: "compare champions and lapsed customers on average lifetime value"
  let named = false;
  if (wantsCompare && plan.intent === "aggregate" && !plan.share && plan.purpose === "analysis") {
    const segConds = plan.segments.map((s) => o.segments.find((x) => x.id === s)!.conditions);
    const fromSegments = segConds.every((c) => c.length === 1 && c[0].op === "=") ? segConds.map((c) => ({ property: c[0].property, value: String(c[0].value) })) : null;
    const fromValues = plan.filters.filter((f) => f.op === "=").map((f) => ({ property: f.property, value: String(f.value) }));
    const candidates = [...(fromSegments ?? []), ...fromValues];
    const props = new Set(candidates.map((c) => c.property));
    const pick = props.size === 1 && candidates.length >= 2 ? [...props][0] : undefined;
    const gp = pick ? propOf(pick) : undefined;
    if (gp?.groupable && fromSegments && fromSegments.length + fromValues.length === candidates.length) {
      plan.intent = "group";
      plan.groupBy = gp.id;
      plan.only = [...new Set(candidates.map((c) => c.value))];
      plan.segments = [];
      plan.filters = plan.filters.filter((f) => !(f.property === gp.id && f.op === "="));
      named = true;
    }
  }
  if (wantsShareOfTotal && plan.intent === "aggregate") {
    const m = o.metrics.find((x) => x.id === plan.metric);
    if (m && m.calc.kind !== "sum" && m.calc.kind !== "count") return abstainWith(`"${m.label}" is an average or a ratio, so a share of its total has no meaning.`, ["share"]);
    plan.compare = "share_of_total";
  } else if (wantsCompare && !named) {
    if (plan.intent !== "group" && plan.intent !== "top_group") return abstainWith("A comparison needs groups to compare, such as \"in each region\".", ["difference"]);
    plan.intent = "group";
    plan.compare = "spread";
  }

  return finish();

  /** Final checks shared by every plan: a singular question ranks one customer, and every grounded term is used. */
  function finish(): PlannerResult {
    const grain = applyGrain();
    if (grain) return grain;
    // "how did revenue change last month": the same measure in that period and the one before
    if (changeWord) {
      if (!plan.period) return abstainWith(`"${changeWord}" compares a period with the one before it, and this question names no agreed period (for example "last month" or "this year").`, [changeWord]);
      if (plan.intent !== "aggregate" || plan.compare) return abstainWith(`"${changeWord}" compares one number across two periods, which can't be combined with a ${plan.compare ? "second comparison" : plan.intent}.`, [changeWord]);
      plan.compare = "period_change";
    }
    // "who is our most valuable customer": a singular head and no number means one row
    const heads = links.filter((l) => (l.ref.kind === "class" && l.ref.id === "customer") || l.ref.kind === "ranking");
    const singular = heads.length > 0 && heads.every((l) => isSingular(tokens[l.end - 1]));
    if (plan.rank && !n && singular) plan.rank.limit = 1;
    const missing = unrepresentedLinks(links, plan, o);
    if (missing.length) {
      const terms = [...new Set(missing.map((l) => l.text))];
      const list = terms.map((t) => `"${t}"`).join(", ");
      const reason = `The question asks for ${list}, but the plan I can build (${explainPlanShort(plan, o)}) has no place for ${terms.length > 1 ? "them" : "it"}. The question asks for more than this plan can hold, so I won't answer a smaller question.`;
      trace.push({ step: "Check question coverage", detail: `Not represented in the plan: ${terms.join(", ")}` });
      return abstainWith(reason, terms);
    }
    trace.push({ step: "Check question coverage", detail: "Every grounded term is represented in the plan" });
    trace.push({ step: "Plan", detail: describePlan(plan, o) });
    return { plan, links, unknown: [], trace };
  }

  /**
   * Order grain (ADR 0013). A period, a channel, a store, an order status or a product category
   * of the order itself turns a measure into the same measure over orders ("revenue last month"
   * is order revenue in that window; "revenue from tents" is the revenue of tent orders, not of
   * customers who once bought a tent). A measure with no order definition abstains instead.
   */
  function applyGrain(): PlannerResult | null {
    const propOfLink = (l: Link) => o.properties.find((p) => p.id === (l.ref.kind === "property" ? l.ref.id : l.ref.kind === "value" ? l.ref.property : ""));
    const orderLinks = links.filter((l) => {
      const p = propOfLink(l);
      return !!p && propertyGrain(p) === "order";
    });
    // "customers who bought tents" keeps the customer reading of a category
    const customerContext = links.some((l) => (l.ref.kind === "class" && l.ref.id === "customer") || (l.ref.kind === "property" && l.ref.id === "categories_bought"));
    const m = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
    const categoryFilters = plan.filters.filter((f) => f.property === "categories_bought");
    const wantsOrder = !!period || orderLinks.length > 0 || (categoryFilters.length > 0 && !customerContext && !!m?.orderGrain);
    if (!wantsOrder) return null;
    const cue = period ? `"${period.label}"` : orderLinks.length ? `"${orderLinks[0].text}"` : `"${links.find((l) => l.ref.kind === "value" && l.ref.property === "categories_bought")?.text}"`;
    if (!m || metricGrain(m, o) !== "order") {
      if (!m?.orderGrain) {
        const what = plan.segments.length ? `"${o.segments.find((s) => s.id === plan.segments[0])!.label}" is a lifecycle segment, a current attribute of each customer, not a monthly series` : m ? `"${m.label}" is measured on customers today, not on orders` : `a ${plan.intent} of customers is not measured on orders`;
        return abstainWith(`${what}, so I won't apply ${cue} to it. Ask for orders or revenue ${period ? "in that period" : "for it"} instead.`, [cue.replace(/"/g, "")]);
      }
      plan.metric = m.orderGrain.metric;
      if (m.orderGrain.status) plan.filters.push({ property: "order_status", op: "=", value: m.orderGrain.status });
      trace.push({ step: "Order grain", detail: `${cue} is about orders, so "${m.label}" becomes "${o.metrics.find((x) => x.id === plan.metric)?.label}"` });
    }
    if (!ORDER_INTENTS.includes(plan.intent)) return abstainWith(`${cue} needs an answer over orders, which can be one number, a breakdown or the top group, not a ${plan.intent} of customers.`, [cue.replace(/"/g, "")]);
    if (!customerContext)
      plan.filters = plan.filters.map((f) => (f.property === "categories_bought" ? { property: "order_category", op: "=", value: f.value } : f));
    if (period) plan.period = { from: period.from, to: period.to, label: period.label };
    return null;
  }
}

/** Plural forms of the customer head words that do not end in "s". */
const IRREGULAR_PLURALS = new Set(["people"]);
const isSingular = (t: string | undefined) => !!t && !IRREGULAR_PLURALS.has(t) && stem(t) === t;
const explainPlanShort = (p: Plan, o: Ontology) => describePlan(p, o).replace(/ · /g, ", ");

export function describePlan(p: Plan, o: Ontology): string {
  const name = (kind: "metric" | "segment" | "property", id?: string) =>
    !id ? "" : kind === "metric" ? (o.metrics.find((m) => m.id === id)?.label ?? id) : kind === "segment" ? (o.segments.find((s) => s.id === id)?.label ?? id) : (o.properties.find((x) => x.id === id)?.label ?? id);
  const parts = [`intent=${p.intent}`];
  if (p.metric) parts.push(`metric=${name("metric", p.metric)}`);
  if (p.segments.length) parts.push(`segments=${p.segments.map((s) => name("segment", s)).join("+")}`);
  if (p.filters.length) parts.push(`filters=${p.filters.map((f) => `${name("property", f.property)} ${f.op} ${f.value}`).join(", ")}`);
  if (groupKeys(p).length) parts.push(`groupBy=${groupKeys(p).map((g) => name("property", g)).join(" + ")}`);
  if (p.only?.length) parts.push(`only=${p.only.join(", ")}`);
  if (p.compare) parts.push(`compare=${p.compare}`);
  if (p.period) parts.push(`period=${p.period.label}`);
  if (p.rank) parts.push(`rank=${name("property", p.rank.property)} ${p.rank.order} limit ${p.rank.limit}`);
  if (p.entity) parts.push(`entity=${p.entity}`);
  if (p.fields.length) parts.push(`fields=${p.fields.map((f) => name("property", f)).join(", ")}`);
  if (p.purpose === "activation") parts.push("purpose=activation");
  return parts.join(" · ");
}

export async function answerDeterministic(question: string, o: Ontology, source: AgentSource, role: Role, strategy?: StrategyModel): Promise<AgentAnswer> {
  const t0 = Date.now();
  const res = planQuestion(question, o, strategy);
  const citations: ElementRef[] = res.links
    .filter((l) => l.ref.kind !== "value")
    .map((l) => ({ kind: l.ref.kind as ElementRef["kind"], id: (l.ref as { id: string }).id, label: l.ref.label }));
  if (!res.plan) {
    return {
      status: "abstained",
      text: res.reason ?? "I couldn't understand that question.",
      policies: [],
      citations,
      trace: res.trace,
      unknownTerms: res.unknown,
      confidence: 0.1,
      engine: "deterministic",
      role,
      latencyMs: Date.now() - t0,
    };
  }
  const { personal: _personal, ...ans } = await execute(res.plan, { ontology: o, ...sourceCtx(source), role, engine: "deterministic", trace: res.trace, citations, ...(strategy ? { strategy } : {}) });
  void _personal;
  return { ...ans, latencyMs: Date.now() - t0 };
}
