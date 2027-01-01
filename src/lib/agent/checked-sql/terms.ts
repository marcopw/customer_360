/**
 * Check 1 of checked SQL: every term the question names is used as the ontology defines it.
 *
 * The question is read with the parser's own lexicon, as for model plans (ADR 0041). A segment or
 * ranking must be there as its placeholder, where it narrows the result; a measure must be its
 * metric placeholder rather than an average or sum of the model's own. Things the views record
 * themselves (an order, an open, a ticket) may be read from the dated view instead.
 */
import type { Ontology, OntMetric, OntSegment } from "../../ontology/types";
import { viewsOf } from "../../ontology/views";
import { NEGATION, questionLinks } from "../llm/named-terms";
import { tokenize } from "../planner";
import { rankingWords } from "../validate";
import type { Analysis } from "./analyze";
import { columnId, type Placeholder } from "./placeholders";

/** Words that judge without saying by which measure. Unless the ontology defines them, the user picks the reading. */
const JUDGEMENTS = new Set(["popular", "engaged", "good", "bad", "healthy", "important", "interesting", "strong", "weak", "successful"]);

const idOf = (id: string, o: Ontology) => {
  const p = o.properties.find((x) => x.id === id);
  return p ? columnId(p) : "";
};
const measured = (m: OntMetric): string[] => (m.calc.kind === "count" ? [] : m.calc.kind === "ratio" ? [m.calc.numerator, m.calc.denominator] : [m.calc.property]);

/** The question's judgement word that the ontology does not define, if any. */
export function undefinedJudgement(question: string, o: Ontology): string | undefined {
  const { links } = questionLinks(question, o);
  const tokens = tokenize(question);
  // engaged with emails or campaigns has a measure: the sends, opens and clicks
  const email = links.some((l) => l.ref.kind === "class" && l.ref.id === "email_engagement");
  return tokens.find((t, i) => JUDGEMENTS.has(t) && !(t === "engaged" && email) && !links.some((l) => i >= l.start && i < l.end));
}

/** "Opened an email" is also a row in email_events: whether the query reads that fact from its dated view. */
function readsTheFact(s: OntSegment, a: Analysis, o: Ontology): boolean {
  const literals = new Set(a.literals.map((x) => x.toLowerCase()));
  return s.conditions.length > 0 && s.conditions.every((c) => {
    if (!((c.op === ">" && Number(c.value) === 0) || (c.op === ">=" && Number(c.value) === 1))) return false;
    const p = o.properties.find((x) => x.id === c.property);
    if (p?.binding === "orders") return a.read.has("order_facts.is_placed");
    for (const m of o.metrics.filter((x) => x.viewGrain && measured(x).includes(c.property))) {
      const g = m.viewGrain!;
      const row = m.calc.kind === "ratio" && m.calc.denominator === c.property ? g.per : g.count;
      if (a.views.has(g.view) && (!row || (a.read.has(`${g.view}.${row.column}`) && literals.has(String(row.value).toLowerCase())))) return true;
    }
    return false;
  });
}

/** Why the SQL does not use a term as the ontology defines it, or null. Written for the model, so it can fix the query. */
export function termProblem(question: string, a: Analysis, placeholders: Placeholder[], o: Ontology): string | null {
  const { links } = questionLinks(question, o);
  const literals = new Set(a.literals.map((x) => x.toLowerCase()));
  const negated = NEGATION.test(question);
  const columns = new Set(viewsOf(o).flatMap((v) => v.columns.map((c) => `${v.id}.${c.id}`)));
  const metrics = new Set(placeholders.filter((p) => p.kind === "metric").map((p) => p.id));
  for (const l of links) {
    const r = l.ref;
    if (r.kind === "ranking") {
      const rk = o.rankings.find((x) => x.id === r.id)!;
      if (!a.rankings.includes(rk.id)) return `The question asks for "${l.text}", which the ontology defines as a ranking (${rankingWords(rk, o)}). Use {{ranking:${rk.id}}} instead of your own order.`;
    }
    if (r.kind === "segment") {
      const s = o.segments.find((x) => x.id === r.id)!;
      const used = a.segments.filter((u) => u.id === s.id);
      if (used.some((u) => !u.optional && (!u.negated || negated))) continue;
      if (used.length) return `{{segment:${s.id}}} is there, but inside NOT, OR or an outer join, so "${l.text}" does not narrow the answer. Put it in WHERE with AND.`;
      if (s.campaign && (a.read.has("email_events.campaign_id") || a.read.has("email_events.campaign_name"))) continue;
      const only = s.conditions.length === 1 ? s.conditions[0] : undefined;
      const binding = only && o.properties.find((p) => p.id === only.property);
      if (only?.op === "=" && binding && a.read.has(columnId(binding)) && (typeof only.value !== "string" || literals.has(only.value.toLowerCase()) || a.columns.some((c) => c.origin.id === columnId(binding)))) continue;
      if (readsTheFact(s, a, o)) continue;
      return `The question names "${l.text}", which the ontology defines as the segment "${s.label}" (${s.definition.replace(/\.$/, "")}). Use {{segment:${s.id}}}, not a definition of your own.`;
    }
    if (r.kind === "metric") {
      const m = o.metrics.find((x) => x.id === r.id)!;
      if (m.unit === "count" || m.calc.kind === "count") continue; // a count is what the rows are; the views define those
      if (metrics.has(m.id) || (m.orderGrain && metrics.has(m.orderGrain.metric))) continue;
      const cols = measured(m).map((id) => idOf(id, o));
      // a measure can also be a condition ("customers with revenue above 500"), but not a sum or average of the model's own
      if (m.calc.kind !== "ratio" && cols.every((c) => columns.has(c) && a.read.has(c) && !a.ownSums.has(c))) continue;
      return `The question asks for "${l.text}", which the ontology defines as the metric "${m.label}". Use {{metric:${m.id}}}${m.orderGrain ? " (on order_facts it counts orders, on customers it uses the totals)" : ""} instead of a calculation of your own.`;
    }
    if (r.kind === "value") {
      const v = r.value.toLowerCase();
      // "app" in "app opens" is there as the event type app_open
      const written = [...literals].some((x) => x === v || x.split(/[^a-z0-9]+/).includes(v));
      if (!written && !a.read.has(`order_facts.is_${v}`)) return `The question says "${l.text}", but the SQL has no condition on it. Add it.`;
    }
  }
  return null;
}
