/**
 * Probabilistic record linkage (Fellegi-Sunter).
 *  - Blocking rules generate candidate pairs cheaply.
 *  - u-probabilities come from random record pairs (almost all non-matches).
 *  - m-probabilities and the prior are learned with expectation-maximisation on candidates,
 *    so the model is trained without labels. Ground truth is used only to evaluate it.
 */
import { Rng } from "../data/random";
import { COMPARISONS, canonicalFirstName, comparisonVector } from "./compare";
import { postcodeArea, soundex, surnameKey } from "./normalize";
import type { IdentityRecord } from "./records";

export interface BlockingRule {
  id: string;
  label: string;
  key: (r: IdentityRecord) => string | null;
}

export const BLOCKING_RULES: BlockingRule[] = [
  { id: "email", label: "Same canonical email", key: (r) => r.emailCanon },
  { id: "phone", label: "Same phone", key: (r) => r.phone },
  {
    id: "lastname_postcode",
    label: "Last name sounds alike (particles ignored) + same postcode area",
    key: (r) => (r.lastName && r.postcode ? `${soundex(surnameKey(r.lastName))}|${postcodeArea(r.postcode)}` : null),
  },
  {
    id: "firstname_dob",
    label: "Same first name (nickname-aware) + date of birth",
    key: (r) => (r.firstName && r.dob ? `${canonicalFirstName(r.firstName)}|${r.dob}` : null),
  },
  {
    id: "mailbox_firstname",
    label: "Same mailbox name + first initial",
    key: (r) => (r.email && r.firstName ? `${r.email.split("@")[0]}|${canonicalFirstName(r.firstName)?.[0]}` : null),
  },
];

export interface ModelParams {
  prior: number; // P(match) among candidate pairs
  m: number[][]; // [comparison][level]
  u: number[][];
  /** log2(m/u) per comparison level, the evidence each level contributes. */
  bayesFactors: number[][];
  iterations: number;
  candidatePairs: number;
  randomPairsForU: number;
}

export interface ScoredPair {
  a: number; // record index
  b: number;
  vector: number[];
  weight: number; // log2 odds
  prob: number;
  rules: string[];
}

export function generateCandidates(records: IdentityRecord[]): Map<string, { a: number; b: number; rules: Set<string> }> {
  const pairs = new Map<string, { a: number; b: number; rules: Set<string> }>();
  for (const rule of BLOCKING_RULES) {
    const blocks = new Map<string, number[]>();
    records.forEach((r, i) => {
      const k = rule.key(r);
      if (!k) return;
      const list = blocks.get(k) ?? [];
      list.push(i);
      blocks.set(k, list);
    });
    for (const idx of blocks.values()) {
      if (idx.length > 40) continue; // guard against giant blocks (e.g. shared placeholder values)
      for (let x = 0; x < idx.length; x++)
        for (let y = x + 1; y < idx.length; y++) {
          const a = Math.min(idx[x], idx[y]);
          const b = Math.max(idx[x], idx[y]);
          const key = `${a}|${b}`;
          const p = pairs.get(key) ?? { a, b, rules: new Set<string>() };
          p.rules.add(rule.id);
          pairs.set(key, p);
        }
    }
  }
  return pairs;
}

function estimateU(records: IdentityRecord[], samples: number, seed: number): number[][] {
  const rng = new Rng(seed);
  const counts = COMPARISONS.map((c) => new Array(c.levels.length).fill(1)); // Laplace smoothing
  for (let s = 0; s < samples; s++) {
    const a = rng.int(0, records.length - 1);
    const b = rng.int(0, records.length - 1);
    if (a === b) continue;
    const v = comparisonVector(records[a], records[b]);
    v.forEach((lvl, c) => lvl >= 0 && counts[c][lvl]++);
  }
  return counts.map((row) => {
    const t = row.reduce((s, x) => s + x, 0);
    return row.map((x) => x / t);
  });
}

function initialM(): number[][] {
  // Weakly informative start: most mass on the agreeing levels.
  return COMPARISONS.map((c) => {
    const n = c.levels.length;
    const row = c.levels.map((_, i) => (i === n - 1 ? 0.05 : 0.95 / (n - 1)));
    row[0] += 0.3;
    const t = row.reduce((s, x) => s + x, 0);
    return row.map((x) => x / t);
  });
}

