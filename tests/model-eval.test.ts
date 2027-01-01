import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isStrategyQuestion } from "@/lib/agent/planner";
import type { AgentAnswer } from "@/lib/agent/types";
import { asNumber, parseQuestions, regression, scoreAnswer } from "@/lib/evals/model-score";
import { probeProblems, usageFrom, usageProblems } from "@/lib/monitoring/live-check";

const answer = (a: Partial<AgentAnswer>) => ({ status: "answered", text: "", policies: [], citations: [], trace: [], confidence: 1, engine: "mistral", role: "analyst", ...a }) as AgentAnswer;
const table = (...rows: (string | number | null)[][]) => answer({ table: { columns: [], rows }, checkedSql: {} as AgentAnswer["checkedSql"], label: "the name of a figure" });

describe("scoring a real model (ADR 0049)", () => {
  const questions = parseQuestions(readFileSync("evals/model-questions.psv", "utf8"));
  it("has questions with an answer key that go to the model", () => {
    expect(questions.length).toBeGreaterThan(100);
    expect(new Set(questions.map((q) => q.question)).size).toBe(questions.length);
    for (const q of questions) {
      expect(!!q.sql, q.question).toBe(q.kind !== "none");
      expect(isStrategyQuestion(q.question), q.question).toBe(false);
    }
  });
  it("tells right, wrong and missing apart", () => {
    expect(scoreAnswer("num", [[325]], answer({ value: 325 }))).toBe("right");
    expect(scoreAnswer("num", [[325]], answer({ value: 326 }))).toBe("wrong");
    expect(scoreAnswer("num", [[325]], answer({ status: "abstained" }))).toBe("no_answer");
    expect(scoreAnswer("none", [], answer({ status: "abstained" }))).toBe("right");
    expect(scoreAnswer("none", [], answer({ value: 0 }))).toBe("wrong");
  });
  it("judges a share on the share, not on the count under it", () => {
    const a = answer({ value: 176, shareOfTotal: { value: 176, total: 1643, share: 0.1071 } });
    expect(scoreAnswer("num", [[0.1071]], a)).toBe("right");
    expect(scoreAnswer("num", [[176]], a)).toBe("wrong");
    expect(scoreAnswer("num", [[0.152]], answer({ value: 15.2 }))).toBe("right");
  });
  it("finds the same fact in a checked SQL table", () => {
    expect(scoreAnswer("label", [["Gent"]], table(["Gent", 12]))).toBe("right");
    expect(scoreAnswer("label", [["Gent"]], table(["Leuven", 14], ["Gent", 12]))).toBe("wrong");
    expect(scoreAnswer("ids", [["K-00002"], ["K-00001"]], table(["K-00001", 5], ["K-00002", 4]))).toBe("right");
    expect(scoreAnswer("ids", [["K-00002"]], table(["K-00001", 5], ["K-00002", 4]))).toBe("wrong");
    expect(scoreAnswer("groups", [["web", 5], ["store", 3]], table(["web", 5], ["store", 3]))).toBe("right");
    expect(scoreAnswer("groups", [["web", 5], ["store", 3]], table(["web", 5]))).toBe("wrong");
    expect(scoreAnswer("change", [[10, 8]], table([10, 8]))).toBe("right");
    expect(scoreAnswer("change", [[10, 8]], table([10, 9]))).toBe("wrong");
  });
  it("reads money and percentages as checked SQL shows them, and leaves dates and ids alone", () => {
    expect([asNumber("€ 9.133,91"), asNumber("12,5%"), asNumber("€ 46"), asNumber(7)]).toEqual([9133.91, 0.125, 46, 7]);
    expect([asNumber("2026-09"), asNumber("K-00042"), asNumber("2026"), asNumber("Gent")]).toEqual(["2026-09", "K-00042", "2026", "Gent"]);
    expect(scoreAnswer("change", [[13940.16, 9133.91]], table(["2026-09", "€ 9.133,91", 46], ["2026-10", "€ 13.940,16", 83]))).toBe("right");
  });
  it("reads a winner from the text when the table is not sorted, and a second grouping with one value", () => {
    const t = { ...table(["Gent", 1], ["Brussel", 5]), modelWrote: true };
    expect(scoreAnswer("label", [["Brussel"]], { ...t, text: "Brussel has the most." })).toBe("right");
    expect(scoreAnswer("label", [["Gent"]], { ...t, text: "Brussel has the most." })).toBe("wrong");
    const groups = [{ key: "Belgium · tents", keys: ["Belgium", "tents"], value: 5 }, { key: "Germany · tents", keys: ["Germany", "tents"], value: 3 }];
    expect(scoreAnswer("groups", [["Belgium", 5], ["Germany", 3]], answer({ groups }))).toBe("right");
  });
  it("accepts groups that the minimum group size hides, and no others", () => {
    const groups = [{ key: "web", value: 5 }];
    expect(scoreAnswer("groups", [["web", 5], ["store", 3]], answer({ groups, hiddenGroups: 1 }))).toBe("right");
    expect(scoreAnswer("groups", [["web", 5], ["store", 3]], answer({ groups }))).toBe("wrong");
  });
  it("fails on a clear drop only", () => {
    const base = { total: 100, right: 80, wrong: 4, noAnswer: 16 };
    expect(regression({ ...base, right: 10 })).toBeNull();
    expect(regression({ ...base, right: 76 }, base)).toBeNull();
    expect(regression({ ...base, right: 74 }, base)).toMatch(/fell from 80.0% to 74.0%/);
    expect(regression({ ...base, wrong: 8 }, base)).toMatch(/rose from 4.0% to 8.0%/);
  });
});

