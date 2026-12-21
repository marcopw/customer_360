import { describe, expect, it } from "vitest";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { validateStrategy } from "@/lib/strategy/validate";
import type { StrategyModel } from "@/lib/strategy/types";

describe("revenue metric tree", () => {
  it("ships a valid default strategy model", () => {
    expect(validateStrategy(DEFAULT_STRATEGY)).toEqual([]);
    expect(DEFAULT_STRATEGY.nodes.find((n) => n.id === "net_revenue")?.formula?.children).toEqual(["placed_orders", "revenue_per_order"]);
    expect(DEFAULT_STRATEGY.nodes.find((n) => n.id === "orders_per_customer")?.binding).toBeNull();
    expect(DEFAULT_STRATEGY.nodes.find((n) => n.id === "orders_per_customer")?.formula).toEqual({ op: "ratio", children: ["placed_orders", "ordering_customers"] });
    expect(DEFAULT_STRATEGY.goal.target).toEqual({ kind: "relative", value: 0.1, baseline: "same_weeks_prior_year" });
    expect(DEFAULT_STRATEGY.levers.find((l) => l.id === "price_change")?.sideEffects).toEqual([{ nodeId: "orders_per_customer", direction: "down" }]);
    expect(DEFAULT_STRATEGY.levers.every((l) => l.scope.countries.every((c) => l.scope.constraintsByCountry[c]))).toBe(true);
    const roots = DEFAULT_STRATEGY.nodes.filter((n) => !n.driverOf && !DEFAULT_STRATEGY.nodes.some((p) => p.formula && p.formula.op !== "ratio" && p.formula.children.includes(n.id)));
    expect(roots.map((n) => n.id)).toEqual(["net_revenue"]);
  });

  it("rejects a lever with no country constraints or a missing node", () => {
    const broken: StrategyModel = {
      ...DEFAULT_STRATEGY,
      levers: [
        {
          ...DEFAULT_STRATEGY.levers[0],
          nodeId: "missing",
          scope: { ...DEFAULT_STRATEGY.levers[0].scope, constraintsByCountry: {} },
        },
      ],
    };
    const issues = validateStrategy(broken);
    expect(issues.some((i) => i.includes("missing node"))).toBe(true);
    expect(issues.some((i) => i.includes("no constraints"))).toBe(true);
  });
});
