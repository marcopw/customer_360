/**
 * Keeps the questions asked in Langfuse, so wrong and refused answers can be looked into (ADR 0048).
 * Off unless both keys are set.
 *
 * Sent: the question, the plan or SQL, the outcome, the reason of a refusal, the time and the cost.
 * Never sent: result rows, the text of an answer (it can hold customer names), anything about the
 * visitor. Questions from one open page share a random id. A failure here never reaches the visitor: the answer does not wait for it.
 *
 * It posts OpenTelemetry JSON to Langfuse's own endpoint, which saves a package.
 */
import { randomBytes } from "node:crypto";
import { after } from "next/server";
import type { AgentAnswer } from "../agent/types";
import { costUsd, type Meter } from "../agent/llm/meter";

const TIMEOUT_MS = 3000;
/** Per server instance, so a script can't use up the free plan. */
const MAX_PER_DAY = 1000;

const env = (k: string) => process.env[k]?.trim() || undefined;
export const questionLogOn = () => !!env("LANGFUSE_PUBLIC_KEY") && !!env("LANGFUSE_SECRET_KEY");

/** Masks what looks like an email, phone number, IBAN or Dutch postcode. A name can't be recognised: the notice asks not to type one. */
export const maskContact = (s: string): string =>
  s
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g, "[iban]")
    .replace(/(?<![\w.,-])(?:\+\d|0\d)(?:[\s().-]*\d){7,13}(?!\d)/g, "[phone]")
    // not "2026 OR" in SQL
    .replace(/\b[1-9]\d{3} ?(?!(?:AS|BY|IN|IS|ON|OR|TO)\b)[A-Z]{2}\b/g, "[postcode]");

type Logged = Pick<AgentAnswer, "status" | "text" | "plan" | "executed" | "value" | "unit" | "checkedSql" | "unknownTerms" | "unplannedTerms" | "planProblems" | "notice" | "recall" | "model" | "trace">;

export interface QuestionRecord {
  name: "ask" | "ask-unverified";
  question: string;
  role: string;
  /** The engine the visitor picked. The parser may have answered instead. */
  engine: string;
  followUp?: boolean;
  /** Random id of the open page, as the browser sent it. Used only when it is a UUID, so no text can ride along. */
  session?: unknown;
  startedAt: number;
  answer?: Partial<Omit<Logged, "status">> & { status: string; sql?: string; engine?: string };
  meter?: Meter | null;
  failure?: string;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const nano = (ms: number) => `${Math.round(ms)}000000`;
type Value = string | boolean | string[] | undefined;
const attributes = (o: Record<string, Value>) =>
  Object.entries(o).flatMap(([key, v]) =>
    v === undefined ? [] : [{ key, value: typeof v === "boolean" ? { boolValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map((x) => ({ stringValue: x })) } } : { stringValue: v } }],
  );

/** The OpenTelemetry message for one question: a span for the question, and one for every model call in it. */
export function questionTrace(r: QuestionRecord, endedAt = Date.now()) {
  const json = (x: unknown) => maskContact(JSON.stringify(x));
  const a = r.answer;
  const traceId = randomBytes(16).toString("hex");
  const root = randomBytes(8).toString("hex");
  const status = a?.status ?? "failed";
  const environment = env("VERCEL_ENV") ?? "development";
  const answeredBy = a?.engine ?? r.engine;
  const output = {
    status,
    // the words of an answer can hold customer names; a refusal only explains itself
    reason: a && a.status !== "answered" ? a.text : undefined,
    value: a?.value,
    unit: a?.unit,
    computed: a?.executed,
    plan: a?.plan,
    sql: a?.sql ?? a?.checkedSql?.sql,
    reading: a?.checkedSql?.reading,
    notDefined: a?.unknownTerms,
    notPlanned: a?.unplannedTerms,
    planProblems: a?.planProblems,
    aboutEarlierAnswer: a?.recall,
    notice: a?.notice,
    // rejected tries show why a model needed another round
    rejected: a?.trace?.filter((t) => /rejected/.test(t.step)).map((t) => `${t.step}: ${t.detail}`),
  };
  const session = typeof r.session === "string" && UUID.test(r.session) ? r.session.toLowerCase() : undefined;
  const shared = { "langfuse.trace.name": r.name, "langfuse.environment": environment, "langfuse.session.id": session };
  const span = (spanId: string, name: string, from: number, to: number, attrs: Record<string, Value>, parentSpanId?: string) => ({
    traceId,
    spanId,
    ...(parentSpanId ? { parentSpanId } : {}),
    name,
    kind: 1,
    startTimeUnixNano: nano(from),
    endTimeUnixNano: nano(to),
    attributes: attributes({ ...shared, ...attrs }),
    status: {},
  });
  const model = r.meter?.provider.model;
  const spans = [
    span(root, r.name, r.startedAt, endedAt, {
      "langfuse.observation.type": "span",
      "langfuse.observation.input": json(r.question),
      "langfuse.observation.output": json(output),
      "langfuse.observation.level": r.failure ? "ERROR" : status === "answered" ? "DEFAULT" : "WARNING",
      "langfuse.observation.status_message": r.failure && maskContact(r.failure).slice(0, 500),
      "langfuse.trace.tags": [`status:${status}`, `engine:${r.engine}`, ...(answeredBy === r.engine ? [] : [`answered-by:${answeredBy}`]), ...(r.followUp ? ["follow-up"] : [])],
      "langfuse.trace.metadata.role": r.role,
      "langfuse.release": env("VERCEL_GIT_COMMIT_SHA"),
    }),
    ...(r.meter?.calls ?? []).map((c, i) => {
      const cost = costUsd(model!, c);
      return span(
        randomBytes(8).toString("hex"),
        `model call ${i + 1}`,
        c.startedAt,
        c.endedAt,
        {
          "langfuse.observation.type": "generation",
          "langfuse.observation.model.name": model,
          "langfuse.observation.usage_details": JSON.stringify({ input: c.input - c.cached, input_cached_tokens: c.cached, output: c.output }),
          "langfuse.observation.cost_details": cost === undefined ? undefined : JSON.stringify({ total: cost }),
        },
        root,
      );
    }),
  ];
  return { resourceSpans: [{ resource: { attributes: attributes({ "service.name": "customer-360" }) }, scopeSpans: [{ scope: { name: "ask" }, spans }] }] };
}

let day = "";
let sent = 0;

async function send(r: QuestionRecord, endedAt: number) {
  try {
    const res = await fetch(`${(env("LANGFUSE_BASE_URL") ?? "https://cloud.langfuse.com").replace(/\/+$/, "")}/api/public/otel/v1/traces`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${env("LANGFUSE_PUBLIC_KEY")}:${env("LANGFUSE_SECRET_KEY")}`).toString("base64")}`,
        "x-langfuse-public-key": env("LANGFUSE_PUBLIC_KEY")!,
        "x-langfuse-ingestion-version": "4",
      },
      body: JSON.stringify(questionTrace(r, endedAt)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.error(`[question-log] Langfuse answered ${res.status}`);
  } catch (e) {
    console.error("[question-log] not sent", e instanceof Error ? e.message : e);
  }
}

/** Sends one question after the response has gone out. Does nothing without keys. */
export function logQuestion(r: QuestionRecord): void {
  if (!questionLogOn()) return;
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) [day, sent] = [today, 0];
  if (++sent > MAX_PER_DAY) return;
  const endedAt = Date.now();
  after(() => send(r, endedAt));
}
