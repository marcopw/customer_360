import { NextResponse } from "next/server";
import { listCampaigns } from "@/lib/agent/measure";
import { getAgentDb } from "@/lib/server/db";
import { parseRole, parseStrategy } from "@/lib/server/governance";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Campaigns on the plan board (issue #56, slice 4.3): every campaign on the calendar, read against its random
 * holdout when it has one. Stateless and read-only; the role and an approved model come with the request.
 */
export async function POST(req: Request) {
  const text = await req.text();
  if (text.length > 200_000) return NextResponse.json({ error: "Request too large" }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Not JSON" }, { status: 400 });
  }
  const role = parseRole(body.role);
  let model = DEFAULT_STRATEGY;
  try {
    model = parseStrategy(body.strategy) ?? DEFAULT_STRATEGY;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid strategy model" }, { status: 422 });
  }
  const campaigns = await listCampaigns(getAgentDb(), role, model);
  return NextResponse.json({ campaigns });
}
