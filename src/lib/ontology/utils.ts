import type { ElementKind, Ontology, OntSegment } from "./types";
import { classView, isRows, rowsProblem, rowView, valueKey } from "./rows";
import { relationPath } from "./path";
import { ALL_BINDINGS, PLANNED } from "./types";

export { relationPath };

export interface ValidationIssue {
  level: "error" | "warning";
  element: string;
  message: string;
}

export function validateOntology(o: Ontology): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const classIds = new Set(o.classes.map((c) => c.id));
  const propIds = new Set(o.properties.map((p) => p.id));
  const ids = new Map<string, number>();
  for (const el of [...o.classes, ...o.properties, ...o.relations, ...o.metrics, ...o.segments, ...o.rankings, ...o.policies]) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) issues.push({ level: "error", element: id, message: `Duplicate id "${id}"` });
  if (!classIds.has("customer")) issues.push({ level: "error", element: "customer", message: "The Customer class is required: every question is answered over customers." });
  for (const p of o.properties) {
    if (!classIds.has(p.classId)) issues.push({ level: "error", element: p.id, message: `Property "${p.label}" belongs to unknown class "${p.classId}"` });
    if (p.binding === PLANNED) issues.push({ level: "warning", element: p.id, message: `"${p.label}" is planned: not bound to a column yet, so the agent will abstain on questions that need it` });
    else if (!ALL_BINDINGS.includes(p.binding)) issues.push({ level: "error", element: p.id, message: `Unknown data binding "${p.binding}"` });
    if (p.binding === PLANNED) continue;
    if (isRows(p)) {
      const wrong = rowsProblem(p);
      const view = classView(o.classes.find((c) => c.id === p.classId));
      if (wrong) issues.push({ level: "error", element: p.id, message: wrong });
      else if (view?.id !== p.rows!.view) issues.push({ level: "error", element: p.id, message: `"${p.label}" reads ${p.rows!.view}, but its class ${view ? `reads ${view.id}` : "has no view"}` });
    }
    if (classIds.has(p.classId) && p.classId !== "customer" && !relationPath(o, "customer", p.classId))
      issues.push({ level: "warning", element: p.id, message: `"${p.label}" is unreachable: no relation path from Customer to ${p.classId}` });
  }
  const keys = new Map<string, string>();
  for (const p of o.properties.filter(isRows)) {
    const other = keys.get(valueKey(p));
    if (other) issues.push({ level: "error", element: p.id, message: `The ids "${p.id}" and "${other}" differ only in underscores. Rename one` });
    keys.set(valueKey(p), p.id);
  }
  for (const c of o.classes) if (c.view !== undefined && !rowView(c.view)) issues.push({ level: "error", element: c.id, message: `Class "${c.label}" reads "${c.view}", which is not one of the views a class can use` });
  for (const c of o.classes)
    if (c.id !== "customer" && classIds.has("customer") && !relationPath(o, "customer", c.id))
      issues.push({ level: "warning", element: c.id, message: `Class "${c.label}" is not connected to Customer. Add a relation, or the agent cannot use it.` });
  for (const r of o.relations) for (const end of [r.from, r.to]) if (!classIds.has(end)) issues.push({ level: "error", element: r.id, message: `Relation "${r.label}" points at unknown class "${end}"` });
  for (const m of o.metrics) {
    if (m.orderGrain && !o.metrics.some((x) => x.id === m.orderGrain!.metric)) issues.push({ level: "error", element: m.id, message: `Metric "${m.label}" points at missing order metric "${m.orderGrain.metric}"` });
    const refs = m.calc.kind === "count" ? [] : m.calc.kind === "ratio" ? [m.calc.numerator, m.calc.denominator] : [m.calc.property];
    for (const ref of refs) if (!propIds.has(ref)) issues.push({ level: "error", element: m.id, message: `Metric "${m.label}" uses missing property "${ref}"` });
  }
  for (const s of o.segments) for (const c of s.conditions) if (!propIds.has(c.property)) issues.push({ level: "error", element: s.id, message: `Segment "${s.label}" uses missing property "${c.property}"` });
  for (const r of o.rankings) for (const id of [r.property, ...(r.conditions ?? []).map((c) => c.property)]) if (!propIds.has(id)) issues.push({ level: "error", element: r.id, message: `Ranking "${r.label}" uses missing property "${id}"` });
  // the same phrase mapped to two different concepts is ambiguous for the linker
  const phrases = new Map<string, string[]>();
  const add = (phrase: string, id: string) => {
    const k = phrase.toLowerCase();
    phrases.set(k, [...(phrases.get(k) ?? []), id]);
  };
  for (const el of [...o.metrics, ...o.segments, ...o.rankings]) [el.label, ...el.synonyms].forEach((s) => add(s, el.id));
  for (const [phrase, owners] of phrases) {
    const distinct = [...new Set(owners)];
    if (distinct.length > 1) issues.push({ level: "warning", element: distinct.join(", "), message: `"${phrase}" is a synonym of ${distinct.length} concepts; the first one wins` });
  }
  if (!o.policies.some((p) => p.kind === "mask_pii") && o.properties.some((p) => p.pii !== "none"))
    issues.push({ level: "warning", element: "policies", message: "PII properties exist but no masking policy is defined" });
  return issues;
}

