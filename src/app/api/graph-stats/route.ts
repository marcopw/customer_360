import { NextResponse } from "next/server";
import { graphStats } from "@/lib/graph/build";
import { getProfiles } from "@/lib/server/artifacts";
import { parseOntology } from "@/lib/server/governance";

export const runtime = "nodejs";

/** How many nodes and edges each ontology element materialises across the whole customer base. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  return NextResponse.json({ rows: graphStats(parseOntology(body.ontology), getProfiles()) });
}
