import { afterEach, describe, expect, it, vi } from "vitest";
import { periodByLabel, periodGuide, periodWindows, resolvePeriod } from "@/lib/agent/calendar";
import { billableTokens, costUsd, metered } from "@/lib/agent/llm/meter";
import { mistralProvider, mistralWith, PINNED_MODEL } from "@/lib/agent/llm/mistral";
import { completePlan } from "@/lib/agent/llm/named-terms";
import { PlanSchema, type Provider } from "@/lib/agent/llm/shared";
import type { Plan } from "@/lib/agent/types";
import { validatePlan } from "@/lib/agent/validate";
import { V3 } from "@/lib/ontology/versions";

const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("@mistralai/mistralai", () => ({
  Mistral: class {
    chat = { complete };
  },
}));
afterEach(() => complete.mockReset());

const reply = { usage: { promptTokens: 1000, completionTokens: 20, promptTokensDetails: { cachedTokens: 900 } }, choices: [{ message: { role: "assistant", content: "ok" } }] };
const args = (system: string, user: string) => ({ system, user, runTool: async () => "" });

describe("what a question costs (ADR 0046)", () => {
  it("weighs cached tokens at a tenth and written tokens at five", () => {
    expect(billableTokens({ input: 1000, output: 20, cached: 900 })).toBe(100 + 90 + 100);
    expect(billableTokens({ input: 1000, output: 20 })).toBe(1100);
    // a provider that reports more cached than read can't make the question cheaper than free
    expect(billableTokens({ input: 10, output: 0, cached: 50 })).toBe(1);
  });
  it("counts every call, also when a later one fails", async () => {
    complete.mockResolvedValueOnce(reply).mockRejectedValueOnce(new Error("down"));
    const m = metered(mistralProvider);
    await m.provider.loop(args("rules", "a question about Anna"));
    await expect(m.provider.loop(args("rules", "another"))).rejects.toThrow("down");
    expect(m.usage).toEqual({ input: 1000, output: 20, cached: 900 });
    expect(m.billable()).toBe(250);
    expect(m.summary()).toMatch(/read 1,000 tokens, 900 of them from its cache, and wrote 20: about \$0\.0002/);
    expect(m.summary()).not.toMatch(/Anna/);
  });
  it("weighs a written token by the price of the model in use", () => {
    expect(billableTokens({ input: 1000, output: 100 }, "mistral-medium-3-5")).toBe(1500);
    expect(billableTokens({ input: 1000, output: 100 }, "mistral-large-4")).toBe(1300);
    expect(costUsd("mistral-large-4", { input: 1_000_000, output: 1_000_000, cached: 500_000 })).toBeCloseTo(0.35 + 0.035 + 2.1);
  });
  it("never runs on an alias that can move to another model", () => {
    expect(PINNED_MODEL).not.toMatch(/latest/);
    expect(costUsd(PINNED_MODEL, { input: 1, output: 0 })).toBeGreaterThan(0);
  });
  it("keeps Large 4 from thinking until its output limit is used up, and sends other models no such setting", async () => {
    complete.mockResolvedValue(reply);
    await mistralProvider.loop(args("rules", "one"));
    await mistralWith("mistral-medium-3-5").loop(args("rules", "one"));
    expect(complete.mock.calls.map(([x]) => x.reasoningEffort)).toEqual(["low", undefined]);
  });
  it("gives all calls of a question one time limit", async () => {
    complete.mockResolvedValue(reply);
    const { signal } = new AbortController();
    const m = metered(mistralProvider, signal);
    await m.provider.loop(args("rules", "one"));
    await m.provider.loop(args("rules", "two"));
    expect(complete.mock.calls.map(([, options]) => options.fetchOptions.signal)).toEqual([signal, signal]);
  });
  it("shows no price for a model it has none for", () => {
    expect(metered({ ...mistralProvider, model: "other" } as Provider).summary()).not.toMatch(/\$/);
  });
  it("gives Mistral one cache key per set of instructions, with nothing of the question in it", async () => {
    complete.mockResolvedValue(reply);
    await mistralProvider.loop(args("rules", "a question about Anna"));
    await mistralProvider.loop(args("rules", "something else"));
    await mistralProvider.loop(args("other rules", "something else"));
    const keys = complete.mock.calls.map(([x]) => x.promptCacheKey as string);
    expect(keys[0]).toMatch(/^c360-[0-9a-f]{32}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});

describe("periods as a rule instead of a list (ADR 0046)", () => {
  const guide = periodGuide().join("\n");
  const all = Object.values(periodWindows());
  it("names every single window and explains the pairs, in a fraction of the length", () => {
    for (const p of all.filter((x) => !/ (and|to) /.test(x.label) || x.label === "year to date")) expect(guide).toContain(p.label);
    expect(guide).toMatch(/march to may/);
    expect(guide.length).toBeLessThan(all.map((p) => `- ${p.label}: from ${p.from} to ${p.to}`).join("\n").length / 4);
  });
  it("fills in the dates of every label the calendar knows", () => {
    for (const p of all) {
      const sent = PlanSchema.parse({ intent: "aggregate", metric: "order_revenue", period: { label: p.label } });
      const done = completePlan(sent as Plan, V3);
      expect(done.period).toEqual(p);
      expect(validatePlan(done, V3)).toEqual([]);
    }
  });
  it("reads 'may' as the month in a plan, never in a question", () => {
    expect(periodByLabel("may")?.from).toBe("2026-05-01");
    expect(resolvePeriod("may")).toBeNull();
  });
  it("still rejects a period nobody agreed on, and a pair in the wrong order", () => {
    for (const label of ["last 45 days", "may to march"]) {
      const done = completePlan(PlanSchema.parse({ intent: "aggregate", metric: "order_revenue", period: { label } }) as Plan, V3);
      expect(validatePlan(done, V3)[0].message).toMatch(/not an agreed period/);
    }
  });
});
