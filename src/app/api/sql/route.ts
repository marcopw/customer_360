import { NextResponse } from "next/server";
import { QueryRejected, runConsoleQuery } from "@/lib/server/db";
import { parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";
export const maxDuration = 15;

/** Read-only SQL over the DuckDB warehouse, limited to the schemas of the caller's role. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const role = parseRole(body.role);
  try {
    return NextResponse.json(await runConsoleQuery(String(body.sql ?? ""), role));
  } catch (e) {
    const status = e instanceof QueryRejected ? 400 : 500;
    return NextResponse.json({ error: e instanceof Error ? e.message : "Query failed" }, { status });
  }
}
