/**
 * Turns scored pairs into identity clusters with union-find, protected by guardrails that
 * refuse merges between clusters holding different dates of birth or incompatible first
 * names. These are the classic ways a household (same surname, same address) gets fused
 * into one "customer". Pure and isomorphic: the browser reruns it when the threshold moves.
 */
import { firstNamesConflict } from "./compare";

export interface GuardKeys {
  dob: string | null;
  first: string | null;
}

export interface CompactPair {
  a: number;
  b: number;
  w: number; // match weight in bits (log2 odds); probability = 1 / (1 + 2^-w)
}

export interface ClusterResult {
  clusterOf: Int32Array;
  clusterCount: number;
  mergesApplied: number;
  mergesBlocked: number;
}

export function clusterPairs(
  n: number,
  pairs: CompactPair[],
  threshold: number,
  guards: GuardKeys[],
  useGuardrails = true,
  /** Injected so the browser can run on pseudonymous name tokens instead of real names. */
  namesConflict: (a: string, b: string) => boolean = firstNamesConflict,
): ClusterResult {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const dobSets: (Set<string> | null)[] = guards.map((g) => (g.dob ? new Set([g.dob]) : null));
  const firstSets: (Set<string> | null)[] = guards.map((g) => (g.first ? new Set([g.first]) : null));
  const namesClash = (x: Set<string> | null, y: Set<string> | null) => {
    if (!x || !y) return false;
    for (const a of x) for (const b of y) if (!namesConflict(a, b)) return false;
    return true;
  };
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  let applied = 0;
  let blocked = 0;
  const sorted = [...pairs].sort((x, y) => y.w - x.w);
  for (const pr of sorted) {
    if (pr.w < threshold) break;
    const ra = find(pr.a);
    const rb = find(pr.b);
    if (ra === rb) continue;
    const da = dobSets[ra];
    const db = dobSets[rb];
    if (useGuardrails && ((da && db && ![...da].some((d) => db.has(d))) || namesClash(firstSets[ra], firstSets[rb]))) {
      blocked++;
      continue;
    }
    parent[rb] = ra;
    if (db) dobSets[ra] = da ? new Set([...da, ...db]) : db;
    const fa = firstSets[ra];
    const fb = firstSets[rb];
    if (fb) firstSets[ra] = fa ? new Set([...fa, ...fb]) : fb;
    applied++;
  }
  const clusterOf = new Int32Array(n);
  const ids = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!ids.has(r)) ids.set(r, ids.size);
    clusterOf[i] = ids.get(r)!;
  }
  return { clusterOf, clusterCount: ids.size, mergesApplied: applied, mergesBlocked: blocked };
}

export interface LinkageMetrics {
  threshold: number;
  precision: number;
  recall: number;
  f1: number;
  clusters: number;
  truePersons: number;
  overMerged: number; // clusters containing more than one real person
  underMerged: number; // real people split across more than one cluster
  mergesBlocked: number;
}

const c2 = (k: number) => (k * (k - 1)) / 2;

/** Pairwise precision/recall over all record pairs implied by the clustering. */
export function evaluateClusters(clusterOf: Int32Array, truth: (string | null)[], threshold: number, mergesBlocked = 0): LinkageMetrics {
  const cell = new Map<string, number>();
  const clusterSize = new Map<number, number>();
  const personSize = new Map<string, number>();
  const clusterPersons = new Map<number, Set<string>>();
  const personClusters = new Map<string, Set<number>>();
  for (let i = 0; i < clusterOf.length; i++) {
    const t = truth[i];
    if (!t) continue;
    const c = clusterOf[i];
    cell.set(`${c}|${t}`, (cell.get(`${c}|${t}`) ?? 0) + 1);
    clusterSize.set(c, (clusterSize.get(c) ?? 0) + 1);
    personSize.set(t, (personSize.get(t) ?? 0) + 1);
    (clusterPersons.get(c) ?? clusterPersons.set(c, new Set()).get(c)!).add(t);
    (personClusters.get(t) ?? personClusters.set(t, new Set()).get(t)!).add(c);
  }
  let tp = 0;
  for (const v of cell.values()) tp += c2(v);
  let predicted = 0;
  for (const v of clusterSize.values()) predicted += c2(v);
  let actual = 0;
  for (const v of personSize.values()) actual += c2(v);
  const precision = predicted ? tp / predicted : 1;
  const recall = actual ? tp / actual : 1;
  return {
    threshold,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    clusters: clusterSize.size,
    truePersons: personSize.size,
    overMerged: [...clusterPersons.values()].filter((s) => s.size > 1).length,
    underMerged: [...personClusters.values()].filter((s) => s.size > 1).length,
    mergesBlocked,
  };
}

/** Match-weight thresholds (bits). 0 bits = 50% probability, 10 bits ~ 99.9%. */
export const SWEEP_THRESHOLDS = [-6, -4, -2, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30];

export const weightToProb = (w: number) => 1 / (1 + Math.pow(2, -w));
