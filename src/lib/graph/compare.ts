/**
 * Insights that follow from shared graph nodes (ADR 0051): how a customer compares with the others on
 * the same node, and which customers share the most product categories. No model is involved.
 */
import { CATEGORIES } from "../data/reference";
import { eur, num } from "../money";
import type { ProfileLite } from "../profile/types";

/** Below this many others a "typical" value says more about chance than about the group. */
export const MIN_PEERS = 10;

export interface BenchmarkRow {
  label: string;
  mine: string;
  typical: string;
  /** Where this customer stands, for example "more than 63%". */
  standing: string;
}

export interface Benchmark {
  /** Who the customer is compared with, or why there is no comparison. */
  note: string;
  rows: BenchmarkRow[];
}

export interface SimilarCustomer {
  id: string;
  name: string;
  /** Weight of the shared categories divided by the weight of all categories of both customers, 0 to 1. */
  score: number;
  /** Category ids both customers bought, rarest first. */
  sharedCategories: string[];
  /** Other nodes both customers connect to. They only break ties. */
  sharedNodes: { kind: "segment" | "city" | "tier"; label: string }[];
  segment: string;
  orders: number;
}

export const categoryLabel = (id: string) => CATEGORIES.find((c) => c.id === id)?.label ?? id;

export function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const METRICS: { label: string; of: (r: ProfileLite) => number | null; fmt: (x: number) => string; above: string; below: string }[] = [
  { label: "Orders", of: (r) => r.orders, fmt: (x) => num(x, 1), above: "more than", below: "fewer than" },
  { label: "Net revenue", of: (r) => r.revenue, fmt: (x) => eur(x), above: "more than", below: "less than" },
  { label: "Average order", of: (r) => (r.fulfilledOrders > 0 ? r.aov : null), fmt: (x) => eur(x), above: "higher than", below: "lower than" },
  { label: "Days since last order", of: (r) => r.recencyDays, fmt: (x) => num(x, 0), above: "longer than", below: "shorter than" },
];

/**
 * The customer's figures next to the median of the others in the group. Everyone compared has ordered, so
 * contacts who never bought don't pull the typical value down. `who` completes "the 267 other …".
 */
export function benchmark(me: ProfileLite, group: ProfileLite[], who: string): Benchmark {
  if (me.orders === 0) return { note: "No orders yet, so there is nothing to compare.", rows: [] };
  const peers = group.filter((r) => r.id !== me.id && r.orders > 0);
  if (peers.length < MIN_PEERS) return { note: `Only ${peers.length} other ${who} ordered, too few to compare.`, rows: [] };
  const rows: BenchmarkRow[] = [];
  for (const m of METRICS) {
    const mine = m.of(me);
    const others = peers.map(m.of).filter((x): x is number => x !== null);
    if (mine === null || others.length < MIN_PEERS) continue;
    const typical = median(others);
    // floor, so that nobody is "more than 100%" while someone is still ahead
    const share = (n: number) => `${Math.floor((n / others.length) * 100)}%`;
    const standing =
      mine > typical ? `${m.above} ${share(others.filter((x) => x < mine).length)}` : mine < typical ? `${m.below} ${share(others.filter((x) => x > mine).length)}` : "typical";
    rows.push({ label: m.label, mine: m.fmt(mine), typical: m.fmt(typical), standing });
  }
  return { note: `Compared with ${num(peers.length)} other ${who} who ordered. Typical is the median.`, rows };
}

/**
 * Customers who bought the same categories. A category few people buy weighs more: ln(1 + buyers / buyers of
 * that category). Equal scores are common (many people bought one category), so ties go to whoever shares the
 * most other nodes, then to the closest lifetime value.
 */
export function similarCustomers(me: ProfileLite, all: ProfileLite[], uses: { segment: boolean; city: boolean; tier: boolean }, limit = 3): SimilarCustomer[] {
  if (me.categories.length === 0) return [];
  const buyers = all.filter((r) => r.categories.length > 0);
  const count = new Map<string, number>();
  for (const r of buyers) for (const c of r.categories) count.set(c, (count.get(c) ?? 0) + 1);
  const weight = (c: string) => Math.log(1 + buyers.length / count.get(c)!);
  const sum = (cs: string[]) => cs.reduce((s, c) => s + weight(c), 0);
  const mine = new Set(me.categories);
  const myWeight = sum(me.categories);

  return buyers
    .filter((r) => r.id !== me.id && r.householdId !== me.householdId)
    .map((r) => {
      const shared = r.categories.filter((c) => mine.has(c)).sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
      const overlap = sum(shared);
      const sharedNodes: SimilarCustomer["sharedNodes"] = [];
      if (uses.segment && r.segment === me.segment) sharedNodes.push({ kind: "segment", label: r.segment });
      if (uses.city && r.city && r.city === me.city) sharedNodes.push({ kind: "city", label: r.city });
      if (uses.tier && r.loyaltyTier && r.loyaltyTier === me.loyaltyTier) sharedNodes.push({ kind: "tier", label: `${r.loyaltyTier} member` });
      // rounded, so that equal overlaps tie whatever order they were added up in
      const score = Math.round((overlap / (myWeight + sum(r.categories) - overlap)) * 1e6) / 1e6;
      return { r, score, shared, sharedNodes };
    })
    .filter((x) => x.shared.length > 0)
    .sort((a, b) => b.score - a.score || b.sharedNodes.length - a.sharedNodes.length || Math.abs(a.r.clv - me.clv) - Math.abs(b.r.clv - me.clv) || a.r.id.localeCompare(b.r.id))
    .slice(0, limit)
    .map(({ r, score, shared, sharedNodes }) => ({ id: r.id, name: r.name, score, sharedCategories: shared, sharedNodes, segment: r.segment, orders: r.orders }));
}
