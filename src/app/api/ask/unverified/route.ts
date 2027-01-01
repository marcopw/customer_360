import { NextResponse } from "next/server";
import { metered, MODEL_TIME_MS, PROVIDERS, providerById } from "@/lib/agent/llm";
import { CAPS } from "@/lib/agent/llm/shared";
import { answerUnverified } from "@/lib/agent/llm/unverified";
import { reserve, verifyRequest } from "@/lib/server/ai-guard";
import { logQuestion } from "@/lib/server/question-log";
import { getCatalog, runConsoleQuery } from "@/lib/server/db";
import { parseRole } from "@/lib/server/governance";
import { ROLE_SCHEMAS } from "@/lib/warehouse/layers";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Opt-in, labelled text-to-SQL answer for a question the grounded agent abstained on. */
export async function POST(req: Request) {
  const startedAt = Date.now();
  try {
    const body = await req.json();
    const question = String(body.question ?? "").trim();
    if (!question) return NextResponse.json({ error: "Question is required" }, { status: 400 });
    if (question.length > CAPS.questionChars) return NextResponse.json({ error: `Keep AI questions under ${CAPS.questionChars} characters.` }, { status: 400 });
    const role = parseRole(body.role);
    const wanted = providerById(String(body.engine ?? ""));
    const provider = wanted?.available() ? wanted : PROVIDERS.find((p) => p.available());
    if (!provider) return NextResponse.json({ error: "No language model is configured on this deployment." }, { status: 400 });
    const bot = verifyRequest(req, body);
    if (bot) return NextResponse.json({ error: bot }, { status: 403 });
    const slot = reserve();
    if (!slot.ok) return NextResponse.json({ error: slot.reason }, { status: 429 });
    const timeUp = AbortSignal.timeout(MODEL_TIME_MS);
    const meter = metered(provider, timeUp);
    const log = { name: "ask-unverified" as const, question, role, engine: provider.id, session: body.session, startedAt, meter };
    try {
      const { tables } = await getCatalog();
      // the model only ever sees the masked analyst views, whatever the user's role
      const catalog = tables
        .filter((t) => t.schema === "analyst")
        .map((t) => `- ${t.schema}.${t.name}${t.comment ? ` (${t.comment})` : ""}: ${t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}`)
        .join("\n")
        .slice(0, 12000);
      const answer = await answerUnverified(
        meter.provider,
        question,
        catalog,
        (sql) => runConsoleQuery(sql, "analyst"),
        role === "analyst" ? undefined : (sql) => runConsoleQuery(sql.replace(/\banalyst\./g, `${ROLE_SCHEMAS[role][0]}.`), role),
      );
      logQuestion({ ...log, answer: { status: answer.status, sql: answer.sql, model: answer.model } });
      return NextResponse.json(answer);
    } catch (e) {
      logQuestion({ ...log, failure: e instanceof Error ? e.message : String(e) });
      if (timeUp.aborted) return NextResponse.json({ error: `${provider.label} took too long. Ask it again.` }, { status: 504 });
      throw e;
    } finally {
      slot.release(meter.billable());
      console.info(`[ask/unverified] ${meter.summary()}`);
    }
  } catch (e) {
    console.error("[ask/unverified]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "The unverified answer failed." }, { status: 500 });
  }
}
