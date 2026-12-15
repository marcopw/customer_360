import { NextResponse } from "next/server";
import { answerWithClaude, claudeAvailable } from "@/lib/agent/claude";
import { answerDeterministic } from "@/lib/agent/planner";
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
    if (body.engine === "claude") {
      if (!claudeAvailable()) return NextResponse.json({ error: "The Claude engine is not configured on this deployment (no ANTHROPIC_API_KEY)." }, { status: 503 });
      return NextResponse.json(await answerWithClaude(question, ontology, await getRowsFromDb(), role));
    }
    return NextResponse.json(answerDeterministic(question, ontology, await getRowsFromDb(), role));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 400 });
  }
}
