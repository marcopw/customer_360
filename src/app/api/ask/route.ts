import { NextResponse } from "next/server";
import { answerWithProvider, CAPS, type Meter, metered, MODEL_TIME_MS, providerById } from "@/lib/agent/llm";
import { narrateStrategy } from "@/lib/agent/llm/narrate";
import { isGoAhead } from "@/lib/agent/follow-up";
import { answerDeterministic, isStrategyQuestion } from "@/lib/agent/planner";
import type { AgentAnswer } from "@/lib/agent/types";
import { reserve, verifyRequest } from "@/lib/server/ai-guard";
import { logQuestion } from "@/lib/server/question-log";
import { strategyIncidents } from "@/lib/server/artifacts";
import { getAgentDb } from "@/lib/server/db";
import { parseOntology, parseRole, parseStrategy } from "@/lib/server/governance";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const startedAt = Date.now();
  let meter: Meter | null = null;
  let failure: string | undefined;
  try {
    const body = await req.json();
    const typed = String(body.question ?? "").slice(0, 500).trim();
    // "Yes" after an unanswered question means: answer that question. The browser sends it back; nothing is stored here.
    const pending = String(body.pending ?? "").slice(0, 500).trim();
    const question = pending && isGoAhead(typed) ? pending : typed;
    const reply = (answer: AgentAnswer) => {
      // The scorecard says so too: an open incident on the order feed makes the goal's figures provisional (ADR 0055, 0058).
      const open = answer.plan?.intent === "goal" && answer.status === "answered" ? strategyIncidents()[0] : undefined;
      const a = open ? { ...answer, notice: [answer.notice, `These figures are provisional: ${open.title}, open since ${open.start}.`].filter(Boolean).join(" ") } : answer;
      logQuestion({ name: "ask", question, role: a.role, engine: String(body.engine ?? "deterministic"), followUp: !!previous, session: body.session, startedAt, answer: a, meter, failure });
      return NextResponse.json(question === typed ? a : { ...a, notice: [`Answering your earlier question: “${question}”.`, a.notice].filter(Boolean).join(" ") });
    };
    if (!question) return NextResponse.json({ error: "Question is required" }, { status: 400 });
    const ontology = parseOntology(body.ontology);
    const role = parseRole(body.role);
    const strategy = parseStrategy(body.strategy);
    const edited = strategy ? ` From your edited strategy model v${strategy.version}.` : "";
    // The plan screen shows an analyst the options another role may propose. Data is still read as `role` (ADR 0036, 0055).
    const proposer = body.proposer === undefined ? undefined : parseRole(body.proposer);
    const db = getAgentDb();
    const fallback = async (notice: string): Promise<AgentAnswer> => ({ ...(await answerDeterministic(question, ontology, db, role)), notice });

    // follow-ups: the browser sends the previous question and plan back; nothing is stored here
    const previous = body.previous && typeof body.previous === "object" && body.previous.plan ? { question: String(body.previous.question ?? ""), plan: body.previous.plan as unknown } : undefined;

    const engine = String(body.engine ?? "deterministic");
    if (engine === "deterministic") {
      const a = await answerDeterministic(question, ontology, db, role, strategy, proposer);
      if (previous && a.status === "abstained") return reply({ ...a, notice: "The ontology parser answers each question on its own. Pick Claude or Mistral to ask follow-up questions." });
      return reply(strategy && isStrategyQuestion(question, strategy) ? { ...a, notice: edited.trim() } : a);
    }

    // every model call of this question is counted here, also when a later one fails (ADR 0046)
    const chosen = providerById(engine);
    const timeUp = AbortSignal.timeout(MODEL_TIME_MS);
    meter = chosen && metered(chosen, timeUp);
    const unavailable = () => (timeUp.aborted ? "took too long" : "could not be reached");
    const provider = meter?.provider ?? null;
    const withCost = <T extends AgentAnswer>(a: T): T => ({ ...a, trace: [...a.trace, { step: "Cost", detail: meter!.summary() }] });
    // Why, headroom and simulate questions run on the strategy operators, which the language model's
    // tool does not offer. Answer them directly rather than let the model refuse a question we can answer.
    if (!previous && isStrategyQuestion(question, strategy)) {
      const a = await answerDeterministic(question, ontology, db, role, strategy);
      const fixed = { ...a, notice: `A strategy question: computed by the governed strategy operators.${edited}` };
      // The language model may retell an answered strategy question, never compute it (ADR 0031).
      if (!provider?.available() || a.status !== "answered" || verifyRequest(req, body)) return reply(fixed);
      const slot = reserve();
      if (!slot.ok) return reply({ ...fixed, notice: `${fixed.notice} ${slot.reason}` });
      try {
        const n = await narrateStrategy(provider, question, a);
        if (n.status === "narrated") {
          return reply(withCost({
            ...a,
            text: n.text,
            fixedText: a.text,
            engine: provider.id,
            model: provider.model,
            notice: `${provider.label} retold the governed strategy operators' answer. Every figure in it was checked against the result.${edited}`,
            trace: [...a.trace, { step: "Narrate", detail: `${provider.label} retold the computed answer` }, { step: "Check wording", detail: "Every figure in the answer comes from the result." }],
          }));
        }
        const reason = `${n.reason}, so the operators' own answer is shown instead.`;
        return reply(withCost({ ...fixed, notice: `${fixed.notice} ${reason}`, ...(n.text ? { modelText: n.text } : {}), trace: [...a.trace, { step: "Check wording", detail: reason }] }));
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
        console.error(`[ask] ${provider.id} narration failed`, e instanceof Error ? e.message : e);
        return reply({ ...fixed, notice: `${fixed.notice} ${provider.label} ${unavailable()} to retell it.` });
      } finally {
        slot.release(meter!.billable());
        console.info(`[ask] ${meter!.summary()}`);
      }
    }

    if (!provider) return NextResponse.json({ error: `Unknown engine "${engine}"` }, { status: 400 });
    if (!provider.available()) return reply(await fallback(`${provider.label} is not configured on this deployment (no ${provider.keyEnv}). Answered by the ontology parser instead.`));
    if (question.length > CAPS.questionChars) return NextResponse.json({ error: `Keep AI questions under ${CAPS.questionChars} characters.` }, { status: 400 });
    const bot = verifyRequest(req, body);
    if (bot) return NextResponse.json({ error: bot }, { status: 403 });

    const slot = reserve();
    if (!slot.ok) return reply(await fallback(slot.reason));
    try {
      const answer = await answerWithProvider(provider, question, ontology, db, role, previous, body.earlier === true);
      return reply(withCost(answer));
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
      console.error(`[ask] ${provider.id} failed`, e instanceof Error ? e.message : e);
      return reply(await fallback(`${provider.label} ${unavailable()}. Answered by the ontology parser instead.`));
    } finally {
      slot.release(meter!.billable());
      console.info(`[ask] ${meter!.summary()}`);
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 400 });
  }
}
