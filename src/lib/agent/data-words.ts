/**
 * Words that are not business terms: how to query (last, latest, both), and what the dated views
 * hold (a click, a device, an open ticket). A question that uses them needs a query, not a new
 * ontology entry, so neither engine may call them "not defined" (ADR 0044).
 */
import type { Ontology } from "../ontology/types";
import { viewsOf } from "../ontology/views";

/** Sorting, limiting, combining and counting. Nobody could define these in the Ontology Studio. */
const QUERY_WORDS = new Set(
  (
    "last latest recent recently newest oldest earliest most least new old past previous current ever never not no without but except only also both either neither all " +
    "time times weekday weekdays weekend daily weekly monthly yearly trend trends history over since until ago " +
    "metric metrics statistics stats figure figures detail details performance performed perform performing result results summary overview table chart graph per each every different unique distinct same rate rates " +
    "use uses used using sell sells sold bring brings brought take takes took long back still buy buys buying add adds added something anything happen happened basket cart visit visits visited " +
    "january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday yesterday month year quarter " +
    "two three four five six seven eight nine ten eleven twelve dozen twenty thirty fifty hundred couple few several " +
    "engage engaged mailing mailings well go went going respond responded reaction reactions react reacted far so see know want need look like"
  ).split(" "),
);

const stem = (t: string) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);
/** Other forms of an event the views record: "clicked", "clicks" and "clicking" are all a click. */
const root = (t: string) => stem(t).replace(/(?:ing|ed)$/, "").replace(/(.)\1$/, "$1").replace(/e$/, "");

/** The words of the views this ontology can query: names, columns and listed values. */
export function dataWords(o: Ontology): Set<string> {
  const views = viewsOf(o);
  if (views.length < 2) return new Set();
  const out = new Set<string>();
  for (const v of views) {
    for (const text of [v.id, v.label, ...v.columns.flatMap((c) => [c.id, ...(c.values ?? [])])]) {
      const phrase = text.includes(" "); // the ticket type "Sizing advice" does not mean the views know a size
      for (const w of text.toLowerCase().split(/[^a-z0-9]+/)) if (w.length > 2) out.add(phrase ? stem(w) : root(w));
    }
  }
  // what the ontology calls its classes: "engagement" is Email engagement, whose rows are the sends, opens and clicks
  for (const c of o.classes) if (views.some((v) => v.classId === c.id)) for (const w of c.label.toLowerCase().split(/[^a-z0-9]+/)) if (w.length > 2) out.add(stem(w));
  return out;
}

export const isQueryWord = (t: string) => QUERY_WORDS.has(t) || QUERY_WORDS.has(stem(t)) || /^\d+(?:st|nd|rd|th)?$/.test(t);
/** Whether a word asks for a query or names something the views hold. */
export const isDataWord = (t: string, words: Set<string>) => words.size > 0 && (isQueryWord(t) || words.has(root(t)) || words.has(stem(t)));
