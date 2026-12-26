/**
 * Golden expectations for headroom questions (issue #30, slice 2.2), computed in TypeScript from
 * the measure facts, independently of the agent's SQL. Mirrors the operator's rule: rate nodes
 * from the benchmark file, best peer country (or the named one), plan targets when no country is
 * named, euro = goal × (benchmark / value − 1) on the goal's product path; drivers overlap their part.
 */
import type { OrderFact } from "../profile/order-facts";
import type { BenchmarkFile } from "./benchmarks";
import { nodeValue, periodCounts } from "./measure";
import type { MeasureFact } from "./measures";
import type { StrategyModel } from "./types";

export function expectedHeadroomTop(facts: MeasureFact[], orders: OrderFact[], model: StrategyModel, file: BenchmarkFile, countries: { code: string; name: string }[], opts: { country: string; peer?: string; from: string; to: string; node?: string }): string {
  const v = (nodeId: string, country: string) => nodeValue(nodeId, periodCounts(facts, orders, opts.from, opts.to, country, undefined, model), model);
  const targets = opts.peer ? [opts.country, opts.peer] : [opts.country];
  const partsOfGoal = new Set<string>();
  const walk = (id: string) => {
    partsOfGoal.add(id);
    const n = model.nodes.find((x) => x.id === id);
    if (n?.formula?.op === "product") n.formula.children.forEach(walk);
  };
  walk(model.goal.nodeId);
  let best = { label: "none", euro: 0 };
  for (const country of targets) {
    const peer = opts.peer ? targets.find((t) => t !== country)! : null;
    const code = countries.find((c) => c.name === country)?.code ?? country;
    const goal = v(model.goal.nodeId, country);
    const bench = new Map<string, number>();
    for (const b of file.benchmarks) {
      const ids = b.kind === "internal_best" ? b.nodes : b.countries.includes(code) && !peer ? [b.nodeId] : [];
      for (const id of ids) {
        if (opts.node && id !== opts.node) continue;
        const value = b.kind === "internal_best" ? Math.max(...(peer ? [peer] : countries.map((c) => c.name).filter((n) => n !== country)).map((p) => v(id, p))) : b.value;
        bench.set(id, Math.max(bench.get(id) ?? -Infinity, value));
      }
    }
    for (const [id, b] of bench) {
      if (!partsOfGoal.has(id) && !opts.node) continue; // drivers overlap their part and never rank first, unless asked on their own
      const x = v(id, country);
      const euro = x > 0 && b > x ? goal * (b / x - 1) : 0;
      if (euro > best.euro) best = { label: model.nodes.find((n) => n.id === id)!.label, euro };
    }
  }
  return best.label;
}
