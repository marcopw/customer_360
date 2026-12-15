import { NextResponse } from "next/server";
import { CLAUDE_MODEL, claudeAvailable } from "@/lib/agent/claude";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ available: claudeAvailable(), model: CLAUDE_MODEL });
}
