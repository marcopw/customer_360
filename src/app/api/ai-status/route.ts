import { NextResponse } from "next/server";
import { CAPS, PROVIDERS } from "@/lib/agent/llm";
import { budgetStatus, issueChallenge } from "@/lib/server/ai-guard";

export const dynamic = "force-dynamic";

/** Which engines are configured (never the keys), today's shared budget and a fresh bot-check challenge. */
export function GET() {
  return NextResponse.json(
    {
      providers: PROVIDERS.map((p) => ({ id: p.id, label: p.label, vendor: p.vendor, model: p.model, available: p.available(), keyEnv: p.keyEnv })),
      budget: budgetStatus(),
      caps: CAPS,
      challenge: issueChallenge(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
