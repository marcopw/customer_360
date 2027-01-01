import { Mistral } from "@mistralai/mistralai";
import { CAPS, RUN_PLAN, type Provider } from "./shared";

const MODEL = process.env.MISTRAL_MODEL ?? "mistral-medium-latest";

type Msg = Parameters<Mistral["chat"]["complete"]>[0]["messages"][number];

/** Mistral (EU-hosted) through the official @mistralai/mistralai SDK. Key in MISTRAL_API_KEY. */
export const mistralProvider: Provider = {
  id: "mistral",
  label: "Mistral",
  vendor: "Mistral AI",
  model: MODEL,
  keyEnv: "MISTRAL_API_KEY",
  available: () => !!process.env.MISTRAL_API_KEY,
  async loop({ system, user, runTool, tool = RUN_PLAN, extraTools = [], mustCall, done }) {
    const client = new Mistral({ apiKey: process.env.MISTRAL_API_KEY });
    const tools = [tool, ...extraTools].map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters as unknown as Record<string, unknown> } }));
    const messages: Msg[] = [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
    const usage = { input: 0, output: 0 };
    for (let turn = 0; turn < CAPS.maxTurns; turn++) {
      const res = await client.chat.complete({ model: MODEL, maxTokens: CAPS.maxOutputTokens, temperature: 0, messages, tools, toolChoice: mustCall && turn === 0 ? "any" : "auto" });
      usage.input += res.usage?.promptTokens ?? 0;
      usage.output += res.usage?.completionTokens ?? 0;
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
};
