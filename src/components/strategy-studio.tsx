"use client";

/**
 * Strategy studio (issue #30, slice 2.4): the edit mode of the driver tree. Boxes, formulas, drivers,
 * levers, limits per country and roles are edited in place; the same checks as the eval gate run on
 * every change; a valid draft is previewed on the real data at once. Drafts live in localStorage, a
 * simulated steward approves them, and JSON goes out and comes back in. No database, no sign-in.
 */
import clsx from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Role } from "@/lib/ontology/types";
import { activeModel, approveDraft, APPROVER_ROLES, deleteDraft, type DraftStore, exportModel, importModel, loadStore, modelIssues, saveDraft, setActive } from "@/lib/strategy/drafts";
import type { TreeArtifact } from "@/lib/strategy/tree";
import type { Lever, LeverConstraint, StrategyModel, TreeNode } from "@/lib/strategy/types";
import { DriverTree } from "./driver-tree";
import { OptionsMemo } from "./options-memo";
import { DecisionLog } from "./decision-log";
import { CampaignsView } from "./campaigns-view";
import { type DecisionLog as Log, loadLog } from "@/lib/strategy/decisions";
import { useApp } from "./providers";

const INPUT = "rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 text-[13px] text-fg outline-none focus:border-fg";
const BTN = "rounded-xl border border-line px-3.5 py-2 text-[13.5px] text-muted hover:text-fg disabled:opacity-40 disabled:hover:text-muted";
const PRIMARY = "rounded-xl bg-fg px-3.5 py-2 text-[13.5px] font-bold text-paper disabled:opacity-40";
const LABEL = "text-[11.5px] uppercase tracking-wider text-faint";
const ROLES: Role[] = ["analyst", "marketer", "steward"];
const store = () => (typeof window === "undefined" ? null : window.localStorage);

async function fetchPreview(model: StrategyModel): Promise<{ tree?: TreeArtifact; issues?: string[]; error?: string }> {
  const res = await fetch("/api/strategy/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model }) });
  return res.json().catch(() => ({ error: "Preview failed" }));
}

/** The /strategy page: the shipped tree, or this browser's approved model, and the studio to edit it. */
export function StrategyWorkspace({ shipped, shippedModel, initial }: { shipped: TreeArtifact; shippedModel: StrategyModel; initial?: { scope?: string; node?: string; weeks?: number } }) {
  const { role } = useApp();
  const [drafts, setDrafts] = useState<DraftStore>({ drafts: [], activeId: null });
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<"tree" | "options" | "decisions" | "campaigns">("tree");
  const [log, setLog] = useState<Log>({ decisions: [] });
  const [activeTree, setActiveTree] = useState<TreeArtifact | null>(null);
  useEffect(() => {
    const kv = store();
    if (kv) {
      setDrafts(loadStore(kv));
      setLog(loadLog(kv));
    }
  }, []);
  const active = activeModel(drafts);
  useEffect(() => {
    if (!active) return setActiveTree(null);
    let live = true;
    fetchPreview(active).then((r) => live && setActiveTree(r.tree ?? null));
    return () => {
      live = false;
    };
  }, [active]);

  const tree = active && activeTree ? activeTree : shipped;
  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Strategy views" className="flex gap-1.5 border-b-2 border-fg/15">
        {(["tree", "options", "decisions", "campaigns"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={clsx("-mb-[2px] border-b-[3px] px-3 py-2 text-[14px]", tab === t ? "border-fg font-bold text-fg" : "border-transparent text-muted hover:text-fg")}>
            {t === "tree" ? "Tree" : t === "options" ? "Options" : t === "campaigns" ? "Campaigns" : `Decisions${log.decisions.some((d) => d.status === "proposed") ? ` (${log.decisions.filter((d) => d.status === "proposed").length})` : ""}`}
          </button>
        ))}
      </div>
      {tab === "options" && <OptionsMemo countries={tree.countries} model={active ?? shippedModel} asOf={tree.asOf} onLogged={setLog} />}
      {tab === "campaigns" && <CampaignsView />}
      {tab === "decisions" && <DecisionLog log={log} model={active ?? shippedModel} onChange={setLog} />}
      {tab === "tree" && (
        <>
      <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
        <button type="button" className={editing ? PRIMARY : BTN} onClick={() => setEditing((e) => !e)}>
          {editing ? "Close the studio" : "Edit the model"}
        </button>
        {active ? (
          <>
            <span className="text-muted">
              Showing your approved model <b className="text-fg">{active.label}</b> v{active.version}, kept in this browser. Strategy questions on Ask are answered from it too.
            </span>
            <button type="button" className={BTN} onClick={() => setDrafts(setActive(store()!, null))}>
              Use the shipped model
            </button>
          </>
        ) : (
          <span className="text-muted">Showing the shipped model v{shippedModel.version}. Approve an edited model and strategy questions on Ask are answered from it, in this browser only.</span>
        )}
      </div>
      {editing && <Studio base={active ?? shippedModel} shippedModel={shippedModel} role={role} drafts={drafts} onDrafts={setDrafts} />}
      {!editing && <DriverTree key={`${tree.modelId}-${tree.modelVersion}`} artifact={tree} initial={initial as never} />}
        </>
      )}
    </div>
  );
}

