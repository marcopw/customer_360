/**
 * What one question costs (ADR 0046). A provider is wrapped for one request, so every call it makes
 * is counted, also when a later call fails.
 *
 * Tokens don't all cost the same: one read from the provider's cache is cheaper than a new one, and a
 * written one dearer. Usage is counted in "billable tokens": the number of new input tokens that
 * would cost the same at that model.
 */
import type { Provider, TokenUsage } from "./shared";

interface Price {
  input: number;
  cached: number;
  output: number;
}

/** US dollars per million tokens (docs.mistral.ai/inference/pricing, 1 January 2027). */
const PRICES_USD: Record<string, Price> = {
  "mistral-medium-3-5": { input: 1.5, cached: 0.15, output: 7.5 },
  "mistral-large-4": { input: 0.7, cached: 0.07, output: 2.1 },
};
/** Weights for a model without a known price: what most models charge, relative to a new input token. */
const USUAL: Price = { input: 1, cached: 0.1, output: 5 };

export const billableTokens = (u: TokenUsage, model = ""): number => {
  const p = PRICES_USD[model] ?? USUAL;
  const cached = Math.min(u.cached ?? 0, u.input);
  return Math.round(u.input - cached + (cached * p.cached + u.output * p.output) / p.input);
};

/** One model call: what it used, and when. The time includes running the tool the call before it asked for. */
export interface MeteredCall extends Required<TokenUsage> {
  startedAt: number;
  endedAt: number;
}

/** What tokens cost in US dollars, where the model's price is known. */
export const costUsd = (model: string, u: TokenUsage): number | undefined => {
  const price = PRICES_USD[model];
  return price && (billableTokens(u, model) * price.input) / 1_000_000;
};

export interface Meter {
  /** The same provider, with its calls counted. */
  provider: Provider;
  usage: Required<TokenUsage>;
  calls: MeteredCall[];
  /** What the daily budget is charged. */
  billable: () => number;
  /** One line for the trace and the server log. It holds counts only, never the question. */
  summary: () => string;
}

/**
 * How long the language model may work on one question on the site. The server stops a request after 60 seconds
 * (`maxDuration`) and the visitor would get nothing, so this leaves time for the ontology parser to answer instead.
 */
export const MODEL_TIME_MS = 50_000;

/** With a signal, every call of this question stops when it fires, so the calls share one time limit. */
export function metered(p: Provider, signal?: AbortSignal): Meter {
  const usage = { input: 0, output: 0, cached: 0 };
  const calls: MeteredCall[] = [];
  const provider: Provider = {
    ...p,
    loop: (args) => {
      let startedAt = Date.now();
      return p.loop({
        ...args,
        signal,
        onUsage: (u) => {
          const endedAt = Date.now();
          calls.push({ input: u.input, output: u.output, cached: u.cached ?? 0, startedAt, endedAt });
          startedAt = endedAt;
          usage.input += u.input;
          usage.output += u.output;
          usage.cached += u.cached ?? 0;
        },
      });
    },
  };
  const billable = () => billableTokens(usage, p.model);
  const summary = () => {
    const n = (x: number) => x.toLocaleString("en-GB");
    const cost = costUsd(p.model, usage);
    return `${p.label} read ${n(usage.input)} tokens, ${n(usage.cached)} of them from its cache, and wrote ${n(usage.output)}${cost === undefined ? "" : `: about $${cost.toFixed(4)}`}`;
  };
  return { provider, usage, calls, billable, summary };
}
