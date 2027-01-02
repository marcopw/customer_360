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
import { dataWords, isDataWord } from "./data-words";
import { type Link, type LinkRef, unrepresentedLinks } from "./coverage";
import { baseWords, impossibleTogether, ORDER_INTENTS, metricGrain, propertyGrain } from "./validate";

const PRIORITY: Record<LinkRef["kind"], number> = { metric: 0, segment: 1, ranking: 2, value: 3, property: 4, relation: 5, class: 6 };

/** Grammar words: question scaffolding that carries no domain meaning. */
const STRUCTURAL = new Set(
  (
    "how many much what whats which who whom whose is are was were be been being the a an of in on at to for from with by per each across our we us you " +
    "do does did have has had there their them they me my i show list give tell about all top best highest most lowest least largest biggest smallest " +
    "number count total average avg mean more than over above under below less fewer greater and or that this these those any some it its " +
    "live lives living based located can could should get gets please into build create make find get audience target send export activate " +
    "overall currently now today right sum leads lead largest compare breakdown split rank ranked one ones between bottom determine determines account accounts drive drives represent represents generate generates contribute contributes responsible come comes came up share hold holds proportion percentage compared"
  ).split(" "),
);

/** Whether a word is only question scaffolding. */
export const isStructural = (t: string) => STRUCTURAL.has(t);

const RANK_WORDS = new Set(["top", "best", "highest", "most", "largest", "biggest", "lowest", "least", "smallest", "bottom"]);
const ASC_WORDS = new Set(["lowest", "least", "smallest", "bottom"]);
const ACTIVATION_WORDS = new Set(["audience", "target", "send", "export", "activate", "build"]);
/** Whether the question asks for people to contact. "How many emails did we send" looks back, so it does not. */
export const asksForAudience = (tokens: string[]) => tokens.some((t, i) => ACTIVATION_WORDS.has(t) && !(t === "send" && tokens.slice(Math.max(0, i - 2), i).includes("did")));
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
  // "least valuable customers" also answers to "which customers are least valuable": the phrase without its class word
  const people = new Set((o.classes.find((c) => c.id === "customer") ? [o.classes.find((c) => c.id === "customer")!] : []).flatMap((c) => [c.label, ...c.synonyms]).map((w) => keyOf(tokenize(w))));
  for (const r of o.rankings)
    for (const x of [r.label, ...r.synonyms]) {
      const ref: LinkRef = { kind: "ranking", id: r.id, label: r.label };
      add(x, ref);
      const words = tokenize(x);
      if (words.length > 2 && people.has(stem(words[words.length - 1]))) add(words.slice(0, -1).join(" "), ref);
    }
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

/** Words that order events in time. They describe a computation, so no ontology entry could add them. */
const SEQUENCE_WORDS = new Set("after before within since until later earlier following again then first second third next previous consecutive day days week weeks hour hours once twice".split(" "));
export const NEEDS_SQL = "A fixed plan has no place for that, so I won't answer an easier question. This is a limit of the plan, not of your ontology: pick Mistral or Claude to have it answered with checked SQL.";
/** "above the average", "below the median": the phrase, or undefined. */
export const relativeToAverage = (tokens: string[]): string | undefined => /\b(?:above|below|over|under|(?:more|less|higher|lower|greater) than) (?:the |our |an? )?(?:overall )?(?:average|avg|mean|median)\b/.exec(tokens.join(" "))?.[0];

/** What a percentage question divides by: the links that name the base group. */
interface BaseGroup {
  /** Token range of the base phrase. */
  from: number;
  to: number;
}
const PERCENT_WORDS = new Set(["percentage", "percent", "proportion", "share", "fraction", "pct", "%"]);
const RELATIVE_WORDS = new Set(["who", "that", "which", "whom", "with", "in", "from", "living", "having", "without"]);
const MAIN_VERBS = new Set(["are", "is", "was", "were", "have", "has", "had", "did", "do", "can", "could", "also"]);