function Studio({ base, shippedModel, role, drafts, onDrafts }: { base: StrategyModel; shippedModel: StrategyModel; role: Role; drafts: DraftStore; onDrafts: (s: DraftStore) => void }) {
  const saved = drafts.drafts.find((d) => d.status === "draft");
  const [model, setModel] = useState<StrategyModel>(() => saved?.model ?? base);
  const [preview, setPreview] = useState<TreeArtifact | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const issues = useMemo(() => modelIssues(model), [model]);
  const dirty = !saved || JSON.stringify(saved.model) !== JSON.stringify(model);

  // Preview every valid change on the real data, so a newly bound box shows its numbers at once.
  useEffect(() => {
    if (issues.length) return;
    setBusy(true);
    const t = setTimeout(() => fetchPreview(model).then((r) => (setPreview(r.tree ?? null), setBusy(false))), 500);
    return () => clearTimeout(t);
  }, [model, issues.length]);

  const patchNode = useCallback((id: string, patch: Partial<TreeNode>) => setModel((m) => ({ ...m, nodes: m.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) })), []);
  const patchLever = useCallback((id: string, patch: Partial<Lever>) => setModel((m) => ({ ...m, levers: m.levers.map((l) => (l.id === id ? { ...l, ...patch } : l)) })), []);

  const addBox = () =>
    setModel((m) => {
      let i = 1;
      while (m.nodes.some((n) => n.id === `new_box_${i}`)) i++;
      const node: TreeNode = { id: `new_box_${i}`, label: "New driver", description: "Added in the studio.", unit: "count", grain: "week_country_segment", binding: null, formula: null, driverOf: m.goal.nodeId, normalRange: { method: "trailing_weeks", weeks: 8 }, owner: "Unassigned" };
      return { ...m, nodes: [...m.nodes, node] };
    });
  const removeBox = (id: string) =>
    setModel((m) => ({ ...m, nodes: m.nodes.filter((n) => n.id !== id), levers: m.levers.map((l) => ({ ...l, sideEffects: l.sideEffects.filter((s) => s.nodeId !== id) })) }));

  const onSave = () => {
    const toSave = { ...model, parent: model.parent ?? base.id };
    const r = saveDraft(store()!, toSave);
    onDrafts(r.store);
    if (!r.issues.length) setModel(toSave);
    setNote(r.issues.length ? `Not saved: ${r.issues[0]}` : "Draft saved in this browser.");
  };
  const onApprove = () => {
    const r = approveDraft(store()!, model.id, role);
    onDrafts(r.store);
    setNote(r.error ?? "Approved. The tree now shows this version in this browser.");
    if (!r.error) setModel(activeModel(r.store) ?? model);
  };
  const onExport = () => {
    const blob = new Blob([exportModel(model)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${model.id.replace(/[^a-z0-9_.@-]/gi, "_")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const onImport = async (file: File) => {
    const r = importModel(await file.text());
    if ("error" in r) return setNote(`Not imported: ${r.error}`);
    setModel(r.model);
    setNote(r.issues.length ? `Imported with ${r.issues.length} problem${r.issues.length === 1 ? "" : "s"} to fix before saving.` : "Imported. Save it as a draft to keep it.");
  };

  const measures = model.measures;
  const others = (id: string) => model.nodes.filter((n) => n.id !== id);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PRIMARY} disabled={issues.length > 0 || !dirty} onClick={onSave}>
          Save draft
        </button>
        <button type="button" className={BTN} disabled={!saved || dirty || !APPROVER_ROLES.includes(role)} onClick={onApprove} title={APPROVER_ROLES.includes(role) ? "" : "Switch the role to steward to approve"}>
          Approve as {role}
        </button>
        <button type="button" className={BTN} onClick={onExport}>
          Export JSON
        </button>
        <button type="button" className={BTN} onClick={() => fileRef.current?.click()}>
          Import JSON
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => e.target.files?.[0] && onImport(e.target.files[0])} />
        <button type="button" className={BTN} onClick={() => setModel(shippedModel)}>
          Start from the shipped model
        </button>
        {saved && (
          <button type="button" className={BTN} onClick={() => (onDrafts(deleteDraft(store()!, saved.model.id)), setNote("Draft deleted."))}>
            Delete draft
          </button>
        )}
        {note && <span className="text-[13px] text-muted">{note}</span>}
      </div>
      <p className="text-[13px] text-muted">
        Approval is simulated: the role picker is not a sign-in. Only a steward can approve. Everything stays in this browser; export the JSON to keep or share it.
      </p>

      <section aria-label="Checks" className={clsx("rounded-xl border p-3.5 text-[13px]", issues.length ? "border-s8 text-s8" : "border-line text-muted")}>
        {issues.length === 0 ? "Valid: the same checks as the eval gate pass." : (
          <>
            <b>{issues.length} problem{issues.length === 1 ? "" : "s"}; the draft cannot be saved:</b>
            <ul className="mt-1 list-disc pl-5">{issues.slice(0, 12).map((i) => <li key={i}>{i}</li>)}</ul>
          </>
        )}
      </section>

      <section aria-label="Preview" className="flex flex-col gap-2">
        <h2 className="text-[12px] font-bold uppercase tracking-wider text-fg">Preview on the Kestrel data {busy && <span className="font-normal normal-case text-faint">· updating…</span>}</h2>
        {issues.length > 0 && <p className="text-[13px] text-muted">Fix the problems above to see the tree.</p>}
        {preview && issues.length === 0 && <DriverTree key={JSON.stringify(model.nodes.map((n) => [n.id, n.binding, n.formula, n.driverOf]))} artifact={preview} />}
      </section>

      <section aria-label="Boxes" className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[12px] font-bold uppercase tracking-wider text-fg">Boxes</h2>
          <button type="button" className={BTN} onClick={addBox}>Add a driver</button>
        </div>
        {model.nodes.map((n) => (
          <div key={n.id} className="grid grid-cols-1 gap-2 rounded-xl border border-line bg-panel-2/30 p-3.5 md:grid-cols-[1.2fr_0.7fr_1fr_1.4fr_1fr_auto]">
            <label className="flex flex-col gap-1"><span className={LABEL}>{n.id}</span>
              <input className={INPUT} value={n.label} onChange={(e) => patchNode(n.id, { label: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1"><span className={LABEL}>Unit</span>
              <select className={INPUT} value={n.unit} onChange={(e) => patchNode(n.id, { unit: e.target.value as TreeNode["unit"] })}>
                <option value="eur">euro</option><option value="count">count</option><option value="ratio">ratio</option>
              </select>
            </label>
            <label className="flex flex-col gap-1"><span className={LABEL}>Data</span>
              <select className={INPUT} value={n.binding ?? ""} disabled={n.formula?.op === "ratio"} onChange={(e) => patchNode(n.id, { binding: e.target.value || null })}>
                <option value="">{n.formula ? "from its formula" : "planned (no data yet)"}</option>
                {measures.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <FormulaEditor node={n} others={others(n.id)} onChange={(formula) => patchNode(n.id, { formula, binding: formula?.op === "ratio" ? null : n.binding, driverOf: formula ? null : n.driverOf })} />
            <label className="flex flex-col gap-1"><span className={LABEL}>Driver of</span>
              <select className={INPUT} value={n.driverOf ?? ""} disabled={!!n.formula} onChange={(e) => patchNode(n.id, { driverOf: e.target.value || null })}>
                <option value="">not a driver</option>
                {others(n.id).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </label>
            <button type="button" className="self-end text-[12.5px] text-faint hover:text-s8" onClick={() => removeBox(n.id)} aria-label={`Remove ${n.label}`}>Remove</button>
          </div>
        ))}
      </section>

      <section aria-label="Levers" className="flex flex-col gap-3">
        <h2 className="text-[12px] font-bold uppercase tracking-wider text-fg">Levers, limits per country and roles</h2>
        {model.levers.map((l) => <LeverEditor key={l.id} lever={l} nodes={model.nodes} countries={preview?.countries ?? []} onChange={(p) => patchLever(l.id, p)} />)}
      </section>

    </div>
  );
}

function FormulaEditor({ node, others, onChange }: { node: TreeNode; others: TreeNode[]; onChange: (f: TreeNode["formula"]) => void }) {
  const op = node.formula?.op ?? "";
  const kids = node.formula?.children ?? [];
  return (
    <div className="flex flex-col gap-1">
      <span className={LABEL}>Formula</span>
      <select className={INPUT} value={op} onChange={(e) => onChange(e.target.value ? { op: e.target.value as "product" | "ratio", children: kids.slice(0, e.target.value === "ratio" ? 2 : kids.length) } : null)}>
        <option value="">none</option><option value="product">product of</option><option value="ratio">ratio of</option>
      </select>
      {op === "ratio" && (
        <div className="flex gap-1">
          {[0, 1].map((i) => (
            <select key={i} className={clsx(INPUT, "min-w-0 flex-1")} value={kids[i] ?? ""} aria-label={i === 0 ? "Numerator" : "Denominator"} onChange={(e) => { const next = [...kids]; next[i] = e.target.value; onChange({ op: "ratio", children: next }); }}>
              <option value="">{i === 0 ? "numerator" : "denominator"}</option>
              {others.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          ))}
        </div>
      )}
      {op === "product" && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] text-muted">
          {others.map((o) => (
            <label key={o.id} className="flex items-center gap-1">
              <input type="checkbox" checked={kids.includes(o.id)} onChange={(e) => onChange({ op: "product", children: e.target.checked ? [...kids, o.id] : kids.filter((k) => k !== o.id) })} />
              {o.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function LeverEditor({ lever, nodes, countries, onChange }: { lever: Lever; nodes: TreeNode[]; countries: { code: string; name: string }[]; onChange: (p: Partial<Lever>) => void }) {
  const codes = countries.length ? countries.map((c) => c.code) : lever.scope.countries;
  const name = (code: string) => countries.find((c) => c.code === code)?.name ?? code;
  const setScope = (p: Partial<Lever["scope"]>) => onChange({ scope: { ...lever.scope, ...p } });
  const setLimit = (code: string, p: Partial<LeverConstraint>) => {
    const was = lever.scope.constraintsByCountry[code] ?? { consentRequired: false, maxContactsPerMonth: 0, priceChangeCapPct: 0 };
    setScope({ constraintsByCountry: { ...lever.scope.constraintsByCountry, [code]: { ...was, ...p } } });
  };
  const toggleRole = (kind: "simulate" | "propose" | "approve", r: Role, on: boolean) => setScope({ roles: { ...lever.scope.roles, [kind]: on ? [...(lever.scope.roles[kind] ?? []), r] : (lever.scope.roles[kind] ?? []).filter((x) => x !== r) } });
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel-2/30 p-3.5">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[1.2fr_1fr_1.6fr_1fr]">
        <label className="flex flex-col gap-1"><span className={LABEL}>{lever.id}</span>
          <input className={INPUT} value={lever.label} onChange={(e) => onChange({ label: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1"><span className={LABEL}>Moves</span>
          <select className={INPUT} value={lever.nodeId} onChange={(e) => onChange({ nodeId: e.target.value })}>
            {nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </select>
        </label>
        <div className="flex flex-col gap-1"><span className={LABEL}>Side effects</span>
          {lever.sideEffects.map((s, i) => (
            <div key={i} className="flex gap-1">
              <select className={clsx(INPUT, "min-w-0 flex-1")} value={s.nodeId} onChange={(e) => onChange({ sideEffects: lever.sideEffects.map((x, k) => (k === i ? { ...x, nodeId: e.target.value } : x)) })}>
                {nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
              </select>
              <select className={INPUT} value={s.direction} onChange={(e) => onChange({ sideEffects: lever.sideEffects.map((x, k) => (k === i ? { ...x, direction: e.target.value as "up" | "down" } : x)) })}>
                <option value="up">up</option><option value="down">down</option>
              </select>
              <button type="button" className="text-[12px] text-faint hover:text-s8" onClick={() => onChange({ sideEffects: lever.sideEffects.filter((_, k) => k !== i) })} aria-label="Remove side effect">×</button>
            </div>
          ))}
          <button type="button" className="self-start text-[12.5px] text-muted underline" onClick={() => onChange({ sideEffects: [...lever.sideEffects, { nodeId: nodes[0].id, direction: "down" }] })}>Add a side effect</button>
        </div>
        <div className="flex flex-col gap-1"><span className={LABEL}>Sizing for simulate</span>
          <div className="flex gap-1">
            <select className={clsx(INPUT, "min-w-0 flex-1")} value={lever.sizing?.unit ?? ""} onChange={(e) => onChange({ sizing: e.target.value ? { unit: e.target.value as "pct" | "contacts_per_month", testedSize: lever.sizing?.testedSize ?? 1 } : undefined })}>
              <option value="">not sized</option><option value="pct">percent</option><option value="contacts_per_month">contacts a month</option>
            </select>
            {lever.sizing && <input type="number" min={0} step="any" className={clsx(INPUT, "w-20")} aria-label="Size of the past use" value={lever.sizing.testedSize} onChange={(e) => onChange({ sizing: { ...lever.sizing!, testedSize: Number(e.target.value) } })} />}
          </div>
        </div>
        <div className="col-span-full flex flex-col gap-1"><span className={LABEL}>Cost (needed to recommend it)</span>
          {lever.cost ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-[12px] text-muted">€ per contact<input type="number" min={0} step="any" className={clsx(INPUT, "w-20")} value={lever.cost.perContactEur} onChange={(e) => onChange({ cost: { ...lever.cost!, perContactEur: Number(e.target.value) } })} /></label>
              <label className="flex items-center gap-1 text-[12px] text-muted">€ fixed a month<input type="number" min={0} step="any" className={clsx(INPUT, "w-20")} value={lever.cost.fixedEurPerMonth} onChange={(e) => onChange({ cost: { ...lever.cost!, fixedEurPerMonth: Number(e.target.value) } })} /></label>
              <input className={clsx(INPUT, "w-80 min-w-0")} aria-label="Source of the cost" placeholder="Source" value={lever.cost.source.name} onChange={(e) => onChange({ cost: { ...lever.cost!, source: { ...lever.cost!.source, name: e.target.value } } })} />
              <input type="date" className={INPUT} aria-label="Date of the cost" value={lever.cost.source.date} onChange={(e) => onChange({ cost: { ...lever.cost!, source: { ...lever.cost!.source, date: e.target.value } } })} />
              <button type="button" className="text-[12px] text-faint hover:text-s8" onClick={() => onChange({ cost: undefined })} aria-label="Remove cost">×</button>
            </div>
          ) : (
            <button type="button" className="self-start text-[12.5px] text-muted underline" onClick={() => onChange({ cost: { perContactEur: 0, fixedEurPerMonth: 0, source: { name: "", date: new Date().toISOString().slice(0, 10) } } })}>Add a cost</button>
          )}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="text-[12.5px]">
          <thead><tr className="text-left text-faint"><th className="pr-3 font-normal">Country</th><th className="pr-3 font-normal">In scope</th><th className="pr-3 font-normal">Contacts a month</th><th className="pr-3 font-normal">Price cap %</th><th className="font-normal">Consent needed</th></tr></thead>
          <tbody>
            {codes.map((code) => {
              const on = lever.scope.countries.includes(code);
              const c = lever.scope.constraintsByCountry[code];
              return (
                <tr key={code}>
                  <td className="pr-3 text-fg">{name(code)}</td>
                  <td className="pr-3"><input type="checkbox" checked={on} aria-label={`${name(code)} in scope`} onChange={(e) => setScope({ countries: e.target.checked ? [...lever.scope.countries, code] : lever.scope.countries.filter((x) => x !== code) })} /></td>
                  <td className="pr-3"><input type="number" min={0} className={clsx(INPUT, "w-20 py-1")} disabled={!on} value={c?.maxContactsPerMonth ?? 0} aria-label={`${name(code)} contacts a month`} onChange={(e) => setLimit(code, { maxContactsPerMonth: Number(e.target.value) })} /></td>
                  <td className="pr-3"><input type="number" min={0} className={clsx(INPUT, "w-20 py-1")} disabled={!on} value={c?.priceChangeCapPct ?? 0} aria-label={`${name(code)} price cap`} onChange={(e) => setLimit(code, { priceChangeCapPct: Number(e.target.value) })} /></td>
                  <td><input type="checkbox" disabled={!on} checked={c?.consentRequired ?? false} aria-label={`${name(code)} consent needed`} onChange={(e) => setLimit(code, { consentRequired: e.target.checked })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-6 text-[12.5px] text-muted">
        {(["simulate", "propose", "approve"] as const).map((kind) => (
          <div key={kind} className="flex items-center gap-2">
            <span className={LABEL}>{kind === "simulate" ? "May only simulate" : kind === "propose" ? "May simulate and propose" : "Must approve"}</span>
            {ROLES.map((r) => (
              <label key={r} className="flex items-center gap-1">
                <input type="checkbox" checked={(lever.scope.roles[kind] ?? []).includes(r)} onChange={(e) => toggleRole(kind, r, e.target.checked)} />
                {r}
              </label>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
