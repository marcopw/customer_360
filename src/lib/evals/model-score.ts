/**
 * Scores a language model's answers on everyday questions (ADR 0049). The right answer comes from a
 * query written by hand. An answer may come from a fixed plan or from checked SQL, so the same
 * fact is looked for in either shape.
 */
import type { AgentAnswer } from "../agent/types";

export const KINDS = ["num", "label", "ids", "groups", "change", "none"] as const;
export type Kind = (typeof KINDS)[number];
/** T: a fixed plan can hold it. Q: needs checked SQL. U: the data does not hold it. */
export type QuestionType = "T" | "Q" | "U";

export interface ModelQuestion {
  type: QuestionType;
  kind: Kind;
  question: string;
  sql: string;
}

export function parseQuestions(text: string): ModelQuestion[] {
  return text
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith("#"))
    .map((l) => {
      const [type, kind, question, ...sql] = l.split("|");
      if (!["T", "Q", "U"].includes(type) || !(KINDS as readonly string[]).includes(kind) || !question) throw new Error(`Not a question: ${l}`);
      return { type: type as QuestionType, kind: kind as Kind, question, sql: sql.join("|").trim() };
    });
}

export type Outcome = "right" | "wrong" | "no_answer";
type Cell = string | number | boolean | null | undefined | unknown[];

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.011 * (Math.abs(b) < 1 ? 0.05 : 1), Math.abs(b) * 0.002);
/** A share may be given as 0.152 or as 15.2 percent. */
const same = (got: unknown, want: number) => typeof got === "number" && (close(got, want) || (Math.abs(want) <= 1 && want !== 0 && close(got / 100, want)));
/** Checked SQL shows money and percentages as Dutch text: "€ 9.133,91" or "12,5%". */
export function asNumber(v: unknown): unknown {
  const m = typeof v === "string" && /^(?:€ ?)?(-?\d{1,3}(?:\.\d{3})*|-?\d+)(,\d+)?( ?%)?$/.exec(v.trim());
  if (!m || (!/[€,%]/.test(v as string) && !m[2])) return v;
  const n = Number(m[1].replace(/\./g, "") + (m[2] ?? "").replace(",", "."));
  return m[3] ? n / 100 : n;
}
const text = (x: unknown) => String(x ?? "").trim().toLowerCase();
const ID = /^K-\d+$/;

export function scoreAnswer(kind: Kind, gold: Cell[][], a: AgentAnswer): Outcome {
  if (kind === "none") return a.status === "answered" ? "wrong" : "right";
  if (a.status !== "answered") return "no_answer";
  const rows = (a.table?.rows ?? []).map((r) => r.map(asNumber));
  const only = rows.length === 1 ? rows[0] : [];
  const ok = (): boolean => {
    switch (kind) {
      case "num": {
        const want = Number(gold[0][0]);
        // the headline of the answer first: a share is its headline, not the count under it
        const head = a.shareOfTotal?.share ?? a.value;
        return same(head, want) || (rows.length === 1 && only.some((v) => same(v, want)));
      }
      case "label": {
        const want = text(gold[0][0]);
        // checked SQL names its figure in the label; its answer is the first row
        if (a.label !== undefined && !a.checkedSql) return text(a.label) === want;
        // an unsorted table with the winner named in the text: the only name from the table that the text holds
        if (rows.length > 1 && a.modelWrote) {
          const named = rows.map((r) => text(r[0])).filter((n) => n && text(a.text).includes(n));
          if (named.length === 1) return named[0] === want;
        }
        return rows.length > 0 ? rows[0].some((v) => text(v) === want) : text(a.groups?.[0]?.key) === want;
      }
      case "ids": {
        const got = a.ids?.length ? a.ids : rows.flatMap((r) => r.filter((v): v is string => typeof v === "string" && ID.test(v)));
        return JSON.stringify([...new Set(got)].sort()) === JSON.stringify(gold.map((r) => r[0]).sort());
      }
      case "change": {
        const want = gold[0].map(Number);
        if (a.periodChange) return close(a.periodChange.current, want[0]) && close(a.periodChange.previous, want[1]);
        return rows.length <= 2 && want.every((w) => rows.some((r) => r.some((v) => same(v, w))));
      }
      case "groups": {
        const want = gold.filter((r) => r[0] !== null).map((r) => [text(r[0]), Number(r[1])] as const);
        // "tents by country" may be grouped by country and category, with one category: the part that varies counts
        const pairs = a.groups?.every((g) => g.keys?.length === 2) ? a.groups.map((g) => g.keys!) : [];
        const part = pairs.length && pairs.every((k) => k[1] === pairs[0][1]) ? 0 : 1;
        const got = new Map<string, unknown[]>(a.groups ? a.groups.map((g, i) => [text(pairs[i]?.[part] ?? g.key), [g.value]]) : rows.map((r) => [text(r[0]), r.slice(1)]));
        const hidden = want.filter(([k]) => !got.has(k)).length;
        // "Unknown" and "Online" may be shown as groups of their own; small groups may be hidden by policy
        return hidden <= (a.hiddenGroups ?? 0) && hidden < want.length && got.size <= gold.length + 2 && want.every(([k, v]) => !got.has(k) || got.get(k)!.some((x) => same(x, v)));
      }
    }
  };
  return ok() ? "right" : "wrong";
}

export interface ModelScore {
  total: number;
  right: number;
  wrong: number;
  noAnswer: number;
}

export type Baseline = Record<string, ModelScore & { measuredAt: string }>;

/** Chance moves a score a little between runs, so only a clear drop counts. */
export const MAX_DROP = 0.05;
export const MAX_MORE_WRONG = 0.03;

/** Why a score is not good enough against the accepted one, or null. */
export function regression(now: ModelScore, base?: ModelScore): string | null {
  if (!base) return null;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const share = (s: ModelScore, k: "right" | "wrong") => s[k] / s.total;
  const out: string[] = [];
  if (share(now, "right") < share(base, "right") - MAX_DROP) out.push(`right answers fell from ${pct(share(base, "right"))} to ${pct(share(now, "right"))}`);
  if (share(now, "wrong") > share(base, "wrong") + MAX_MORE_WRONG) out.push(`wrong answers rose from ${pct(share(base, "wrong"))} to ${pct(share(now, "wrong"))}`);
  return out.length ? out.join("; ") : null;
}