/**
 * "What percentage of loyal customers are emailable": the group after "of" is what the percentage is
 * of, and the rest is the condition (ADR 0041). Undefined when the question names no such group, or
 * the group is every customer. "unclear" when the group can't be told from the condition.
 */
export function percentageBase(tokens: string[], links: Link[]): BaseGroup | "unclear" | undefined {
  const at = tokens.findIndex((t, i) => PERCENT_WORDS.has(t) && tokens[i + 1] === "of");
  if (at < 0) return undefined;
  let from = at + 2;
  while (["the", "our", "all", "my"].includes(tokens[from])) from++;
  const conditionKinds = ["segment", "value"];
  const isPeople = (l: Link) => l.ref.kind === "class" && l.ref.id === "customer";
  const head = links.find((l) => l.start === from);
  if (!head || !(conditionKinds.includes(head.ref.kind) || isPeople(head))) return undefined;
  // "active German customers": conditions side by side belong to the group only when the class word closes them
  let end = head.end;
  for (let last = head, stop = head.end; !isPeople(last); stop = last.end) {
    const next = links.find((l) => l.start === stop);
    if (!next || !(isPeople(next) || conditionKinds.includes(next.ref.kind))) break;
    last = next;
    if (isPeople(next)) end = next.end;
  }
  const holds = (a: number, b: number) => links.some((l) => l.start >= a && l.end <= b && !isPeople(l) && l.ref.kind !== "class" && l.ref.kind !== "relation");
  if (RELATIVE_WORDS.has(tokens[end] ?? "")) {
    // "customers with a returned order are lapsed": the group runs on to the last main verb
    let verb = -1;
    for (let i = end + 2; i < tokens.length; i++) if (MAIN_VERBS.has(tokens[i]) && !links.some((l) => l.start < i && i < l.end)) verb = i;
    if (verb > 0 && holds(end, verb) && holds(verb, tokens.length)) end = verb;
    // no second verb: "customers who bought tents" is the condition itself, but with a second condition nobody can tell
    else if (holds(from, end) || links.filter((l) => l.start >= end && conditionKinds.includes(l.ref.kind)).length > 1) return "unclear";
  }
  return holds(from, end) ? { from, to: end } : undefined;
}

