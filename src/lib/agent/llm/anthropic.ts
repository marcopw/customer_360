import Anthropic from "@anthropic-ai/sdk";
import { CAPS, RUN_PLAN, type Provider } from "./shared";

const MODEL = process.env.CLAUDE_MODEL ?? "claude-opus-5-5";

/** Claude through the official Anthropic SDK. The key stays in ANTHROPIC_API_KEY on the server. */
export const anthropicProvider: Provider = {
  id: "claude",
  label: "Claude",
  vendor: "Anthropic",
  model: MODEL,
  keyEnv: "ANTHROPIC_API_KEY",
  available: () => !!process.env.ANTHROPIC_API_KEY,
  async loop({ system, user, runTool, tool = RUN_PLAN, extraTools = [], done, onUsage, signal }) {
    const client = new Anthropic();
    const tools: Anthropic.Beta.BetaTool[] = [tool, ...extraTools].map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as unknown as Anthropic.Beta.BetaTool.InputSchema }));
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: user }];
    const usage = { input: 0, output: 0 };
    for (let turn = 0; turn < CAPS.maxTurns; turn++) {
      const response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: CAPS.maxOutputTokens,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
      }, { signal });
      usage.input += response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
      usage.output += response.usage.output_tokens;
      onUsage?.({ input: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0), output: response.usage.output_tokens, cached: response.usage.cache_read_input_tokens ?? 0 });
      if (response.stop_reason === "refusal") return { text: "", refused: true, turns: turn, usage };
      messages.push({ role: "assistant", content: response.content });
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (!toolUses.length || response.stop_reason !== "tool_use") {
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        return { text, turns: turn, usage };
      }
      messages.push({
        role: "user",
        content: await Promise.all(
          toolUses.map(async (tu) => {
            const content = await runTool(tu.input, tu.name);
            return { type: "tool_result" as const, tool_use_id: tu.id, content, is_error: content.startsWith("Invalid") };
          }),
        ),
      });
      if (done?.()) return { text: "", turns: turn + 1, usage };
    }
    return { text: "", turns: CAPS.maxTurns, usage };
  },
};