/** EM over a subset of pairs, ignoring the comparisons used to select that subset. */
function emSession(vectors: number[][], u: number[][], ignore: Set<number>, iterations: number): { m: number[][]; prior: number } {
  let m = initialM();
  let prior = 0.5;
  for (let it = 0; it < iterations; it++) {
    const mCounts = COMPARISONS.map((c) => new Array(c.levels.length).fill(0.5));
    let pSum = 0;
    for (const v of vectors) {
      let logRatio = Math.log(prior / (1 - prior));
      v.forEach((lvl, c) => {
        if (lvl >= 0 && !ignore.has(c)) logRatio += Math.log(m[c][lvl] / u[c][lvl]);
      });
      const p = 1 / (1 + Math.exp(-logRatio));
      pSum += p;
      v.forEach((lvl, c) => lvl >= 0 && (mCounts[c][lvl] += p));
    }
    prior = Math.min(0.999, Math.max(0.001, pSum / vectors.length));
    m = mCounts.map((row) => {
      const t = row.reduce((s, x) => s + x, 0);
      return row.map((x) => x / t);
    });
  }
  return { m, prior };
}

/**
 * Training follows Splink's approach: u from random pairs; m from EM "sessions", each run on
 * pairs selected by one strong identifier, with that identifier left out of its own estimate
 * (otherwise the selection rule leaks into the evidence and EM collapses). The prior is then
 * fitted on all candidate pairs with m and u held fixed.
 */
export function trainModel(records: IdentityRecord[], vectors: number[][], opts = { iterations: 20, uSamples: 300_000, seed: 7 }): ModelParams {
  const u = estimateU(records, opts.uSamples, opts.seed);
  const idx = (id: string) => COMPARISONS.findIndex((c) => c.id === id);
  const EMAIL = idx("email");
  const PHONE = idx("phone");
  const sessions = [
    { select: (v: number[]) => v[EMAIL] === 0, ignore: new Set([EMAIL]) },
    { select: (v: number[]) => v[PHONE] === 0, ignore: new Set([PHONE]) },
  ];
  const estimates = sessions.map((s) => emSession(vectors.filter(s.select), u, s.ignore, opts.iterations));
  const m = COMPARISONS.map((c, ci) => {
    const contributing = estimates.filter((_, si) => !sessions[si].ignore.has(ci));
    return c.levels.map((_, li) => contributing.reduce((sum, e) => sum + e.m[ci][li], 0) / contributing.length);
  });
  // fit the prior on all candidates with m, u fixed
  let prior = 0.5;
  for (let it = 0; it < opts.iterations; it++) {
    let pSum = 0;
    for (const v of vectors) {
      let lr = Math.log(prior / (1 - prior));
      v.forEach((lvl, c) => lvl >= 0 && (lr += Math.log(m[c][lvl] / u[c][lvl])));
      pSum += 1 / (1 + Math.exp(-lr));
    }
    prior = Math.min(0.999, Math.max(0.001, pSum / vectors.length));
  }
  const bayesFactors = m.map((row, c) => row.map((mv, l) => Math.log2(mv / u[c][l])));
  return { prior, m, u, bayesFactors, iterations: opts.iterations, candidatePairs: vectors.length, randomPairsForU: opts.uSamples };
}

export function scoreVector(params: ModelParams, v: number[]): { weight: number; prob: number } {
  let w = Math.log2(params.prior / (1 - params.prior));
  v.forEach((lvl, c) => {
    if (lvl >= 0) w += params.bayesFactors[c][lvl];
  });
  return { weight: w, prob: 1 / (1 + Math.pow(2, -w)) };
}

export function runLinkage(records: IdentityRecord[]): { params: ModelParams; pairs: ScoredPair[] } {
  const cand = [...generateCandidates(records).values()];
  const vectors = cand.map((p) => comparisonVector(records[p.a], records[p.b]));
  const params = trainModel(records, vectors);
  const pairs = cand.map((p, i) => {
    const { weight, prob } = scoreVector(params, vectors[i]);
    return { a: p.a, b: p.b, vector: vectors[i], weight, prob, rules: [...p.rules] };
  });
  pairs.sort((x, y) => y.weight - x.weight);
  return { params, pairs };
}
