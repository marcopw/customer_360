import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { metered } from "@/lib/agent/llm/meter";
import { mistralProvider } from "@/lib/agent/llm/mistral";
import { answerDeterministic } from "@/lib/agent/planner";
import type { Provider } from "@/lib/agent/llm/shared";
import type { DataRow } from "@/lib/agent/types";
import { V3 } from "@/lib/ontology/versions";
import { logQuestion, maskContact, questionLogOn, questionTrace, type QuestionRecord } from "@/lib/server/question-log";

const { after } = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock("next/server", () => ({ after }));

const rows: DataRow[] = Array.from({ length: 30 }, (_, i) => ({ id: `K-${String(i + 1).padStart(5, "0")}`, name: `Person${i}`, clv: 1000 - i, segment: "Loyal", emailConsent: true }));
const record = (p: Partial<QuestionRecord> = {}): QuestionRecord => ({ name: "ask", question: "How many customers do we have?", role: "steward", engine: "deterministic", startedAt: 1000, ...p });
const spansOf = (r: QuestionRecord) =>
  questionTrace(r, 2000).resourceSpans[0].scopeSpans[0].spans.map((s) => ({ ...s, attrs: Object.fromEntries(s.attributes.map((a) => [a.key, Object.values(a.value)[0]])) as Record<string, never> }));

const fetchMock = vi.fn();
beforeEach(() => vi.stubGlobal("fetch", fetchMock.mockResolvedValue({ ok: true })));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  after.mockReset();
});
const keys = () => {
  vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-test");
  vi.stubEnv("LANGFUSE_SECRET_KEY", "sk-test");
};

describe("keeping questions in Langfuse (ADR 0048)", () => {
  it("is off without both keys", () => {
    vi.stubEnv("LANGFUSE_SECRET_KEY", "");
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-test");
    expect(questionLogOn()).toBe(false);
    logQuestion(record());
    expect(after).not.toHaveBeenCalled();
  });
  it("sends after the response, to the EU region, and survives Langfuse being down", async () => {
    keys();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    logQuestion(record());
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRejectedValueOnce(new Error("down"));
    await expect(after.mock.calls[0][0]()).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://cloud.langfuse.com/api/public/otel/v1/traces");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from("pk-test:sk-test").toString("base64")}`);
    expect(quiet.mock.calls.flat().join(" ")).not.toMatch(/sk-test/);
    quiet.mockRestore();
  });
  it("never sends names or rows, whatever the role", async () => {
    const answer = await answerDeterministic("Show me the names of the top 5 customers by lifetime value", V3, rows, "steward");
    expect(JSON.stringify(answer)).toMatch(/Person0/);
    const sent = JSON.stringify(questionTrace(record({ answer }), 2000));
    expect(sent).not.toMatch(/Person\d/);
    expect(sent).toMatch(/lifetime_value/);
  });
  it("shows why a question was refused, and marks it", async () => {
    const answer = await answerDeterministic("What is our average shoe size?", V3, rows, "analyst");
    const [root] = spansOf(record({ question: "What is our average shoe size?", answer }));
    expect(root.attrs["langfuse.observation.level"]).toBe("WARNING");
    expect(root.attrs["langfuse.observation.output"]).toMatch(/notDefined.*size/);
    expect(spansOf(record({ failure: "timeout" }))[0].attrs["langfuse.observation.level"]).toBe("ERROR");
  });
  it("adds one generation per model call, with its tokens and cost", async () => {
    const fake: Provider = {
      ...mistralProvider,
      async loop({ onUsage }) {
        onUsage?.({ input: 1000, output: 20, cached: 900 });
        onUsage?.({ input: 1100, output: 10 });
        return { text: "ok", turns: 2, usage: { input: 2100, output: 30 } };
      },
    };
    const meter = metered(fake);
    await meter.provider.loop({ system: "s", user: "u", runTool: async () => "" });
    const [root, first, second] = spansOf(record({ meter, engine: "mistral" }));
    expect(second.parentSpanId).toBe(root.spanId);
    expect(JSON.parse(first.attrs["langfuse.observation.usage_details"])).toEqual({ input: 100, input_cached_tokens: 900, output: 20 });
    expect(JSON.parse(first.attrs["langfuse.observation.cost_details"]).total).toBeCloseTo((100 * 0.7 + 900 * 0.07 + 20 * 2.1) / 1e6, 8);
  });
  it("groups the questions of one open page, and accepts nothing but a random id", () => {
    const id = "3f0e6a52-5f0b-4c1e-9d55-0c8f6d1f7a10";
    expect(spansOf(record({ session: id }))[0].attrs["langfuse.session.id"]).toBe(id);
    for (const session of [undefined, 7, "jan@example.nl", `${id} jan`]) expect(spansOf(record({ session }))[0].attrs).not.toHaveProperty(["langfuse.session.id"]);
  });
  it("masks contact details and leaves figures, dates and ids alone", () => {
    expect(maskContact("is jan@example.nl or +31 6 1234 5678 or 06-12345678 at 1012 AB, NL91 ABNA 0417 1643 00?")).toBe("is [email] or [phone] or [phone] at [postcode], [iban]?");
    const plain = "K-00804 from 2026-10-01 to 2026-10-31, over 1000 euros, 0.0967741935, year = 2026 OR year = 2025 AND x > 05";
    expect(maskContact(plain)).toBe(plain);
  });
});
