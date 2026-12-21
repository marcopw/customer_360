import { describe, expect, it } from "vitest";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { validateStrategy } from "@/lib/strategy/validate";
import type { StrategyModel } from "@/lib/strategy/types";

describe("revenue metric tree", () => {
  it("ships a valid default strategy model", () => {
    expect(validateStrategy(DEFAULT_STRATEGY)).toEqual([]);
    expect(DEFAULT_STRATEGY.nodes.find((n) => n.id === "net_revenue")?.formula?.children).toEqual(["placed_orders", "revenue_per_order"]);
    expect(DEFAULT_STRATEGY.levers.every((l) => l.scope.countries.every((c) => l.scope.constraintsByCountry[c]))).toBe(true);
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
