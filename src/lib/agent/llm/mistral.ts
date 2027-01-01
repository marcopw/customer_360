import { createHash } from "node:crypto";
import { Mistral } from "@mistralai/mistralai";
import { CAPS, RUN_PLAN, type Provider } from "./shared";

/**
 * A fixed version, never a "-latest" alias: an alias can start to point to another model without notice (ADR 0049).
 * Change it only after `npm run evals:model` has measured the new one.
 */
export const PINNED_MODEL = "mistral-large-4";

/**
 * Large 4 always thinks before it answers, and by default as long as it can. On the live site that used up the whole
 * output limit without an answer, 20 seconds at a time (ADR 0050). Models not listed here get no setting.
 */
const REASONING: Record<string, "low"> = { "mistral-large-4": "low" };

type Msg = Parameters<Mistral["chat"]["complete"]>[0]["messages"][number];

/** Mistral (EU-hosted) through the official @mistralai/mistralai SDK. Key in MISTRAL_API_KEY. */
export const mistralWith = (model: string): Provider => ({
  id: "mistral",
  label: "Mistral",
  vendor: "Mistral AI",
  model,
  keyEnv: "MISTRAL_API_KEY",
  available: () => !!process.env.MISTRAL_API_KEY,
  async loop({ system, user, runTool, tool = RUN_PLAN, extraTools = [], mustCall, done, onUsage, signal }) {
    const client = new Mistral({ apiKey: process.env.MISTRAL_API_KEY });
    const tools = [tool, ...extraTools].map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters as unknown as Record<string, unknown> } }));
    const messages: Msg[] = [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
    const usage = { input: 0, output: 0 };
    // Requests with the same instructions share a key, so Mistral can reuse what it has read (ADR 0046).
    // The key is a hash of those instructions: no question, user or customer is in it.
    const promptCacheKey = `c360-${createHash("sha256").update(system).digest("hex").slice(0, 32)}`;
    for (let turn = 0; turn < CAPS.maxTurns; turn++) {
      const res = await client.chat.complete({ model, maxTokens: CAPS.maxOutputTokens, temperature: 0, messages, tools, toolChoice: mustCall && turn === 0 ? "any" : "auto", promptCacheKey, ...(REASONING[model] ? { reasoningEffort: REASONING[model] } : {}) }, signal && { fetchOptions: { signal } });
      usage.input += res.usage?.promptTokens ?? 0;
      usage.output += res.usage?.completionTokens ?? 0;
      onUsage?.({ input: res.usage?.promptTokens ?? 0, output: res.usage?.completionTokens ?? 0, cached: res.usage?.promptTokensDetails?.cachedTokens ?? 0 });
      const msg = res.choices?.[0]?.message;
      if (!msg) return { text: "", turns: turn, usage };
      const calls = msg.toolCalls ?? [];
      if (!calls.length) {
        const text = typeof msg.content === "string" ? msg.content : (msg.content ?? []).map((c) => ("text" in c ? c.text : "")).join("");
        return { text: text.trim(), turns: turn, usage };
      }
      messages.push({ role: "assistant", content: msg.content ?? "", toolCalls: calls });
      for (const call of calls) {
        let input: unknown = call.function.arguments;
        if (typeof input === "string") {
          try {
            input = JSON.parse(input);
          } catch {
            input = null;
          }
        }
        messages.push({ role: "tool", name: call.function.name, toolCallId: call.id, content: await runTool(input, call.function.name) });
      }
      if (done?.()) return { text: "", turns: turn + 1, usage };
    }
    return { text: "", turns: CAPS.maxTurns, usage };
  },
});

export const mistralProvider = mistralWith(process.env.MISTRAL_MODEL || PINNED_MODEL);
