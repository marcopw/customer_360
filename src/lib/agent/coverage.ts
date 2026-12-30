/**
 * Question-to-plan coverage (ADR 0012).
 *
 * Plan validation checks the plan against the ontology and the executor checks that it
 * applied every slot of the plan. Neither notices when the plan itself left out a word
 * the question grounded: "revenue by region and country" planned as revenue by region
 * passes both. This pass closes that gap. After planning, every linked term must be
 * represented by a plan slot, or the agent abstains and names the term it could not use.
 */
import type { Ontology } from "../ontology/types";
import { groupKeys, type Plan } from "./types";

export type LinkRef =
  | { kind: "class" | "property" | "relation" | "metric" | "segment" | "ranking"; id: string; label: string }
  | { kind: "value"; property: string; value: string; label: string };

export interface Link {
  start: number;
  /** Exclusive. */
  end: number;
  text: string;
  ref: LinkRef;
}

/** Properties the plan reads, in any slot (including the properties behind its metric and segments). */
export function planProperties(plan: Plan, o: Ontology): Set<string> {
  const props = new Set<string>(plan.fields ?? []);
  for (const g of groupKeys(plan)) props.add(g);
  for (const f of [...(plan.filters ?? []), ...(plan.base?.filters ?? [])]) props.add(f.property);
  if (plan.rank) props.add(plan.rank.property);
  if (plan.share) props.add(plan.share.property);
  if (plan.pareto) props.add(plan.pareto.property);
  const m = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
  if (m && (m.calc.kind === "sum" || m.calc.kind === "avg" || m.calc.kind === "median")) props.add(m.calc.property);
  if (m && m.calc.kind === "ratio") [m.calc.numerator, m.calc.denominator].forEach((x) => props.add(x));
  for (const sid of [...(plan.segments ?? []), ...(plan.base?.segments ?? [])]) for (const c of o.segments.find((s) => s.id === sid)?.conditions ?? []) props.add(c.property);
  return props;
}

/** Classes the plan touches: Customer always, plus the class of every property it reads. */
export function planClasses(plan: Plan, o: Ontology): Set<string> {
  const classes = new Set<string>(["customer"]);
  const m = plan.metric ? o.metrics.find((x) => x.id === plan.metric) : undefined;
  if (m?.calc.kind === "count" && m.calc.grain === "order") classes.add("order");
  for (const id of planProperties(plan, o)) {
    const p = o.properties.find((x) => x.id === id);
    if (p) classes.add(p.classId);
  }
  return classes;
}

/** Whether one linked term is represented in the plan. */
/** The class a linked term belongs to (relations and rankings have none of their own here). */
function classOfLink(l: Link, o: Ontology): string | undefined {
  const r = l.ref;
  if (r.kind === "class") return r.id;
  if (r.kind === "property") return o.properties.find((p) => p.id === r.id)?.classId;
  if (r.kind === "value") return o.properties.find((p) => p.id === r.property)?.classId;
  if (r.kind === "metric") {
    const m = o.metrics.find((x) => x.id === r.id);
    const pid = m && (m.calc.kind === "sum" || m.calc.kind === "avg" || m.calc.kind === "median" ? m.calc.property : m.calc.kind === "ratio" ? m.calc.numerator : undefined);
    return pid ? o.properties.find((p) => p.id === pid)?.classId : "customer";
  }
  return undefined;
}

export function represented(l: Link, plan: Plan, o: Ontology, props = planProperties(plan, o), classes = planClasses(plan, o), links?: Link[]): boolean {
  const r = l.ref;
  switch (r.kind) {
    case "metric": {
      if (plan.metric === r.id) return true;
      // "average orders" links the total and runs the ontology's average of the same property
      {
        const [asked, used] = [r.id, plan.metric].map((id) => o.metrics.find((x) => x.id === id)?.calc);
        if (asked?.kind === "sum" && used?.kind === "avg" && asked.property === used.property) return true;
      }
      // the same measure on the order grain ("revenue last month" runs as order revenue)
      if (o.metrics.find((x) => x.id === r.id)?.orderGrain?.metric === plan.metric) return true;
      // a metric named in a lookup ("lifetime value of K-00001") or a Pareto question is read through its property
      const m = o.metrics.find((x) => x.id === r.id);
      if (!m || (m.calc.kind !== "sum" && m.calc.kind !== "avg")) return false;
      const via = m.calc.property;
      // ...and a total named in a comparison ("more than 5 orders") is a filter on the property it sums
      return ((plan.intent === "lookup" || plan.intent === "pareto") && props.has(via)) || (m.calc.kind === "sum" && (plan.filters ?? []).some((f) => f.property === via && f.op !== "=" && f.op !== "contains"));
    }
    case "segment": {
      if ((plan.segments ?? []).includes(r.id) || plan.base?.segments.includes(r.id)) return true;
      // a segment named in a comparison ("compare champions and lapsed") is one of the named groups
      const conds = o.segments.find((s) => s.id === r.id)?.conditions ?? [];
      return conds.length === 1 && conds[0].op === "=" && groupKeys(plan)[0] === conds[0].property && (plan.only ?? []).some((v) => v.toLowerCase() === String(conds[0].value).toLowerCase());
    }
    case "ranking": {
      if (plan.rank?.ranking === r.id) return true;
      return plan.share?.ranking === r.id;
    }
    case "value":
      if (groupKeys(plan)[0] === r.property && (plan.only ?? []).some((v) => v.toLowerCase() === r.value.toLowerCase())) return true;
      // a value can be applied on another property with the same values (a category of the customer or of the order)
      return [...(plan.filters ?? []), ...(plan.base?.filters ?? [])].some(
        (f) => String(f.value).toLowerCase() === r.value.toLowerCase() && (f.property === r.property || !!o.properties.find((p) => p.id === f.property)?.values?.some((v) => v.toLowerCase() === r.value.toLowerCase())),
      );
    case "property":
      // the customer id is how a lookup names its entity
      return props.has(r.id) || (r.id === "customer_id" && !!plan.entity);
    case "relation": {
      // a relation word is used when the plan reaches the class it leads to ("placed" needs an order measure);
      // when the question names nothing else on that class ("live in Eindhoven") it only connects words
      const rel = o.relations.find((x) => x.id === r.id);
      return !!rel && (classes.has(rel.to) || !(links ?? []).some((x) => x !== l && classOfLink(x, o) === rel.to));
    }
    case "class":
      return classes.has(r.id);
  }
}

/** Linked terms the plan does not represent. Non-empty means abstain. */
export function unrepresentedLinks(links: Link[], plan: Plan, o: Ontology): Link[] {
  const props = planProperties(plan, o);
  const classes = planClasses(plan, o);
  return links.filter((l) => !represented(l, plan, o, props, classes, links));
}
