import { NextResponse } from "next/server";
import { CAPS, PROVIDERS } from "@/lib/agent/llm";
import { questionLogOn } from "@/lib/server/question-log";
import { budgetStatus, issueChallenge } from "@/lib/server/ai-guard";

export const dynamic = "force-dynamic";

/** Which engines are configured (never the keys), today's shared budget, a fresh bot-check challenge, and whether questions are kept. */
export function GET() {
  return NextResponse.json(
    {
      providers: PROVIDERS.map((p) => ({ id: p.id, label: p.label, vendor: p.vendor, model: p.model, available: p.available(), keyEnv: p.keyEnv })),
      budget: budgetStatus(),
      caps: CAPS,
      challenge: issueChallenge(),
      questionsLogged: questionLogOn(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
