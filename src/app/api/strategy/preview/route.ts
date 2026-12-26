import { NextResponse } from "next/server";
import { getStrategyTree } from "@/lib/server/artifacts";
import { getCalendarFromDb, getOrderFactsFromDb } from "@/lib/server/db";
import { modelIssues } from "@/lib/strategy/drafts";
import { buildMeasureFacts } from "@/lib/strategy/measures";
import { buildTreeArtifact } from "@/lib/strategy/tree";
import type { StrategyModel } from "@/lib/strategy/types";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Strategy studio preview (slice 2.4): the driver tree for a draft model, on the shipped Kestrel data.
 * Stateless: the draft lives in the visitor's browser and is sent with each request; nothing is stored.
 */
export async function POST(req: Request) {
  const text = await req.text();
  if (text.length > 200_000) return NextResponse.json({ error: "Model too large" }, { status: 413 });
  let model: StrategyModel;
  try {
    model = JSON.parse(text).model;
  } catch {
    return NextResponse.json({ error: "Not JSON" }, { status: 400 });
  }
  const issues = modelIssues(model);
  if (issues.length) return NextResponse.json({ issues }, { status: 422 });
  const orders = await getOrderFactsFromDb();
  const facts = buildMeasureFacts(orders, model.measures);
  const tree = buildTreeArtifact(facts, orders, model, await getCalendarFromDb(), getStrategyTree().asOf);
  return NextResponse.json({ tree });
}
