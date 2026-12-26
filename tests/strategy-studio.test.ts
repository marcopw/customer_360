/** Issue #30, slice 2.4: Strategy studio drafts. Saved only when valid, approved only by a steward, kept in browser storage. */
import { describe, expect, it } from "vitest";
import { activeModel, approveDraft, deleteDraft, exportModel, importModel, loadStore, modelIssues, saveDraft, setActive, type KeyValue } from "@/lib/strategy/drafts";
import { buildMeasureFacts } from "@/lib/strategy/measures";
import { buildSnapshot } from "@/lib/strategy/tree";
import type { StrategyModel, TreeNode } from "@/lib/strategy/types";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { runPipeline } from "@/lib/pipeline";

const memory = (): KeyValue => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};
const driver = (patch: Partial<TreeNode>): TreeNode => ({ id: "gift_cards", label: "Gift cards", description: "", unit: "count", grain: "week_country_segment", binding: null, formula: null, driverOf: "net_revenue", normalRange: { method: "trailing_weeks", weeks: 8 }, owner: "x", ...patch });
const withNode = (n: TreeNode): StrategyModel => ({ ...DEFAULT_STRATEGY, nodes: [...DEFAULT_STRATEGY.nodes, n] });

describe("strategy studio drafts", () => {
  it("an invalid formula cannot be saved", () => {
    const kv = memory();
    const bad: StrategyModel = { ...DEFAULT_STRATEGY, nodes: DEFAULT_STRATEGY.nodes.map((n) => (n.id === "revenue_per_order" ? { ...n, formula: { op: "ratio", children: ["net_revenue"] } } : n)) };
    const r = saveDraft(kv, bad);
    expect(r.issues).toContain("revenue_per_order ratio needs a numerator and a denominator");
    expect(loadStore(kv).drafts).toEqual([]);
    expect(modelIssues(withNode(driver({ id: "Bad id" })))[0]).toMatch(/lower case/);
  });

  it("only a steward approves; the approved version becomes the active model", () => {
    const kv = memory();
    const model = withNode(driver({}));
    expect(saveDraft(kv, model, "2026-12-27T10:00:00Z").issues).toEqual([]);
    expect(approveDraft(kv, model.id, "marketer").error).toMatch(/Only a steward/);
    expect(activeModel(loadStore(kv))).toBeNull();
    const r = approveDraft(kv, model.id, "steward", "2026-12-27T11:00:00Z");
    expect(r.error).toBeUndefined();
    const active = activeModel(r.store)!;
    expect(active.version).toBe("1.1");
    expect(active.id).toBe("s1-revenue@1.1");
    expect(active.nodes.some((n) => n.id === "gift_cards")).toBe(true);
    expect(setActive(kv, null).activeId).toBeNull();
    expect(setActive(kv, "unknown").activeId).toBeNull();
    expect(deleteDraft(kv, active.id).drafts).toEqual([]);
  });

  it("JSON export and import round-trip; a broken file is refused", () => {
    const back = importModel(exportModel(DEFAULT_STRATEGY));
    expect("model" in back && back.issues).toEqual([]);
    expect(importModel("{nope")).toEqual({ error: "The file is not valid JSON." });
    expect("error" in importModel(JSON.stringify({ id: "x" }))).toBe(true);
  });

  it("a driver bound to a measure shows numbers at once; an unbound one shows planned", () => {
    const r = runPipeline();
    const bound = withNode(driver({ binding: "fulfilled_orders" }));
    const facts = buildMeasureFacts(r.orderFacts, bound.measures);
    const snap = (m: StrategyModel) => buildSnapshot(facts, r.orderFacts, m, { scope: "All", weeks: 8, compare: "last_year", asOf: "2026-11-30" }).boxes.find((b) => b.id === "gift_cards")!;
    expect(snap(bound).planned).toBe(false);
    expect(snap(bound).value).toBeGreaterThan(0);
    expect(snap(withNode(driver({}))).planned).toBe(true);
  });
});
