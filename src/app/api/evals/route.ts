import { NextResponse } from "next/server";
import { runEvals } from "@/lib/evals/runner";
import { validateOntology } from "@/lib/ontology/utils";
import { getGolden } from "@/lib/server/artifacts";
import { getAgentDb, getRowsFromDb } from "@/lib/server/db";
import { parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const ontology = parseOntology(body.ontology);
    const run = await runEvals(getGolden(), ontology, await getRowsFromDb(), parseRole(body.role), getAgentDb());
    return NextResponse.json({ run, issues: validateOntology(ontology) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 400 });
  }
}
