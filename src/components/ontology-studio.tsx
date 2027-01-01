"use client";

import { Download, FlaskConical, Pencil, Plus, Search, Trash2, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { compareRuns } from "@/lib/evals/compare";
import type { EvalCase, EvalRun } from "@/lib/evals/runner";
import { PLANNED, type Condition, type ElementKind, type OntClass, type OntPolicy, type OntRows, type Ontology, type Role } from "@/lib/ontology/types";
import { diffOntologies, elementCount, validateOntology, type ValidationIssue } from "@/lib/ontology/utils";
import { classView, ROW_VIEWS, rowsWords } from "@/lib/ontology/rows";
import { maturityFor } from "@/lib/ontology/maturity";
import { ConditionBuilder, Creator, ModelMap, ViewSelect, type CreatableKey, type NewElement } from "./ontology-builder";
import { useApp } from "./providers";
import { Badge, Card, Pill } from "./ui";

type ListKey = "classes" | "properties" | "relations" | "metrics" | "segments" | "rankings" | "policies";
const TABS: { key: ListKey; kind: ElementKind; label: string }[] = [
  { key: "segments", kind: "segment", label: "Segments" },
  { key: "metrics", kind: "metric", label: "Metrics" },
  { key: "properties", kind: "property", label: "Properties" },
  { key: "classes", kind: "class", label: "Classes" },
  { key: "relations", kind: "relation", label: "Relations" },
  { key: "rankings", kind: "ranking", label: "Rankings" },
  { key: "policies", kind: "policy", label: "Policies" },
];
const CREATABLE: ListKey[] = ["segments", "metrics", "properties", "classes", "relations", "rankings"];
const ROLES: Role[] = ["analyst", "marketer", "steward"];
const DRAFT_KEY = "c360.draft";

type AnyEl = { id: string; label: string; synonyms?: string[]; description?: string; definition?: string } & Record<string, unknown>;

export function OntologyStudio() {
  const { ontology, versions, customIds, saveCustom, deleteCustom, setActiveId, post } = useApp();
  const [draft, setDraft] = useState<Ontology | null>(null);
  const [tab, setTab] = useState<ListKey | "map">("map");
  const [creating, setCreating] = useState<{ tab: CreatableKey; preset?: { from?: string; to?: string } } | null>(null);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ before: EvalRun; after: EvalRun; issues: ValidationIssue[]; savedLabel: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const d = localStorage.getItem(DRAFT_KEY);
      if (d) setDraft(JSON.parse(d));
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  }, [draft]);

  const shown = draft ?? ontology;
  const base = useMemo(() => (draft ? (versions.find((v) => v.id === draft.parent) ?? ontology) : ontology), [draft, versions, ontology]);
  const issues = useMemo(() => validateOntology(shown), [shown]);
  const diff = useMemo(() => (draft ? diffOntologies(base, draft) : []), [draft, base]);
  const counts = elementCount(shown);
  const list = (tab === "map" ? [] : (shown[tab] as unknown as AnyEl[])).filter((e) => {
    const n = q.trim().toLowerCase();
    return !n || e.label.toLowerCase().includes(n) || e.id.includes(n) || (e.synonyms ?? []).some((s) => s.includes(n));
  });

  const startDraft = () => {
    const d: Ontology = JSON.parse(JSON.stringify(ontology));
    const n = customIds.length + 1;
    d.id = `custom-${Date.now().toString(36)}`;
    d.version = `${ontology.version.split(".")[0]}.${n}-draft`;
    d.label = `Draft ${n} · based on ${ontology.label.split(" · ")[0]}`;
    d.parent = ontology.id;
    d.author = "You";
    d.createdAt = new Date().toISOString().slice(0, 10);
    setDraft(d);
    setResult(null);
  };

  const update = (key: ListKey, id: string, patch: Partial<AnyEl> | null) => {
    if (!draft) return;
    const next: Ontology = JSON.parse(JSON.stringify(draft));
    const arr = next[key] as unknown as AnyEl[];
    const i = arr.findIndex((e) => e.id === id);
    if (i < 0) return;
    if (patch === null) arr.splice(i, 1);
    else arr[i] = { ...arr[i], ...patch };
    setDraft(next);
  };

  const add = (items: { key: CreatableKey; el: NewElement }[]) => {
    if (!draft) return;
    const next: Ontology = JSON.parse(JSON.stringify(draft));
    for (const { key, el } of items) (next[key] as unknown as NewElement[]).push(el);
    setDraft(next);
    setCreating(null);
  };

  const saveAndEvaluate = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const [before, after] = await Promise.all([
        post<{ run: EvalRun }>("/api/evals", { ontology: base }),
        post<{ run: EvalRun; issues: ValidationIssue[] }>("/api/evals", { ontology: draft }),
      ]);
      const saved = { ...draft, label: draft.label.replace(/^Draft/, "Custom"), version: draft.version.replace("-draft", "") };
      saveCustom(saved);
      setResult({ before: before.run, after: after.run, issues: after.issues, savedLabel: saved.label });
      setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Evaluation failed");
    } finally {
      setBusy(false);
    }
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(shown, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ontology-${shown.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importJson = async (f: File) => {
    try {
      const o = JSON.parse(await f.text()) as Ontology;
      if (!o.id || !Array.isArray(o.classes) || !Array.isArray(o.properties)) throw new Error("Not an ontology file");
      setDraft({ ...o, id: `custom-${Date.now().toString(36)}`, parent: o.parent ?? ontology.id });
      setResult(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    }
  };

  const cmp = result ? compareRuns(result.before, result.after) : null;

  return (
    <div className="flex flex-col gap-6">
      <Card className="!bg-yellow">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="max-w-3xl">
            <p className="text-[12px] font-bold uppercase tracking-wider text-fg">Try it in two minutes</p>
            <p className="mt-1 text-[14.5px] text-fg">
              The agent abstains on <span className="italic">&ldquo;How many customers have shopped with us in the last year?&rdquo;</span> because no element of the ontology means &ldquo;shopped with us in the last year&rdquo;.
            </p>
            <p className="mt-1 text-[13.5px] text-muted">
              Start a draft, open <span className="text-fg">Segments → Active customers</span>, add the synonym <span className="font-mono text-fg">shopped with us in the last year</span>, then save and evaluate. Or remove the consent policy and watch the governance questions fail.
            </p>
            <p className="mt-1 text-[13.5px] text-muted">
              To extend the model, open <span className="text-fg">Map</span>, add a class such as <span className="text-fg">Product review</span> connected to Customer, and give it a property that is <span className="text-fg">planned</span>. The agent then knows the word, but says the data is not delivered yet instead of guessing. Or let the class read a <span className="text-fg">view</span>, such as support tickets or loyalty cards, and say for each property how its rows become one value per customer.
            </p>
          </div>
          {!draft && (
            <button type="button" onClick={startDraft} className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-fg px-4 py-2.5 text-[14px] font-semibold text-paper hover:bg-pink hover:text-fg">
              <Pencil size={15} aria-hidden /> Start a draft from {ontology.label.split(" · ")[0]}
            </button>
          )}
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card
          title={
            <span className="flex flex-wrap items-center gap-2">
              {shown.label}
              {draft && <Badge tone="violet">Editing draft</Badge>}
            </span>
          }
          subtitle={shown.description}
        >
          <div className="mb-4 grid grid-cols-4 gap-2 md:grid-cols-8">
            {Object.entries(counts).map(([k, v]) => (
              <div key={k} className="rounded-xl border-[1.5px] border-fg/25 bg-panel px-2 py-1.5 text-center">
                <p className="font-display text-lg tabular-nums text-fg">{v}</p>
                <p className="text-[10.5px] uppercase tracking-wider text-faint">{k}</p>
              </div>
            ))}
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <Pill active={tab === "map"} onClick={() => (setTab("map"), setCreating(null))}>
              Map <span className="text-faint">{shown.classes.length}</span>
            </Pill>
            {TABS.map((t) => (
              <Pill key={t.key} active={tab === t.key} onClick={() => (setTab(t.key), setCreating(null))}>
                {t.label} <span className="text-faint">{shown[t.key].length}</span>
              </Pill>
            ))}
            <label className="relative ml-auto">
              <span className="sr-only">Filter elements</span>
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="w-40 rounded-full border-2 border-fg/30 bg-panel py-1.5 pl-8 pr-2 text-[13px] text-fg outline-none focus:border-fg" />
            </label>
          </div>

          {!draft && tab !== "map" && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border-[1.5px] border-dashed border-fg/40 px-3 py-2 text-[12.5px] text-muted">
              <span>Read-only: this is a published version. Start a draft to add, edit or remove elements.</span>
              <button type="button" onClick={startDraft} className="ml-auto inline-flex items-center gap-1 rounded-lg border-2 border-fg bg-panel px-2.5 py-1 font-bold text-fg hover:bg-pink">
                <Pencil size={13} aria-hidden /> Start a draft
              </button>
            </div>
          )}
          {draft && tab !== "map" && CREATABLE.includes(tab) && !creating && (
            <button
              type="button"
              onClick={() => setCreating({ tab: tab as CreatableKey })}
              className="mb-3 inline-flex items-center gap-1.5 rounded-xl border-2 border-fg bg-yellow px-3 py-1.5 text-[13px] font-bold text-fg hover:bg-pink"
            >
              <Plus size={14} aria-hidden /> Add {TABS.find((t) => t.key === tab)!.kind}
            </button>
          )}
          {draft && creating && (
            <div className="mb-3">
              <Creator key={creating.tab + JSON.stringify(creating.preset ?? {})} tab={creating.tab} ont={draft} preset={creating.preset} onCreate={add} onCancel={() => setCreating(null)} />
            </div>
          )}
          {tab === "map" && (
            <ModelMap
              ont={shown}
              editable={!!draft}
              onConnect={(from, to) => setCreating({ tab: "relations", preset: { from, to } })}
              onAddClass={() => setCreating({ tab: "classes" })}
            />
          )}
          {!draft && tab === "map" && (
            <button type="button" onClick={startDraft} className="mt-3 inline-flex items-center gap-1.5 rounded-xl border-2 border-fg bg-panel px-3 py-1.5 text-[13px] font-bold text-fg hover:bg-pink">
              <Pencil size={13} aria-hidden /> Start a draft to add classes and relations
            </button>
          )}
          {tab !== "map" && list.length === 0 && <p className="text-[13px] text-muted">{shown[tab].length === 0 ? `This version defines no ${tab}. That is exactly why it scores lower.` : "Nothing matches the filter."}</p>}
          <ul className="flex flex-col gap-2">
            {list.map((e) => (
              <li key={e.id} className="rounded-xl border border-line bg-panel-2/30 p-3.5">
                {editing === e.id && draft ? (
                  <Editor el={e} tab={tab as ListKey} ont={draft} onCancel={() => setEditing(null)} onSave={(patch) => (update(tab as ListKey, e.id, patch), setEditing(null))} />
                ) : (
                  <ElementView el={e} tab={tab as ListKey} editable={!!draft} onEdit={() => setEditing(e.id)} onDelete={() => update(tab as ListKey, e.id, null)} />
                )}
              </li>
            ))}
          </ul>
        </Card>

        <div className="flex flex-col gap-6">
          {draft ? (
            <Card title="Draft changes" subtitle={`Compared with ${base.label}.`}>
              {diff.length === 0 ? (
                <p className="text-[13px] text-muted">No changes yet. Edit an element on the left.</p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-[12.5px]">
                  {diff.map((d) => (
                    <li key={d.kind + d.id} className="rounded-xl border-[1.5px] border-fg/25 bg-panel px-2.5 py-1.5">
                      <Badge tone={d.change === "added" ? "good" : d.change === "removed" ? "bad" : "brand"}>{d.change}</Badge> <span className="text-fg">{d.label}</span> <span className="text-faint">({d.kind})</span>
                      {d.detail && <p className="mt-0.5 text-muted">{d.detail}</p>}
                    </li>
                  ))}
                </ul>
              )}
              <Issues issues={issues} />
              {error && <p className="mt-2 text-[13px] text-s8">{error}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveAndEvaluate}
                  disabled={busy || issues.some((i) => i.level === "error")}
                  className="inline-flex items-center gap-2 rounded-xl bg-fg px-3.5 py-2 text-[13.5px] font-semibold text-paper hover:bg-pink hover:text-fg disabled:opacity-40"
                >
                  <FlaskConical size={15} aria-hidden /> {busy ? "Evaluating golden questions…" : "Save version and run evals"}
                </button>
                <button type="button" onClick={() => setDraft(null)} className="rounded-xl border border-line px-3.5 py-2 text-[13.5px] text-muted hover:text-fg">
                  Discard
                </button>
              </div>
            </Card>
          ) : (
            <Card title="Validation" subtitle="Run on every change, like a linter for business meaning.">
              <Issues issues={issues} />
            </Card>
          )}

          {result && cmp && (
            <Card title={`Saved: ${result.savedLabel}`} subtitle="Now active across the app. The agent, audiences and graph use it immediately.">
              <div className="flex items-baseline gap-3">
                <span className="font-display text-3xl tabular-nums text-muted">{Math.round(result.before.score * 100)}%</span>
                <span className="text-faint">→</span>
                <span className={`font-display text-3xl tabular-nums ${cmp.delta > 0 ? "text-good" : cmp.delta < 0 ? "text-s8" : "text-fg"}`}>{Math.round(result.after.score * 100)}%</span>
                <span className="text-[13px] text-muted">
                  {result.after.passed}/{result.after.total} golden questions
                </span>
              </div>
              <CaseList title="Fixed" tone="good" cases={cmp.fixed} />
              <CaseList title="Broken" tone="bad" cases={cmp.broken} />
              {cmp.fixed.length === 0 && cmp.broken.length === 0 && <p className="mt-2 text-[13px] text-muted">No eval case changed outcome.</p>}
            </Card>
          )}

          <Card title="Maturity levels and versions" subtitle="Three shipped levels; your own versions appear below them.">
            <ul className="flex flex-col gap-1.5">
              {versions.map((v) => (
                <li key={v.id} className={`flex items-center gap-2 rounded-xl border-[1.5px] px-3 py-2 text-[13px] ${v.id === ontology.id ? "border-fg bg-[#ffb3dc]" : "border-line"}`}>
                  <button type="button" onClick={() => setActiveId(v.id)} className="flex-1 text-left text-fg hover:text-brand">
                    {v.label}
                    {maturityFor(v.id) && <span className="block text-[11.5px] leading-snug text-muted">{maturityFor(v.id)!.has}</span>}
                    <span className="block text-[11.5px] text-faint">
                      {v.author} · {v.createdAt}
                    </span>
                  </button>
                  {customIds.includes(v.id) && (
                    <button type="button" onClick={() => deleteCustom(v.id)} aria-label={`Delete ${v.label}`} className="rounded p-1 text-faint hover:text-s8">
                      <Trash2 size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={exportJson} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12.5px] text-muted hover:text-fg">
                <Download size={14} aria-hidden /> Export JSON
              </button>
              <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12.5px] text-muted hover:text-fg">
                <Upload size={14} aria-hidden /> Import as draft
              </button>
              <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
            </div>
            <p className="mt-2 text-[11.5px] text-faint">Custom versions live in your browser. In production they would be pull requests against the ontology repository, gated by the eval suite.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Issues({ issues }: { issues: ValidationIssue[] }) {
  if (!issues.length) return <p className="mt-3 text-[13px] text-good">✓ No validation issues</p>;
  return (
    <ul className="mt-3 flex flex-col gap-1.5 text-[12.5px]">
      {issues.slice(0, 8).map((i, k) => (
        <li key={k} className="flex items-start gap-2">
          <Badge tone={i.level === "error" ? "bad" : "warn"}>{i.level === "error" ? "✕ Error" : "! Warning"}</Badge>
          <span className="text-muted">
            <span className="text-fg">{i.element}:</span> {i.message}
          </span>
        </li>
      ))}
      {issues.length > 8 && <li className="text-faint">and {issues.length - 8} more</li>}
    </ul>
  );
}

function CaseList({ title, tone, cases }: { title: string; tone: "good" | "bad"; cases: EvalCase[] }) {
  if (!cases.length) return null;
  return (
    <div className="mt-3">
      <p className={`text-[12px] font-semibold uppercase tracking-wider ${tone === "good" ? "text-good" : "text-s8"}`}>
        {title} ({cases.length})
      </p>
      <ul className="mt-1 flex flex-col gap-1 text-[12.5px] text-muted">
        {cases.map((c) => (
          <li key={c.id}>
            <span className="font-mono text-faint">{c.id}</span> {c.question}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ElementView({ el, tab, editable, onEdit, onDelete }: { el: AnyEl; tab: ListKey; editable: boolean; onEdit: () => void; onDelete: () => void }) {
  const extra: string[] = [];
  if (tab === "properties") extra.push(el.rows ? rowsWords(el.rows as OntRows) : `binding ${String(el.binding)}`, `${String(el.datatype)}`, el.pii !== "none" ? `PII: ${String(el.pii)}` : "");
  if (tab === "classes") extra.push(`rows from ${classView(el as unknown as OntClass)?.id ?? "no view"}`);
  if (tab === "relations") extra.push(`${String(el.from)} → ${String(el.to)}`, String(el.cardinality));
  if (tab === "metrics") {
    const c = el.calc as { kind: string; property?: string; numerator?: string; denominator?: string };
    extra.push(c.kind === "ratio" ? `${c.numerator} ÷ ${c.denominator}` : c.property ? `${c.kind}(${c.property})` : c.kind, String(el.unit));
  }
  if (tab === "segments") extra.push(...(el.conditions as { property: string; op: string; value: unknown }[]).map((c) => `${c.property} ${c.op} ${JSON.stringify(c.value)}`));
  if (tab === "rankings") extra.push(`${String(el.property)} ${String(el.order)}, top ${String(el.defaultLimit)}`, ...((el.conditions as { property: string; op: string; value: unknown }[] | undefined) ?? []).map((c) => `only ${c.property} ${c.op} ${JSON.stringify(c.value)}`));
  if (tab === "policies") extra.push(`applies to ${(el.roles as string[]).join(", ") || "no one"}`);
  return (
    <div>
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <p className="text-[14px] font-medium text-fg">
            {el.label} <span className="font-mono text-[11px] text-faint">{el.id}</span>
            {el.binding === PLANNED && (
              <Badge tone="warn" className="ml-1.5">
                planned, no column yet
              </Badge>
            )}
          </p>
          <p className="mt-0.5 text-[13px] text-muted">{el.definition ?? el.description}</p>
        </div>
        {editable && (
          <div className="flex gap-1">
            <button type="button" onClick={onEdit} className="rounded-lg border border-line p-1.5 text-muted hover:text-fg" aria-label={`Edit ${el.label}`}>
              <Pencil size={14} />
            </button>
            <button type="button" onClick={onDelete} className="rounded-lg border border-line p-1.5 text-muted hover:text-s8" aria-label={`Remove ${el.label}`}>
              <Trash2 size={14} />
            </button>
          </div>
        )}
      </div>
      {el.synonyms && el.synonyms.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {el.synonyms.map((s) => (
            <span key={s} className="rounded-md bg-panel-2 px-1.5 py-0.5 text-[11.5px] text-muted">
              {s}
            </span>
          ))}
        </div>
      )}
      {extra.filter(Boolean).length > 0 && <p className="mt-2 font-mono text-[11.5px] text-faint">{extra.filter(Boolean).join(" · ")}</p>}
    </div>
  );
}

function Editor({ el, tab, ont, onSave, onCancel }: { el: AnyEl; tab: ListKey; ont: Ontology; onSave: (patch: Partial<AnyEl>) => void; onCancel: () => void }) {
  const [label, setLabel] = useState(el.label);
  const [syns, setSyns] = useState<string[]>(el.synonyms ?? []);
  const [newSyn, setNewSyn] = useState("");
  const [text, setText] = useState(String(el.definition ?? el.description ?? ""));
  const [pii, setPii] = useState(String(el.pii ?? "none"));
  const [roles, setRoles] = useState<Role[]>((el.roles as Role[]) ?? []);
  const [conds, setConds] = useState<Condition[]>((el.conditions as Condition[]) ?? []);
  const [view, setView] = useState(String(el.view ?? ""));
  const [err, setErr] = useState<string | null>(null);

  // a built-in class keeps its own view
  const shippedView = ROW_VIEWS.some((v) => v.classId === el.id) || el.id === "customer";

  const addSyn = () => {
    const s = newSyn.trim().toLowerCase();
    if (s && !syns.includes(s)) setSyns([...syns, s]);
    setNewSyn("");
  };
  const save = () => {
    const patch: Partial<AnyEl> = { label };
    if (tab !== "policies") patch.synonyms = syns;
    if ("definition" in el) patch.definition = text;
    else patch.description = text;
    if (tab === "properties") patch.pii = pii;
    if (tab === "classes" && !shippedView) patch.view = view || undefined;
    if (tab === "policies") patch.roles = roles as unknown as OntPolicy["roles"];
    if (tab === "segments") {
      if (!conds.length) return setErr("A segment needs at least one condition.");
      patch.conditions = conds;
    }
    onSave(patch);
  };

  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] uppercase tracking-wider text-faint">Label</span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} className="rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 text-fg outline-none focus:border-fg" />
      </label>
      {tab !== "policies" && (
        <div>
          <span className="text-[11.5px] uppercase tracking-wider text-faint">Synonyms</span>
          <div className="mt-1 flex flex-wrap gap-1">
            {syns.map((s) => (
              <span key={s} className="inline-flex items-center gap-1 rounded-md bg-panel-2 px-1.5 py-0.5 text-[12px] text-fg">
                {s}
                <button type="button" onClick={() => setSyns(syns.filter((x) => x !== s))} aria-label={`Remove synonym ${s}`} className="text-faint hover:text-s8">
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          <div className="mt-1.5 flex gap-1.5">
            <input
              value={newSyn}
              onChange={(e) => setNewSyn(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addSyn())}
              placeholder="Add a phrase people actually use"
              className="flex-1 rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 text-fg outline-none focus:border-fg"
            />
            <button type="button" onClick={addSyn} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 text-muted hover:text-fg">
              <Plus size={14} aria-hidden /> Add
            </button>
          </div>
        </div>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] uppercase tracking-wider text-faint">{"definition" in el ? "Definition" : "Description"}</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} className="rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 text-fg outline-none focus:border-fg" />
      </label>
      {tab === "properties" && (
        <label className="flex items-center gap-2">
          <span className="text-[11.5px] uppercase tracking-wider text-faint">PII class</span>
          <select value={pii} onChange={(e) => setPii(e.target.value)} className="rounded-xl border-2 border-fg/30 bg-panel px-2 py-1 text-fg">
            <option value="none">none</option>
            <option value="pii">pii</option>
            <option value="sensitive">sensitive</option>
          </select>
        </label>
      )}
      {tab === "classes" && !shippedView && <ViewSelect value={view} onChange={setView} />}
      {tab === "segments" && (
        <div className="flex flex-col gap-1">
          <span className="text-[11.5px] uppercase tracking-wider text-faint">Conditions (executable definition, all must hold)</span>
          <ConditionBuilder ont={ont} value={conds} onChange={setConds} />
        </div>
      )}
      {tab === "policies" && (
        <fieldset className="flex gap-3">
          <legend className="mb-1 text-[11.5px] uppercase tracking-wider text-faint">Applies to</legend>
          {ROLES.map((r) => (
            <label key={r} className="flex items-center gap-1.5 text-fg">
              <input type="checkbox" checked={roles.includes(r)} onChange={() => setRoles(roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r])} className="accent-[#e5218f]" />
              {r}
            </label>
          ))}
        </fieldset>
      )}
      {err && <p className="text-s8">{err}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} className="rounded-lg bg-fg px-3 py-1.5 font-semibold text-paper hover:bg-pink hover:text-fg">
          Apply to draft
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-line px-3 py-1.5 text-muted hover:text-fg">
          Cancel
        </button>
      </div>
    </div>
  );
}
