/**
 * Strategy studio drafts (issue #30, slice 2.4). Plain functions over a storage interface, so the
 * rules are tested without a browser: a draft is saved only when the model is valid, only a steward
 * approves, and the approved version becomes the active model in this browser. No database, no sign-in.
 */
import type { Role } from "../ontology/types";
import type { DatasetConfig } from "../dataset/config";
import { activeDataset } from "../dataset/config";
import type { StrategyModel } from "./types";
import { validateStrategy } from "./validate";

export interface StrategyDraft {
  model: StrategyModel;
  status: "draft" | "approved";
  savedAt: string;
  approvedBy?: Role;
  approvedAt?: string;
}

export interface DraftStore {
  drafts: StrategyDraft[];
  /** Model id of the approved version in use, or null for the shipped model. */
  activeId: string | null;
}

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STUDIO_KEY = "c360.strategy.studio.v1";
/** Roles that may approve a strategy model version. Simulated: the role picker is not a sign-in. */
export const APPROVER_ROLES: Role[] = ["steward"];
const MAX_NODES = 40;
const MAX_LEVERS = 20;

export function loadStore(kv: KeyValue): DraftStore {
  try {
    const s = JSON.parse(kv.getItem(STUDIO_KEY) ?? "null") as DraftStore | null;
    if (s && Array.isArray(s.drafts)) return { drafts: s.drafts.filter((d) => shapeIssues(d.model).length === 0), activeId: s.activeId ?? null };
  } catch {
    // unreadable storage starts empty
  }
  return { drafts: [], activeId: null };
}

const persist = (kv: KeyValue, s: DraftStore) => {
  kv.setItem(STUDIO_KEY, JSON.stringify(s));
  return s;
};

/** Checks that a value is shaped like a strategy model before the structural checks run. */
export function shapeIssues(m: unknown): string[] {
  const x = m as Partial<StrategyModel> | null;
  if (!x || typeof x !== "object") return ["not a strategy model"];
  const issues: string[] = [];
  if (typeof x.id !== "string" || !x.id) issues.push("model needs an id");
  if (typeof x.version !== "string") issues.push("model needs a version");
  if (!x.goal || typeof x.goal !== "object") issues.push("model needs a goal");
  if (!Array.isArray(x.nodes)) issues.push("model needs a list of nodes");
  if (!Array.isArray(x.levers)) issues.push("model needs a list of levers");
  if (!Array.isArray(x.measures)) issues.push("model needs a list of measures");
  if (Array.isArray(x.nodes) && x.nodes.length > MAX_NODES) issues.push(`at most ${MAX_NODES} boxes`);
  if (Array.isArray(x.levers) && x.levers.length > MAX_LEVERS) issues.push(`at most ${MAX_LEVERS} levers`);
  return issues;
}

/** Every reason the model cannot be saved: shape, then the same structural checks as the eval gate, then studio rules. */
export function modelIssues(model: StrategyModel, dataset: DatasetConfig = activeDataset()): string[] {
  const shape = shapeIssues(model);
  if (shape.length) return shape;
  const issues = validateStrategy(model, dataset);
  for (const n of model.nodes) {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(n.id)) issues.push(`box id "${n.id}" must be lower case letters, digits and _`);
    if (!n.label?.trim()) issues.push(`${n.id} needs a label`);
  }
  for (const l of model.levers) if (!l.label?.trim()) issues.push(`lever ${l.id} needs a label`);
  return issues;
}

export function saveDraft(kv: KeyValue, model: StrategyModel, now = new Date().toISOString()): { store: DraftStore; issues: string[] } {
  const store = loadStore(kv);
  const issues = modelIssues(model);
  if (issues.length) return { store, issues };
  const draft: StrategyDraft = { model, status: "draft", savedAt: now };
  const drafts = [...store.drafts.filter((d) => !(d.model.id === model.id && d.status === "draft")), draft];
  return { store: persist(kv, { ...store, drafts }), issues: [] };
}

/** A steward approves a draft: it becomes a new version with the next minor number and the active model. */
export function approveDraft(kv: KeyValue, modelId: string, role: Role, now = new Date().toISOString()): { store: DraftStore; error?: string } {
  const store = loadStore(kv);
  if (!APPROVER_ROLES.includes(role)) return { store, error: `Only a ${APPROVER_ROLES.join(" or ")} can approve a strategy model; you are ${role}.` };
  const draft = store.drafts.find((d) => d.model.id === modelId && d.status === "draft");
  if (!draft) return { store, error: "No draft with that id." };
  const issues = modelIssues(draft.model);
  if (issues.length) return { store, error: issues[0] };
  const approvedVersions = store.drafts.filter((d) => d.status === "approved").map((d) => d.model.version);
  const version = nextVersion(draft.model.version, approvedVersions);
  const id = `${draft.model.id.replace(/@.*$/, "")}@${version}`;
  const approved: StrategyDraft = { model: { ...draft.model, id, version, parent: draft.model.parent ?? draft.model.id, createdAt: now.slice(0, 10) }, status: "approved", savedAt: draft.savedAt, approvedBy: role, approvedAt: now };
  const drafts = [...store.drafts.filter((d) => d !== draft), approved];
  return { store: persist(kv, { drafts, activeId: id }) };
}

export function setActive(kv: KeyValue, id: string | null): DraftStore {
  const store = loadStore(kv);
  if (id && !store.drafts.some((d) => d.model.id === id && d.status === "approved")) return store;
  return persist(kv, { ...store, activeId: id });
}

export function deleteDraft(kv: KeyValue, modelId: string): DraftStore {
  const store = loadStore(kv);
  const drafts = store.drafts.filter((d) => d.model.id !== modelId);
  return persist(kv, { drafts, activeId: store.activeId === modelId ? null : store.activeId });
}

export function activeModel(store: DraftStore): StrategyModel | null {
  return store.drafts.find((d) => d.status === "approved" && d.model.id === store.activeId)?.model ?? null;
}

function nextVersion(base: string, taken: string[]): string {
  const [major, minor] = base.split(".").map((x) => Number(x) || 0);
  let v = `${major}.${minor + 1}`;
  for (let m = minor + 1; taken.includes(v); m++) v = `${major}.${m + 1}`;
  return v;
}

/** JSON export: the model alone, readable and diffable. */
export const exportModel = (model: StrategyModel) => JSON.stringify(model, null, 2);

/** JSON import: parsed, shape-checked and validated; an invalid file is never stored. */
export function importModel(text: string): { model: StrategyModel; issues: string[] } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "The file is not valid JSON." };
  }
  const shape = shapeIssues(parsed);
  if (shape.length) return { error: shape.join("; ") };
  const model = parsed as StrategyModel;
  return { model, issues: modelIssues(model) };
}