/** The lifecycle and other plain segments a campaign audience sits inside ("Welcome offer" is inside "Prospects"). */
export function baseSegments(s: OntSegment, o: Ontology): OntSegment[] {
  if (!s.campaign) return [];
  const has = new Set(s.conditions.map((c) => JSON.stringify([c.property, c.op, c.value])));
  return o.segments.filter((x) => !x.campaign && x.conditions.length > 0 && x.conditions.every((c) => has.has(JSON.stringify([c.property, c.op, c.value]))));
}

/** Two segments that can never share a customer: each fixes the same single-valued property to a different value. */
export function disjoint(a: OntSegment, b: OntSegment): boolean {
  return a.conditions.some((x) => x.op === "=" && b.conditions.some((y) => y.op === "=" && y.property === x.property && y.value !== x.value));
}

export interface DiffEntry {
  kind: ElementKind;
  id: string;
  label: string;
  change: "added" | "removed" | "changed";
  detail?: string;
}

export function diffOntologies(a: Ontology, b: Ontology): DiffEntry[] {
  const out: DiffEntry[] = [];
  const groups: [ElementKind, { id: string; label: string }[], { id: string; label: string }[]][] = [
    ["class", a.classes, b.classes],
    ["property", a.properties, b.properties],
    ["relation", a.relations, b.relations],
    ["metric", a.metrics, b.metrics],
    ["segment", a.segments, b.segments],
    ["ranking", a.rankings, b.rankings],
    ["policy", a.policies, b.policies],
  ];
  for (const [kind, xs, ys] of groups) {
    const mx = new Map(xs.map((x) => [x.id, x]));
    const my = new Map(ys.map((y) => [y.id, y]));
    for (const [id, y] of my) {
      const x = mx.get(id);
      if (!x) out.push({ kind, id, label: y.label, change: "added" });
      else if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ kind, id, label: y.label, change: "changed", detail: describeChange(x as Record<string, unknown>, y as Record<string, unknown>) });
    }
    for (const [id, x] of mx) if (!my.has(id)) out.push({ kind, id, label: x.label, change: "removed" });
  }
  return out;
}

function describeChange(x: Record<string, unknown>, y: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const k of Object.keys({ ...x, ...y })) {
    if (JSON.stringify(x[k]) === JSON.stringify(y[k])) continue;
    if (k === "synonyms" && Array.isArray(x[k]) && Array.isArray(y[k])) {
      const added = (y[k] as string[]).filter((s) => !(x[k] as string[]).includes(s));
      const removed = (x[k] as string[]).filter((s) => !(y[k] as string[]).includes(s));
      if (added.length) parts.push(`synonyms +${added.map((s) => `"${s}"`).join(", ")}`);
      if (removed.length) parts.push(`synonyms −${removed.map((s) => `"${s}"`).join(", ")}`);
    } else parts.push(k);
  }
  return parts.join("; ");
}

export function elementCount(o: Ontology) {
  return {
    classes: o.classes.length,
    properties: o.properties.length,
    relations: o.relations.length,
    metrics: o.metrics.length,
    segments: o.segments.length,
    rankings: o.rankings.length,
    policies: o.policies.length,
    synonyms: [...o.classes, ...o.properties, ...o.relations, ...o.metrics, ...o.segments, ...o.rankings].reduce((s, e) => s + e.synonyms.length, 0),
  };
}
