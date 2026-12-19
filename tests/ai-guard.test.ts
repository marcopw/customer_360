import { afterEach, describe, expect, it, vi } from "vitest";
import { answerWithProvider, CAPS } from "@/lib/agent/llm";
import type { Provider } from "@/lib/agent/llm/shared";
import type { DataRow } from "@/lib/agent/types";
import { V3 } from "@/lib/ontology/versions";
import { issueChallenge, LIMITS, reserve, verifyRequest } from "@/lib/server/ai-guard";

const req = (origin = "http://localhost:3000") => new Request("http://localhost:3000/api/ask", { method: "POST", headers: { origin, host: "localhost:3000" } });

afterEach(() => vi.useRealTimers());

describe("bot check", () => {
  it("accepts a signed challenge after a human pause", async () => {
    vi.useFakeTimers();
    const c = issueChallenge();
    vi.advanceTimersByTime(LIMITS.minHumanMs + 10);
    expect(verifyRequest(req(), { challenge: c })).toBeNull();
  });
  it("rejects instant, forged, cross-origin and honeypot requests", async () => {
    vi.useFakeTimers();
    const c = issueChallenge();
    expect(verifyRequest(req(), { challenge: c })).toMatch(/faster/);
    vi.advanceTimersByTime(LIMITS.minHumanMs + 10);
    expect(verifyRequest(req(), { challenge: c.slice(0, -2) + "xx" })).toMatch(/failed/);
    expect(verifyRequest(req("https://evil.example"), { challenge: c })).toMatch(/this site/);
    expect(verifyRequest(req(), { challenge: c, website: "spam" })).toMatch(/Bot/);
  });
});

describe("global daily budget", () => {
  it("stops at the limit without knowing who asked", async () => {
    const slots = [];
    for (let i = 0; i < LIMITS.concurrent; i++) {
      const s = reserve();
      expect(s.ok).toBe(true);
      slots.push(s);
    }
    const busy = reserve();
    expect(busy.ok).toBe(false);
    for (const s of slots) if (s.ok) s.release(10);
  });
});

describe("provider-neutral agent loop", () => {
  const rows: DataRow[] = Array.from({ length: 60 }, (_, i) => ({ id: `K-${String(i + 1).padStart(5, "0")}`, name: `P ${i}`, clv: 1000 - i, segment: "Loyal", emailConsent: true }));
  const fake: Provider = {
    id: "mistral",
    label: "Fake",
    vendor: "Test",
    model: "fake-1",
    keyEnv: "NONE",
    available: () => true,
    async loop({ runTool }) {
      const bad = await runTool({ intent: "rank", rank: { property: "lifetime_value", order: "desc", limit: 500 } });
      expect(bad).toMatch(/Invalid plan/);
      await runTool({ intent: "rank", rank: { property: "lifetime_value", order: "desc", limit: 25 } });
      return { text: "Here are the top customers.", turns: 2, usage: { input: 100, output: 20 } };
    },
  };
  it("caps plans at 25 customers and keeps citations and the model", async () => {
    const a = await answerWithProvider(fake, "top customers by lifetime value", V3, rows, "analyst");
    expect(a.status).toBe("answered");
    expect(a.model).toBe("fake-1");
    expect(a.table!.rows.length).toBeLessThanOrEqual(CAPS.maxCustomers);
    expect(a.citations.some((c) => c.id === "lifetime_value")).toBe(true);
  });
});
