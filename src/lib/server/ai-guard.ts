/**
 * Free, limited use of the language-model engines on a public demo, without tracking anyone.
 *
 * - One global daily budget (requests and tokens) shared by all visitors. Tokens are weighed by
 *   what they cost: one from the provider's cache counts for a tenth, a written one for three
 *   to five, by model (see agent/llm/meter.ts). No IP addresses,
 *   cookies or visitor ids are stored, so nobody is profiled. When the budget is spent,
 *   questions are answered by the deterministic engine until midnight UTC.
 * - A light bot check: the page fetches a signed, timestamped challenge and must send it
 *   back no sooner than a human could type, plus a same-origin check and a honeypot field.
 * - At most a few model calls run at once.
 * - The hard stop is the spend limit set at each provider's console; this guard keeps a
 *   single instance well inside it. On serverless hosting each instance counts on its own,
 *   so the provider limit is the true global cap.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const int = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);
export const LIMITS = {
  requestsPerDay: int(process.env.AI_DAILY_REQUESTS, 150),
  tokensPerDay: int(process.env.AI_DAILY_TOKENS, 600_000),
  concurrent: int(process.env.AI_MAX_CONCURRENT, 3),
  minHumanMs: 1500,
  challengeTtlMs: 2 * 60 * 60 * 1000,
};

const state = { day: "", requests: 0, tokens: 0, inFlight: 0 };
const today = () => new Date().toISOString().slice(0, 10);
function roll() {
  if (state.day !== today()) Object.assign(state, { day: today(), requests: 0, tokens: 0 });
}

export function budgetStatus() {
  roll();
  return {
    requestsLeft: Math.max(0, LIMITS.requestsPerDay - state.requests),
    requestsPerDay: LIMITS.requestsPerDay,
    tokensLeft: Math.max(0, LIMITS.tokensPerDay - state.tokens),
    resetsAt: new Date(Date.parse(`${today()}T00:00:00Z`) + 86_400_000).toISOString(),
  };
}

/** Reserves one request, or says why not. Call release() when the call ends. */
export function reserve(): { ok: true; release: (tokens: number) => void } | { ok: false; reason: string } {
  roll();
  if (state.requests >= LIMITS.requestsPerDay || state.tokens >= LIMITS.tokensPerDay)
    return { ok: false, reason: "Today's free AI budget for this demo is used up. Answered by the ontology parser instead; the budget resets at midnight UTC." };
  if (state.inFlight >= LIMITS.concurrent) return { ok: false, reason: "The AI engines are busy right now. Answered by the ontology parser instead; try again in a moment." };
  state.requests++;
  state.inFlight++;
  let done = false;
  return {
    ok: true,
    release: (tokens: number) => {
      if (done) return;
      done = true;
      state.inFlight--;
      state.tokens += tokens;
    },
  };
}

// The signing secret never leaves the server. Without AI_CHALLENGE_SECRET it is derived from
// the provider keys so that every instance agrees, or random when no key is set at all.
const SECRET =
  process.env.AI_CHALLENGE_SECRET ??
  (process.env.ANTHROPIC_API_KEY || process.env.MISTRAL_API_KEY
    ? createHash("sha256").update(`c360-challenge:${process.env.ANTHROPIC_API_KEY ?? ""}:${process.env.MISTRAL_API_KEY ?? ""}`).digest("hex")
    : randomBytes(32).toString("hex"));

const sign = (payload: string) => createHmac("sha256", SECRET).update(payload).digest("base64url");

export function issueChallenge(): string {
  const payload = `${Date.now()}.${randomBytes(6).toString("base64url")}`;
  return `${payload}.${sign(payload)}`;
}

export function verifyRequest(req: Request, body: { challenge?: unknown; website?: unknown }): string | null {
  if (typeof body.website === "string" && body.website.length > 0) return "Bot check failed.";
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin && host && new URL(origin).host !== host) return "Requests must come from this site.";
  const c = typeof body.challenge === "string" ? body.challenge : "";
  const parts = c.split(".");
  if (parts.length !== 3) return "Bot check missing. Reload the page and try again.";
  const payload = `${parts[0]}.${parts[1]}`;
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(parts[2]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return "Bot check failed. Reload the page and try again.";
  const age = Date.now() - Number(parts[0]);
  if (!(age >= LIMITS.minHumanMs)) return "That was faster than a person can type. Try again.";
  if (age > LIMITS.challengeTtlMs) return "The page has been open for a long time. Reload it and try again.";
  return null;
}