describe("the daily check of the live site (ADR 0049)", () => {
  const ok = { expectedModel: "m-1", liveModel: "m-1", mistral: { status: "answered", engine: "mistral", value: 5 }, parser: { status: "answered", engine: "deterministic", value: 5 } };
  it("is quiet when all is well, also when Mistral was not asked", () => {
    expect(probeProblems(ok)).toEqual([]);
    expect(probeProblems({ ...ok, mistral: undefined })).toEqual([]);
  });
  it("never spends money by itself: no workflow that holds the Mistral key or asks Mistral starts without a person", () => {
    for (const f of readdirSync(".github/workflows")) {
      const text = readFileSync(`.github/workflows/${f}`, "utf8");
      if (/MISTRAL_API_KEY|ANTHROPIC_API_KEY|evals:model/.test(text)) expect(text.slice(0, text.indexOf("jobs:")), f).not.toMatch(/^ {2}(schedule|push|pull_request\w*|workflow_run|issues|issue_comment):/m);
      if (/ASK_MISTRAL/.test(text)) expect(text).toContain("ASK_MISTRAL: ${{ github.event_name == 'workflow_dispatch' && inputs.ask_mistral }}");
    }
  });
  it("sees a silent fallback, another model and another answer", () => {
    expect(probeProblems({ ...ok, mistral: { status: "answered", engine: "deterministic", value: 5, notice: "Mistral could not be reached." } })).toEqual(["Mistral did not answer: Mistral could not be reached."]);
    expect(probeProblems({ ...ok, liveModel: "m-latest" })[0]).toMatch(/MISTRAL_MODEL/);
    expect(probeProblems({ ...ok, mistral: { ...ok.mistral, value: 6 } })[0]).toMatch(/disagree/);
  });
  it("counts questions once and their cost from the model calls", () => {
    const u = usageFrom([
      { name: "ask", level: "DEFAULT", count_count: "10", sum_totalCost: 0 },
      { name: "ask", level: "ERROR", count_count: 3, sum_totalCost: null },
      { name: "model call 1", level: "DEFAULT", count_count: 13, sum_totalCost: 1.2 },
    ]);
    expect(u).toEqual({ asked: 13, failed: 3, usd: 1.2 });
    expect(usageProblems(u)).toHaveLength(2);
    expect(usageProblems({ asked: 10, failed: 2, usd: 0.9 })).toEqual([]);
    expect(() => usageFrom([{ something: 1 }])).toThrow(/shape/);
  });
});
