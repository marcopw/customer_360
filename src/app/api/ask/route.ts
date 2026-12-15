import { NextResponse } from "next/server";
import { answerWithProvider, CAPS, providerById } from "@/lib/agent/llm";
import { answerDeterministic } from "@/lib/agent/planner";
import type { AgentAnswer } from "@/lib/agent/types";
import { reserve, verifyRequest } from "@/lib/server/ai-guard";
import { getRowsFromDb } from "@/lib/server/db";
import { parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const question = String(body.question ?? "").slice(0, 500).trim();
    if (!question) return NextResponse.json({ error: "Question is required" }, { status: 400 });
    const ontology = parseOntology(body.ontology);
    const role = parseRole(body.role);
    const rows = await getRowsFromDb();
    const fallback = (notice: string): AgentAnswer => ({ ...answerDeterministic(question, ontology, rows, role), notice });

    const engine = String(body.engine ?? "deterministic");
    if (engine === "deterministic") return NextResponse.json(answerDeterministic(question, ontology, rows, role));

    const provider = providerById(engine);
    if (!provider) return NextResponse.json({ error: `Unknown engine "${engine}"` }, { status: 400 });
    if (!provider.available()) return NextResponse.json(fallback(`${provider.label} is not configured on this deployment (no ${provider.keyEnv}). Answered by the ontology parser instead.`));
    if (question.length > CAPS.questionChars) return NextResponse.json({ error: `Keep AI questions under ${CAPS.questionChars} characters.` }, { status: 400 });
    const bot = verifyRequest(req, body);
    if (bot) return NextResponse.json({ error: bot }, { status: 403 });

    const slot = reserve();
    if (!slot.ok) return NextResponse.json(fallback(slot.reason));
    let tokens = 0;
    try {
      const answer = await answerWithProvider(provider, question, ontology, rows, role);
      tokens = answer.usage.input + answer.usage.output;
      return NextResponse.json(answer);
    } catch (e) {
      console.error(`[ask] ${provider.id} failed`, e instanceof Error ? e.message : e);
      return NextResponse.json(fallback(`${provider.label} could not be reached. Answered by the ontology parser instead.`));
    } finally {
      slot.release(tokens);
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 400 });
  }
}
