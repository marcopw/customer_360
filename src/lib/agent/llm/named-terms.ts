/**
 * Checks that a language model used the ontology's own definitions (ADR 0041).
 *
 * The coverage check (ADR 0012) runs on the parser's plans only. A model's plan could name real
 * ids and still ignore a word the question used: sort on revenue when the ontology defines "least
 * valuable customers", or filter lifetime value on 1,000 when "high value" is 1,500. The question
 * is linked with the same lexicon as the parser, and every segment, metric and ranking it names
 * must be used as the ontology defines it.
 */
import type { Condition, Ontology, OntMetric } from "../../ontology/types";
import { periodByLabel } from "../calendar";
import type { Link } from "../coverage";
import { buildLexicon, linkTokens, percentageBase, relativeToAverage, tokenize } from "../planner";
import { groupKeys, type Plan } from "../types";
import { rankingWords } from "../validate";

/** The defined terms a question names, longest phrase first at each position. */
export function questionLinks(question: string, o: Ontology): { tokens: string[]; links: Link[] } {
  const tokens = tokenize(question);
  return { tokens, links: linkTokens(tokens, buildLexicon(o)).links };
}

export const NEGATION = /\b(?:not|no|never|without|except|excluding|exclude|other than|non|nor|neither|isn'?t|aren'?t|haven'?t|hasn'?t|didn'?t|don'?t)\b/i;

const conditionText = (cs: Condition[], o: Ontology) => cs.map((c) => `${o.properties.find((p) => p.id === c.property)?.label.toLowerCase() ?? c.property} ${c.op} ${c.value}`).join(" and ");
const measured = (m: OntMetric | undefined): string[] => (!m || m.calc.kind === "count" ? [] : m.calc.kind === "ratio" ? [m.calc.numerator, m.calc.denominator] : [m.calc.property]);

/** Fills in what a model only has to name: the dates of a period (ADR 0046), and a ranking's definition. */
export function completePlan(raw: unknown, o: Ontology): Plan {
  const plan = completeRanking(raw, o);
  const w = plan.period && plan.period.from === undefined && plan.period.to === undefined ? periodByLabel(String(plan.period.label)) : null;
  return w ? { ...plan, period: { from: w.from, to: w.to, label: w.label } } : plan;
}

/** A ranking named by id: what it ranks by, the order and the default length come from the ontology. */
function completeRanking(raw: unknown, o: Ontology): Plan {
  const plan = raw as Plan;
  const r = plan.rank?.ranking ? o.rankings.find((x) => x.id === plan.rank!.ranking) : undefined;
  if (!r) return plan;
  return { ...plan, rank: { ranking: r.id, property: plan.rank!.property ?? r.property, order: plan.rank!.order ?? r.order, limit: plan.rank!.limit ?? (plan.intent === "top_per_group" ? 3 : r.defaultLimit) } };
}

/** A plan that sorts exactly as the ranking the question names is that ranking, so its group applies too. */
export function adoptRanking(question: string, plan: Plan, o: Ontology): Plan {
  if (!plan.rank || plan.rank.ranking) return plan;
  const named = questionLinks(question, o).links.find((l) => l.ref.kind === "ranking");
  const r = named && o.rankings.find((x) => x.id === (named.ref as { id: string }).id);
  return r && r.property === plan.rank.property && r.order === plan.rank.order ? { ...plan, rank: { ...plan.rank, ranking: r.id } } : plan;
}

/** Why a model's plan does not use a term as the ontology defines it, or null. Written for the model, so it can fix the plan. */
export function namedTermMismatch(question: string, plan: Plan, o: Ontology): string | null {
  const { tokens, links } = questionLinks(question, o);
  const against = relativeToAverage(tokens);
  if (against) return `the question compares every customer with a figure over all customers ("${against}"), which no plan can express. Do not answer with the average itself.`;

  const filters = [...(plan.filters ?? []), ...(plan.base?.filters ?? [])];
  const segments = [...(plan.segments ?? []), ...(plan.base?.segments ?? [])];
  const negated = NEGATION.test(question);
  for (const l of links) {
    const r = l.ref;
    if (r.kind === "ranking") {
      const rk = o.rankings.find((x) => x.id === r.id)!;
      if (plan.rank?.ranking !== rk.id && plan.share?.ranking !== rk.id) return `the question asks for "${l.text}", which the ontology defines as the ranking "${rk.label}" (${rankingWords(rk, o)}). Use rank {"ranking": "${rk.id}"}, or share with "ranking": "${rk.id}", instead of your own sort.`;
    }
    if (r.kind === "segment") {
      const s = o.segments.find((x) => x.id === r.id)!;
      if (s.campaign || segments.includes(s.id)) continue; // campaign audiences have their own check (ADR 0034)
      const sameTest = s.conditions.length > 0 && s.conditions.every((c) => filters.some((f) => f.property === c.property && String(f.value).toLowerCase() === String(c.value).toLowerCase() && (f.op === c.op || (negated && c.op === "=" && f.op === "!="))));
      const asGroup = s.conditions.length === 1 && s.conditions[0].op === "=" && groupKeys(plan).includes(s.conditions[0].property) && (!plan.only?.length || plan.only.some((v) => v.toLowerCase() === String(s.conditions[0].value).toLowerCase()));
      if (!sameTest && !asGroup) return `the question names "${l.text}", which the ontology defines as the segment "${s.label}" (${conditionText(s.conditions, o)}). Use the segment id ${s.id}, not a definition of your own.`;
    }
    if (r.kind === "metric") {
      const m = o.metrics.find((x) => x.id === r.id)!;
      const used = o.metrics.find((x) => x.id === plan.metric);
      // a count beside a measure is a supporting number, or how many people reach the measure
      if (used?.calc.kind === "count" && /\b(?:how many|number of|percent(?:age)?|share|proportion)\b/i.test(question)) continue;
      if (m.calc.kind === "count" || !used || used.id === m.id || used.id === m.orderGrain?.metric) continue;
      // "average orders" links the total and runs the ontology's own average of the same property
      if (m.calc.kind === "sum" && used.calc.kind === "avg" && measured(used)[0] === m.calc.property) continue;
      // a measure can also be a condition or an operator ("customers with more than 5 orders")
      const props = new Set([...filters.map((f) => f.property), plan.rank?.property, plan.share?.property, plan.pareto?.property, ...segments.flatMap((id) => o.segments.find((s) => s.id === id)?.conditions.map((c) => c.property) ?? [])]);
      if (measured(m).some((p) => props.has(p))) continue;
      // two measures in one question: the plan may answer one and another plan the other
      if (links.some((x) => x.ref.kind === "metric" && (x.ref.id === used.id || o.metrics.find((y) => y.id === (x.ref as { id: string }).id)?.orderGrain?.metric === used.id))) continue;
      return `the question asks for "${l.text}", which the ontology defines as the metric "${m.label}" (${m.id}), but the plan computes "${used.label}".`;
    }
  }

  const group = percentageBase(tokens, links);
  if (group && group !== "unclear" && plan.intent === "aggregate") {
    const inside = links.filter((l) => l.start >= group.from && l.end <= group.to);
    const missing = inside.find((l) => (l.ref.kind === "segment" ? !plan.base?.segments.includes(l.ref.id) : l.ref.kind === "value" ? !plan.base?.filters.some((f) => String(f.value).toLowerCase() === (l.ref as { value: string }).value.toLowerCase()) : false));
    if (missing) return `the question asks for a percentage of ${inside.map((l) => l.text).join(" ")}, not of all customers. Use compare share_of_total with that group in base, and only the condition in segments and filters.`;
  }
  return null;
}
