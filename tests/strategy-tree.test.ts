import { describe, expect, it } from "vitest";
import { AS_OF } from "@/lib/data/random";
import { runPipeline } from "@/lib/pipeline";
import { buildTreeArtifact, completeWeeks, leverEvidenceQuestion, monthPhrase, treeOrder, TREE_PERIODS, TREE_SCOPES } from "@/lib/strategy/tree";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import type { StrategyModel } from "@/lib/strategy/types";

const r = runPipeline();
const asOf = AS_OF.toISOString().slice(0, 10);
const tree = buildTreeArtifact(r.measureFacts, r.orderFacts, DEFAULT_STRATEGY, r.eventCalendar, asOf);

describe("driver tree data", () => {
  it("builds every scope, period and comparison", () => {
    expect(tree.snapshots).toHaveLength(TREE_SCOPES.length * TREE_PERIODS.length * 2);
  });

  it("uses complete weeks only", () => {
    const weeks = completeWeeks(r.measureFacts, asOf);
    expect(weeks.at(-1)).toBe("2026-11-23");
    for (const s of tree.snapshots) expect(s.to <= asOf).toBe(true);
  });

  it("shows a finite value on every box for every country and period", () => {
    for (const s of tree.snapshots)
      for (const b of s.boxes) {
        expect(b.planned).toBe(false);
        expect(Number.isFinite(b.value)).toBe(true);
        expect(Number.isFinite(b.compare)).toBe(true);
      }
  });

  it("multiplies formula parts back to their parent", () => {
    for (const s of tree.snapshots) {
      const byId = new Map(s.boxes.map((b) => [b.id, b]));
      for (const node of DEFAULT_STRATEGY.nodes) {
        if (node.formula?.op !== "product") continue;
        const parent = byId.get(node.id)!;
        const product = node.formula.children.reduce((p, id) => p * byId.get(id)!.value, 1);
        expect(Math.abs(product - parent.value)).toBeLessThanOrEqual(Math.abs(parent.value) * 0.001 + 1e-9);
      }
    }
  });

  it("gives formula parts shares that add up to 100%", () => {
    for (const s of tree.snapshots) {
      const parents = new Set(s.boxes.filter((b) => b.kind === "part" && b.share != null).map((b) => b.parent));
      for (const p of parents) {
        const total = s.boxes.filter((b) => b.parent === p && b.kind === "part").reduce((sum, b) => sum + (b.share ?? 0), 0);
        expect(Math.abs(total - 1)).toBeLessThanOrEqual(0.005);
      }
      for (const b of s.boxes.filter((x) => x.kind === "driver")) expect(b.share).toBeNull();
    }
  });

  it("splits euro effects so the parts add up to the outcome change", () => {
    const s = tree.snapshots.find((x) => x.scope === "All" && x.weeks === 8 && x.compare === "last_year")!;
    const root = s.boxes.find((b) => b.kind === "outcome")!;
    const parts = s.boxes.filter((b) => b.parent === root.id && b.kind === "part");
    expect(parts.reduce((sum, b) => sum + (b.euroEffect ?? 0), 0)).toBeCloseTo(root.change, 3);
  });

  it("marks the price change as a side effect on orders per customer", () => {
    const s = tree.snapshots.find((x) => x.scope === "DE")!;
    expect(s.boxes.find((b) => b.id === "orders_per_customer")!.sideEffectOf).toContain("price_change");
  });

  it("shows the Belgian win-back as paused and the others as live", () => {
    const winback = tree.levers.find((l) => l.id === "winback_email")!;
    expect(winback.countries.find((c) => c.country === "BE")!.status).toBe("paused");
    expect(winback.countries.find((c) => c.country === "NL")!.status).toBe("live");
  });

  it("asks the why playbook in a period it can plan", () => {
    expect(monthPhrase("2026-10-05", "2026-11-30")).toBe("october to november");
    const s = tree.snapshots.find((x) => x.scope === "DE" && x.weeks === 8)!;
    expect(s.why.orders_per_customer).toBe("Why did German orders per customer change in october to november?");
    const price = DEFAULT_STRATEGY.levers.find((l) => l.id === "price_change")!;
    expect(leverEvidenceQuestion(DEFAULT_STRATEGY, price, tree.events, asOf)).toBe("Why did German average order value change in july to august?");
  });

  it("re-renders from an edited model: a new driver appears and an unbound one is planned", () => {
    const edited: StrategyModel = {
      ...DEFAULT_STRATEGY,
      nodes: [...DEFAULT_STRATEGY.nodes, { ...DEFAULT_STRATEGY.nodes.find((n) => n.id === "repeat_orders")!, id: "basket_size", label: "Basket size", binding: null, driverOf: "revenue_per_order" }],
    };
    expect(treeOrder(edited).map((o) => o.id)).toContain("basket_size");
    const t = buildTreeArtifact(r.measureFacts, r.orderFacts, edited, r.eventCalendar, asOf);
    const box = t.snapshots[0].boxes.find((b) => b.id === "basket_size")!;
    expect(box.planned).toBe(true);
    expect(box.kind).toBe("driver");
  });
});