export interface PlannerResult {
  plan: Plan | null;
  links: Link[];
  unknown: string[];
  /** Words the ontology knows (or need not know) that the fixed plan has no place for. */
  unplanned?: string[];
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

const GOAL = /\b(goals?|on (track|course))\b|\b(make|reach|hit|meet|miss|beat|achieve|get to)\b.*\btarget\b/;
const GOAL_HOW = /\bhow (can|could|should|do|would) (we|i) (still )?(make|reach|hit|meet|beat|achieve|get)\b/;
const GOAL_WORDS = new Set("will would make made reach reached hit meet miss missed beat achieve get to goal goals target on track course still going not far close near doing standing stand away against progress what's strategy strategic company kestrel forecast expected expect".split(" "));
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "Will we make the June goal?": the goal of the strategy model against its forecast (ADR 0058). */
function planGoal(question: string, model: StrategyModel): PlannerResult | null {
  const q = question.toLowerCase();
  if (!GOAL.test(q) || WHY.test(q)) return null;
  const trace: TraceStep[] = [{ step: "Strategy operator", detail: "goal" }];
  const no = (reason: string, unknown: string[] = []): PlannerResult => ({ plan: null, links: [], unknown, trace, reason });
  if (GOAL_HOW.test(q)) return no("The levers that can move the goal are weighed per country. Ask \"What should we do to grow net revenue in Belgium?\", or open Plan under Strategy.");
  if (countryWords().some(([w]) => hasWord(q, w))) return no("The goal has a forecast for all countries together only: one country has too few orders for a range that says anything. The scorecard shows the target per country.");
  const end = new Date(`${model.goal.date}T00:00:00Z`);
  const ends = end.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const tokens = tokenize(question);
  // "the June goal" names the goal by the month it ends in. Any other date is a different question.
  const other = tokens.filter((t) => (MONTHS.includes(t) && t !== MONTHS[end.getUTCMonth()]) || (/^20\d\d$/.test(t) && t !== model.goal.date.slice(0, 4)));
  if (other.length) return no(`The goal runs to ${ends}, so I can't judge it for ${other.join(" ")}.`);
  const label = new Set(tokenize(`${model.goal.label} ${model.nodes.find((n) => n.id === model.goal.nodeId)?.label ?? ""}`));
  const unknown = tokens.filter((t) => !GOAL_WORDS.has(t) && !STRUCTURAL.has(t) && !label.has(t) && !MONTHS.includes(t) && !/^20\d\d$/.test(t) && t !== String(end.getUTCDate()));
  if (unknown.length) {
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return no(`There is one goal in the strategy model (${model.goal.label.toLowerCase()} to ${ends}). I can't apply ${unknown.map((u) => `"${u}"`).join(", ")} to it, so I won't guess.`, unknown);
  }
  trace.push({ step: "Check coverage", detail: "Every word is represented in the plan" }, { step: "Plan", detail: "the goal against its forecast" });
  return { plan: { intent: "goal", segments: [], filters: [], fields: [], purpose: "analysis" }, links: [], unknown: [], trace };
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
  const goal = planGoal(question, model);
  if (goal) return goal;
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
      if ((next?.ref.kind === "class" && next.ref.id === "customer") || next?.ref.kind === "ranking") countPhrase = { count: Number(t), order: ASC_WORDS.has(tokens[i - 1]) ? "asc" : "desc", at: i };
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
  const free = (w: string) => tokens.some((t, i) => t === w && !covered[i]);
  const wantsShareOfTotal =
    free("proportion") || free("percentage") || tokens.some((t, i) => !covered[i] && (t === "percent" || t === "fraction" || t === "share") && tokens[i + 1] === "of" && !isNum(tokens[i - 1] ?? "")) || (tokens.includes("share") && tokens.includes("total")) || ((tokens.includes("vs") || tokens.includes("versus") || tokens.includes("compared")) && tokens.includes("total"));
  const wantsCompare = tokens.some((t) => COMPARE_WORDS.has(t)) || tokens.includes("compare");
  const changeWord = tokens.find((t) => CHANGE_WORDS.has(t));

  // "customers with lifetime value above the average": a test of each customer against a figure over all of them
  const against = relativeToAverage(tokens);
  if (against) {
    const reason = `"${against}" compares every customer with a figure over all customers. ${NEEDS_SQL}`;
    trace.push({ step: "Check plan", detail: reason });
    return { plan: null, links, unknown: [], unplanned: [against], trace, reason };
  }
  const unknown = tokens.filter((t, i) => !covered[i] && !STRUCTURAL.has(t));
  // words that put events in order ("within two weeks after") are not business terms anyone could define
  const held = dataWords(o);
  const sequence = [...new Set(unknown.filter((t) => SEQUENCE_WORDS.has(t)))];
  if (sequence.length) {
    const others = unknown.filter((t) => !SEQUENCE_WORDS.has(t) && !isDataWord(t, held));
    const reason = `This question puts events in order or counts the time between them (${sequence.map((u) => `"${u}"`).join(", ")}). ${NEEDS_SQL}${others.length ? ` I also don't know ${others.map((u) => `"${u}"`).join(", ")} as a business term.` : ""}`;
    trace.push({ step: "Check coverage", detail: reason });
    return { plan: null, links, unknown: others, unplanned: sequence, trace, reason };
  }
  // "last 5 campaigns", "click rate per campaign": the data has it, only the fixed plan does not
  const needsQuery = [...new Set(unknown.filter((t) => isDataWord(t, held)))];
  if (needsQuery.length) {
    const others = unknown.filter((t) => !needsQuery.includes(t));
    const reason = `I can't fit ${needsQuery.map((u) => `"${u}"`).join(", ")} into a fixed plan. ${NEEDS_SQL}${others.length ? ` I also don't know ${others.map((u) => `"${u}"`).join(", ")} as a business term.` : ""}`;
    trace.push({ step: "Check coverage", detail: reason });
    return { plan: null, links, unknown: others, unplanned: needsQuery, trace, reason };
  }
  if (unknown.length) {
    const reason = `I can't ground ${unknown.map((u) => `"${u}"`).join(", ")} in the ontology, so I won't guess. Add ${unknown.length > 1 ? "these terms" : "this term"} as a synonym in the Ontology Studio if ${unknown.length > 1 ? "they mean" : "it means"} something we track.`;
    trace.push({ step: "Check coverage", detail: `Unrecognised: ${unknown.join(", ")}` });
    return { plan: null, links, unknown, trace, reason };
  }
  trace.push({ step: "Check coverage", detail: "Every domain word is grounded in the ontology" });

  const has = (w: string) => tokens.includes(w);
  const linkAt = (i: number) => links.find((l) => l.start <= i && i < l.end);
  const plan: Plan = { intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis" };
  if (asksForAudience(tokens)) plan.purpose = "activation";

  // comparators: "more than 5 orders", "lifetime value over €2000"
  const consumed = new Set<number>();
  /** Where in the question each filter comes from, parallel to plan.filters. */
  const filterAt: number[] = [];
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
      // "over 500 euros" compares money: never a count such as the number of orders
      const euros = tokens[j - 1] === "€" || tokens[j + 1] === "€";
      const fits = (l: Link | undefined) => {
        const property = measureOf(l);
        return !!property && (!euros || o.metrics.some((m) => m.unit === "eur" && "property" in m.calc && m.calc.property === property));
      };
      const after = linkAt(tokens[j + 1] === "€" ? j + 2 : j + 1);
      const before = linkAt(i - 1);
      const target = fits(after) ? after : fits(before) ? before : undefined;
      if (target) {
        plan.filters.push({ property: measureOf(target)!, op, value });
        filterAt.push(target.start);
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
      filterAt.push(l.start);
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

  // "average lifetime value of the top 10 least valuable customers": the ranking picks who counts, it is not the answer
  if (plan.metric && (sharePhrase || countPhrase)) plan.rank = undefined;
  const n = countPhrase ? undefined : tokens.find((t, i) => isNum(t) && (RANK_WORDS.has(tokens[i - 1]) || tokens[i - 1] === "which"));
  // a rank word that opens a percentage ("top 10%") belongs to that operator
  const opAt = sharePhrase?.at ?? countPhrase?.at;
  const rankWord = tokens.find((t, i) => RANK_WORDS.has(t) && !(opAt !== undefined && i === opAt - 1));
  if (plan.rank && n) plan.rank.limit = num(n);
  const propOf = (id: string) => o.properties.find((p) => p.id === id)!;
  const wantsAvg = tokens.some((t) => AVG_WORDS.has(t));
  const wantsTotal = tokens.some((t) => TOTAL_WORDS.has(t));
  const abstainWith = (reason: string, terms: string[] = [], undefinedTerm = false): PlannerResult => {
    trace.push({ step: "Plan", detail: reason });
    // these words are grounded: what is missing is a place for them in the plan, not a definition
    return { plan: null, links, unknown: undefinedTerm ? terms : [], unplanned: undefinedTerm ? [] : terms, trace, reason };
  };

  /**
   * Aggregations always name their metric. A numeric property asked about ("which country
   * spends the most", "average churn risk") becomes the ontology metric that sums or
   * averages it; if the ontology defines no such metric, the agent abstains.
   */
  const resolveMetric = (): string | { reason: string; terms?: string[] } => {
    if (plan.metric) {
      // "average revenue": the total is not the average. Use the ontology's own average, or say there is none.
      const m = o.metrics.find((x) => x.id === plan.metric)!;
      if (m.calc.kind !== "sum" || !tokens.some((t, i) => AVG_WORDS.has(t) && !covered[i])) return plan.metric;
      const property = m.calc.property;
      const avg = o.metrics.find((x) => x.calc.kind === "avg" && x.calc.property === property);
      if (!avg) return { reason: `"${m.label}" is a total, and the ontology has no metric for its average, so I won't show the total instead. Define the average as a metric in the Ontology Studio if the business agrees on it.`, terms: ["average"] };
      return avg.id;
    }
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
    if (typeof m !== "string") return abstainWith(m.reason, m.terms, true);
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
    if (plan.intent === "top_group" && ASC_WORDS.has(rankWord!)) plan.lowest = true;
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
    if (has("how") && has("many") && plan.rank.ranking) {
      const label = o.rankings.find((r) => r.id === plan.rank!.ranking)!.label;
      return abstainWith(`"${label}" is a ranking: it puts customers in order but has no cut-off, so there is no number of them. Ask for the first 10 of the ranking, or define a segment with a limit.`, [label.toLowerCase()]);
    }
    plan.intent = "rank";
  } else if (!plan.metric && (wantsAvg || wantsTotal) && plan.fields.some((f) => propOf(f).datatype === "number")) {
    plan.intent = "aggregate";
    const stop = setMetric();
    if (stop) return stop;
  } else if (!plan.metric && (plan.fields.some((f) => propOf(f).pii !== "none") || (tokens.some((t) => LIST_WORDS.has(t)) && !has("how") && !wantsShareOfTotal))) {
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
    // a named ranking also decides who may be in the share
    const rankingOf: { ranking?: string } = rankingLink && !shareMeasure ? { ranking: (rankingLink.ref as { id: string }).id } : {};
    const rankingOrder = o.rankings.find((r) => r.id === rankingOf.ranking)?.order;
    plan.share = sharePhrase
      ? { ...rankingOf, property: measure, order: rankingOrder ?? sharePhrase.order, percent: sharePhrase.percent, perGroup: !!plan.groupBy }
      : { ...rankingOf, property: measure, order: rankingOrder ?? countPhrase!.order, count: countPhrase!.count, perGroup: !!plan.groupBy };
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
    // "percentage of customers with a returned order": a percentage of people cannot be computed from a count of orders
    const of = tokens.findIndex((t, i) => PERCENT_WORDS.has(t) && tokens[i + 1] === "of");
    const headLink = of < 0 ? undefined : links.find((l) => l.start >= of + 2 && l.start <= of + 3);
    if (headLink && m && m.calc.kind !== "count" && (headLink.ref.kind === "segment" || (headLink.ref.kind === "class" && headLink.ref.id === "customer")))
      return abstainWith(`The percentage is of customers, but "${m.label}" does not count customers, so a fixed plan would divide the wrong things.`, [m.label.toLowerCase()]);
    if (headLink?.ref.kind === "metric" && m && headLink.ref.id !== m.id && links.some((l) => l !== headLink && l.ref.kind === "metric"))
      return abstainWith(`The question divides two measures, which needs a metric of its own.`, [m.label.toLowerCase()]);
    const group = percentageBase(tokens, links);
    if (group === "unclear") return abstainWith(`I can't tell which group the percentage is of. Say it as "what percentage of [group] are [condition]".`, ["percentage"]);
    if (group) {
      const inBase = (at: number) => at >= group.from && at < group.to;
      const segAt = (id: string) => links.find((l) => l.ref.kind === "segment" && l.ref.id === id)!.start;
      const base = { segments: plan.segments.filter((s) => inBase(segAt(s))), filters: plan.filters.filter((_, i) => inBase(filterAt[i])) };
      if (base.segments.length || base.filters.length) {
        plan.segments = plan.segments.filter((s) => !base.segments.includes(s));
        plan.filters = plan.filters.filter((f) => !base.filters.includes(f));
        if (!plan.segments.length && !plan.filters.length) return abstainWith(`The question names the group (${baseWords(base, o)}) but I can't see what share of it to count.`, ["percentage"]);
        plan.base = base;
        trace.push({ step: "Base group", detail: `The percentage is of ${baseWords(base, o)}, not of all customers` });
      }
    }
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
    const unused = unusedWords();
    if (unused) return abstainWith(`${unused.reason} ${NEEDS_SQL}`, unused.terms);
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
   * Words the links don't cover but that change the question: a number, a percentage, "fewer". A plan
   * without them answers something else, and looks just as sure of itself (ADR 0047).
   */
  function unusedWords(): { reason: string; terms: string[] } | null {
    const clash = impossibleTogether(plan, o);
    if (clash) return { reason: clash.message, terms: clash.terms.map((t) => t.toLowerCase()) };
    const used = [...plan.filters, ...(plan.base?.filters ?? [])].map((f) => f.value).concat(plan.rank?.limit ?? [], plan.share?.percent ?? [], plan.share?.count ?? [], plan.pareto?.percent ?? []).map(Number);
    const number = tokens.find((t, i) => (isNum(t) || PERCENT_RE.test(t)) && !linkAt(i) && !(found && i >= found.start && i < found.end) && !used.includes(num(t.replace("%", ""))));
    if (number) return { reason: `I can't fit "${number}" into the plan for this question.`, terms: [number] };
    const metric = o.metrics.find((m) => m.id === plan.metric);
    if (wantsShareOfTotal && !plan.compare && !plan.share && !plan.pareto && metric?.unit !== "pct") return { reason: "The question asks for a percentage, and the plan would show plain amounts.", terms: ["percentage"] };
    // "percentage of orders returned in Belgium" is of Belgian orders, but the plan would divide by all orders
    const ofOrders = links.some((l) => l.ref.kind !== "value" && ["order", "orders"].includes(tokens[l.start]) && PERCENT_WORDS.has(tokens[l.start - 2]) && tokens[l.start - 1] === "of");
    if (plan.compare === "share_of_total" && !plan.base && ofOrders && plan.filters.length + plan.segments.length > 1) return { reason: "I can't tell which orders the percentage is of.", terms: ["percentage"] };
    const more = tokens.find((t, i) => ["fewer", "less", "more"].includes(t) && tokens[i + 1] !== "than" && !linkAt(i));
    if (more) return { reason: `"${more}" compares with something this question does not name.`, terms: [more] };
    return null;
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
  if (p.base) parts.push(`of=${baseWords(p.base, o)}`);
  if (p.period) parts.push(`period=${p.period.label}`);
  if (p.rank) parts.push(`rank=${name("property", p.rank.property)} ${p.rank.order} limit ${p.rank.limit}`);
  if (p.lowest) parts.push("lowest");
  if (p.entity) parts.push(`entity=${p.entity}`);
  if (p.fields.length) parts.push(`fields=${p.fields.map((f) => name("property", f)).join(", ")}`);
  if (p.purpose === "activation") parts.push("purpose=activation");
  return parts.join(" · ");
}

export async function answerDeterministic(question: string, o: Ontology, source: AgentSource, role: Role, strategy?: StrategyModel, proposer?: Role): Promise<AgentAnswer> {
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
      ...(res.unplanned?.length ? { unplannedTerms: res.unplanned } : {}),
      confidence: 0.1,
      engine: "deterministic",
      role,
      latencyMs: Date.now() - t0,
    };
  }
  const { personal: _personal, ...ans } = await execute(res.plan, { ontology: o, ...sourceCtx(source), role, engine: "deterministic", trace: res.trace, citations, ...(strategy ? { strategy } : {}), ...(proposer ? { proposer } : {}) });
  void _personal;
  return { ...ans, latencyMs: Date.now() - t0 };
}
