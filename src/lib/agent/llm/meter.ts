/**
 * What one question costs (ADR 0046). A provider is wrapped for one request, so every call it makes
 * is counted, also when a later call fails.
 *
 * Tokens don't all cost the same. At Mistral and Anthropic a token read from the provider's cache
 * costs a tenth of a new one and a written token five times as much, so usage is counted in
 * "billable tokens": the number of new input tokens that would cost the same.
 */
import type { Provider, TokenUsage } from "./shared";

const CACHED_RATE = 0.1;
const OUTPUT_RATE = 5;

/** US dollars per million new input tokens, where known (docs.mistral.ai/models/pricing, 1 January 2027). */
const INPUT_PRICE_USD: Record<string, number> = { "mistral-medium-latest": 1.5 };

export const billableTokens = (u: TokenUsage): number => {
  const cached = Math.min(u.cached ?? 0, u.input);
  return Math.round(u.input - cached + cached * CACHED_RATE + u.output * OUTPUT_RATE);
};

export interface Meter {
  /** The same provider, with its calls counted. */
  provider: Provider;
  usage: Required<TokenUsage>;
  /** What the daily budget is charged. */
  billable: () => number;
  /** One line for the trace and the server log. It holds counts only, never the question. */
  summary: () => string;
}

export function metered(p: Provider): Meter {
  const usage = { input: 0, output: 0, cached: 0 };
  const provider: Provider = {
    ...p,
    loop: (args) =>
      p.loop({
        ...args,
        onUsage: (u) => {
          usage.input += u.input;
          usage.output += u.output;
          usage.cached += u.cached ?? 0;
        },
      }),
  };
  const billable = () => billableTokens(usage);
  const summary = () => {
    const n = (x: number) => x.toLocaleString("en-GB");
    const price = INPUT_PRICE_USD[p.model];
    return `${p.label} read ${n(usage.input)} tokens, ${n(usage.cached)} of them from its cache, and wrote ${n(usage.output)}${price === undefined ? "" : `: about $${((billable() * price) / 1_000_000).toFixed(4)}`}`;
  };
  return { provider, usage, billable, summary };
}
