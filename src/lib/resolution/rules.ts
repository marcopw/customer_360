/**
 * Configurable match rules and manual steward decisions, applied on top of the trained
 * Fellegi-Sunter model. Pure and isomorphic: the browser re-scores and re-clusters all
 * candidate pairs whenever a rule or a decision changes.
 *
 *  - Fuzzy rules: which comparisons count towards the match weight, and the threshold.
 *  - Hard rules: an exact email or phone match links two records whatever the score.
 *  - Guardrails: never link clusters with different birth dates or clashing first names.
 *  - Manual decisions: split a record off its profile, or merge two profiles. A manual merge
 *    overrides the guardrails; a split overrides every rule and every merge.
 */

export interface MatchRules {
  threshold: number;
  hardEmail: boolean;
  hardPhone: boolean;
  /** Comparison id -> counts towards the fuzzy score. */
  use: Record<string, boolean>;
  guardDob: boolean;
  guardFirstName: boolean;
}

export const defaultRules = (threshold: number, comparisonIds: string[]): MatchRules => ({
  threshold,
  hardEmail: false,
  hardPhone: false,
  use: Object.fromEntries(comparisonIds.map((id) => [id, true])),
  guardDob: true,
  guardFirstName: true,
});

export interface ManualOps {
  /** Records split out of a profile: no record of `group` may share a profile with a record of `rest`. */
  splits: { group: number[]; rest: number[] }[];
  /** Pairs of record indices that must end up in one profile. */
  mustLink: [number, number][];
}

export const NO_MANUAL: ManualOps = { splits: [], mustLink: [] };

export type LinkKind = "score" | "hard_email" | "hard_phone" | "manual";

export interface ScoredPair {
  /** Index into the compact pairs array. */
  i: number;
  a: number;
  b: number;
  w: number;
  hard: "hard_email" | "hard_phone" | null;
}

/** Compact pair layout: [a, b, weightBits*100, truthSame, ...comparison levels]. Level -1 means missing. */
export function scorePairs(pairs: number[][], bayesFactors: number[][], priorBits: number, comparisonIds: string[], rules: MatchRules): ScoredPair[] {
  const emailIx = comparisonIds.indexOf("email");
  const phoneIx = comparisonIds.indexOf("phone");
  return pairs.map((p, i) => {
    let w = priorBits;
    for (let c = 0; c < comparisonIds.length; c++) {
      const lvl = p[4 + c];
      if (lvl >= 0 && rules.use[comparisonIds[c]] !== false) w += bayesFactors[c][lvl];
    }
    const hard = rules.hardEmail && emailIx >= 0 && p[4 + emailIx] === 0 ? "hard_email" : rules.hardPhone && phoneIx >= 0 && p[4 + phoneIx] === 0 ? "hard_phone" : null;
    return { i, a: p[0], b: p[1], w, hard };
  });
}

export interface Guards {
  dob: string | null;
  first: string | null;
}

export interface Edge {
  a: number;
  b: number;
  w: number;
  kind: LinkKind;
  pair: number | null;
}

export interface Resolution {
  clusterOf: Int32Array;
  clusterCount: number;
  /** The links that actually joined clusters, a spanning forest. */
  edges: Edge[];
  blocked: number;
}

export function resolve(n: number, scored: ScoredPair[], rules: MatchRules, guards: Guards[], namesConflict: (a: string, b: string) => boolean, manual: ManualOps): Resolution {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const dobSets: (Set<string> | null)[] = guards.map((g) => (g.dob ? new Set([g.dob]) : null));
  const firstSets: (Set<string> | null)[] = guards.map((g) => (g.first ? new Set([g.first]) : null));
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const namesClash = (x: Set<string> | null, y: Set<string> | null) => {
    if (!x || !y) return false;
    for (const a of x) for (const b of y) if (!namesConflict(a, b)) return false;
    return true;
  };
  // per split constraint, which roots hold a record of its group (1), of its rest (2), or both
  const side: Map<number, number>[] = manual.splits.map((sp) => {
    const m = new Map<number, number>();
    for (const i of sp.group) m.set(i, (m.get(i) ?? 0) | 1);
    for (const i of sp.rest) m.set(i, (m.get(i) ?? 0) | 2);
    return m;
  });
  const splitBlocks = (ra: number, rb: number) => side.some((m) => ((m.get(ra) ?? 0) | (m.get(rb) ?? 0)) === 3);
  const edges: Edge[] = [];
  let blocked = 0;
  const join = (a: number, b: number, w: number, kind: LinkKind, pair: number | null, guarded: boolean) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (splitBlocks(ra, rb)) return;
    const da = dobSets[ra];
    const db = dobSets[rb];
    if (guarded && ((rules.guardDob && da && db && ![...da].some((d) => db.has(d))) || (rules.guardFirstName && namesClash(firstSets[ra], firstSets[rb])))) {
      blocked++;
      return;
    }
    parent[rb] = ra;
    for (const m of side) {
      const v = (m.get(ra) ?? 0) | (m.get(rb) ?? 0);
      if (v) m.set(ra, v);
    }
    if (db) dobSets[ra] = da ? new Set([...da, ...db]) : db;
    const fb = firstSets[rb];
    if (fb) firstSets[ra] = firstSets[ra] ? new Set([...firstSets[ra]!, ...fb]) : fb;
    edges.push({ a, b, w, kind, pair });
  };

  // manual merges first: a steward's call outranks the model and the guardrails
  for (const [a, b] of manual.mustLink) join(a, b, Infinity, "manual", null, false);
  // then hard rules, then the fuzzy score, strongest evidence first
  const hard = scored.filter((s) => s.hard).sort((x, y) => y.w - x.w);
  const fuzzy = scored.filter((s) => !s.hard && s.w >= rules.threshold).sort((x, y) => y.w - x.w);
  for (const s of [...hard, ...fuzzy]) join(s.a, s.b, s.w, s.hard ?? "score", s.i, true);

  const clusterOf = new Int32Array(n);
  const ids = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!ids.has(r)) ids.set(r, ids.size);
    clusterOf[i] = ids.get(r)!;
  }
  return { clusterOf, clusterCount: ids.size, edges, blocked };
}

/** Plain-language summary of a rule set, for the audit trail. */
export function describeRules(r: MatchRules, labels: Record<string, string>): string {
  const off = Object.entries(r.use)
    .filter(([, v]) => !v)
    .map(([k]) => labels[k] ?? k);
  const hard = [r.hardEmail && "email", r.hardPhone && "phone"].filter(Boolean);
  const guards = [r.guardDob && "birth date", r.guardFirstName && "first name"].filter(Boolean);
  return [
    `threshold ${r.threshold} bits`,
    hard.length ? `hard match on ${hard.join(" and ")}` : "no hard rules",
    off.length ? `ignoring ${off.join(", ")}` : "all comparisons scored",
    guards.length ? `guardrails on ${guards.join(" and ")}` : "no guardrails",
  ].join("; ");
}
