import { NextResponse } from "next/server";
import { PROVIDERS, providerById } from "@/lib/agent/llm";
import { CAPS } from "@/lib/agent/llm/shared";
import { answerUnverified } from "@/lib/agent/llm/unverified";
import { reserve, verifyRequest } from "@/lib/server/ai-guard";
import { getCatalog, runConsoleQuery } from "@/lib/server/db";
import { parseRole } from "@/lib/server/governance";
import { ROLE_SCHEMAS } from "@/lib/warehouse/layers";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Opt-in, labelled text-to-SQL answer for a question the grounded agent abstained on. */
export async function POST(req: Request) {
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
    let tokens = 0;
    try {
      const { tables } = await getCatalog();
      const schemas = ROLE_SCHEMAS[role].slice(0, 2);
      const catalog = tables
        .filter((t) => schemas.includes(t.schema))
        .map((t) => `- ${t.schema}.${t.name}${t.comment ? ` (${t.comment})` : ""}: ${t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}`)
        .join("\n")
        .slice(0, 12000);
      const answer = await answerUnverified(provider, question, catalog, (sql) => runConsoleQuery(sql, role));
      tokens = answer.usage.input + answer.usage.output;
      return NextResponse.json(answer);
    } finally {
      slot.release(tokens);
    }
  } catch (e) {
    console.error("[ask/unverified]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "The unverified answer failed." }, { status: 500 });
  }
}
