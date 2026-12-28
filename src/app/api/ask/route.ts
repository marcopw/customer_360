import { NextResponse } from "next/server";
import { answerWithProvider, CAPS, providerById } from "@/lib/agent/llm";
import { answerDeterministic, isStrategyQuestion } from "@/lib/agent/planner";
import type { AgentAnswer } from "@/lib/agent/types";
import { reserve, verifyRequest } from "@/lib/server/ai-guard";
import { getAgentDb } from "@/lib/server/db";
import { parseOntology, parseRole, parseStrategy } from "@/lib/server/governance";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const question = String(body.question ?? "").slice(0, 500).trim();
    if (!question) return NextResponse.json({ error: "Question is required" }, { status: 400 });
    const ontology = parseOntology(body.ontology);
    const role = parseRole(body.role);
    const strategy = parseStrategy(body.strategy);
    const edited = strategy ? ` From your edited strategy model v${strategy.version}.` : "";
    const db = getAgentDb();
    const fallback = async (notice: string): Promise<AgentAnswer> => ({ ...(await answerDeterministic(question, ontology, db, role)), notice });

    // follow-ups: the browser sends the previous question and plan back; nothing is stored here
    const previous = body.previous && typeof body.previous === "object" && body.previous.plan ? { question: String(body.previous.question ?? ""), plan: body.previous.plan as unknown } : undefined;

    const engine = String(body.engine ?? "deterministic");
    if (engine === "deterministic") {
      const a = await answerDeterministic(question, ontology, db, role, strategy);
      if (previous && a.status === "abstained") return NextResponse.json({ ...a, notice: "The ontology parser answers each question on its own. Pick Claude or Mistral to ask follow-up questions." });
      return NextResponse.json(strategy && isStrategyQuestion(question, strategy) ? { ...a, notice: edited.trim() } : a);
    }

    // Why, headroom and simulate questions run on the strategy operators, which the language model's
    // tool does not offer. Answer them directly rather than let the model refuse a question we can answer.
    if (!previous && isStrategyQuestion(question, strategy)) {
      const a = await answerDeterministic(question, ontology, db, role, strategy);
      return NextResponse.json({ ...a, notice: `A strategy question: answered by the governed strategy operators, without the language model.${edited}` });
    }

    const provider = providerById(engine);
    if (!provider) return NextResponse.json({ error: `Unknown engine "${engine}"` }, { status: 400 });
    if (!provider.available()) return NextResponse.json(await fallback(`${provider.label} is not configured on this deployment (no ${provider.keyEnv}). Answered by the ontology parser instead.`));
    if (question.length > CAPS.questionChars) return NextResponse.json({ error: `Keep AI questions under ${CAPS.questionChars} characters.` }, { status: 400 });
    const bot = verifyRequest(req, body);
    if (bot) return NextResponse.json({ error: bot }, { status: 403 });

    const slot = reserve();
    if (!slot.ok) return NextResponse.json(await fallback(slot.reason));
    let tokens = 0;
    try {
      const answer = await answerWithProvider(provider, question, ontology, db, role, previous);
      tokens = answer.usage.input + answer.usage.output;
      return NextResponse.json(answer);
    } catch (e) {
      console.error(`[ask] ${provider.id} failed`, e instanceof Error ? e.message : e);
      return NextResponse.json(await fallback(`${provider.label} could not be reached. Answered by the ontology parser instead.`));
    } finally {
      slot.release(tokens);
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 400 });
  }
}
