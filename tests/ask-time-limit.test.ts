import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { maxDuration, POST } from "@/app/api/ask/route";
import { maxDuration as unverifiedMax, POST as askUnverified } from "@/app/api/ask/unverified/route";
import { MODEL_TIME_MS } from "@/lib/agent/llm";
import { runPipeline } from "@/lib/pipeline";
import { issueChallenge, LIMITS } from "@/lib/server/ai-guard";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const held = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ getAgentDb: () => held.db, getCatalog: async () => ({ tables: [] }), runConsoleQuery: vi.fn() }));
vi.mock("@/lib/server/question-log", () => ({ logQuestion: vi.fn() }));

let close = () => {};
beforeAll(async () => {
  const r = runPipeline();
  const agent = await openAgentDb(r.lite, r.orderFacts);
  held.db = agentDbFor(agent.con);
  close = agent.close;
}, 60_000);
afterAll(() => close());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Mistral's own SDK, on a network where the answer never comes. Only the time limit is shortened. */
async function askSlowMistral(post: (req: Request) => Promise<Response>) {
  vi.stubEnv("MISTRAL_API_KEY", "test");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const limit = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(100));
  const fetch = vi.fn((req: Request) => new Promise<Response>((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason))));
  vi.stubGlobal("fetch", fetch);
  const challenge = issueChallenge();
  await new Promise((r) => setTimeout(r, LIMITS.minHumanMs + 20));
  const res = await post(new Request("http://localhost/api/ask", { method: "POST", body: JSON.stringify({ question: "How many customers are in Rotterdam?", engine: "mistral", challenge }) }));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(limit).toHaveBeenCalledWith(MODEL_TIME_MS);
  return { status: res.status, body: await res.json() };
}

describe("a language model that takes too long (ADR 0049)", () => {
  it("leaves the server at least 5 seconds to answer without it", () => {
    for (const seconds of [maxDuration, unverifiedMax]) expect(seconds * 1000 - MODEL_TIME_MS).toBeGreaterThanOrEqual(5000);
  });
  it("is stopped, and the ontology parser answers instead", async () => {
    const { status, body } = await askSlowMistral(POST);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "answered", engine: "deterministic", notice: "Mistral took too long. Answered by the ontology parser instead." });
    expect(body.value).toBeGreaterThan(0);
  });
  it("is stopped for an unverified answer too, which then says so", async () => {
    const { status, body } = await askSlowMistral(askUnverified);
    expect(status).toBe(504);
    expect(body.error).toBe("Mistral took too long. Ask it again.");
  });
});
