import { NextResponse } from "next/server";
import { graphStats } from "@/lib/graph/build";
import { getLite, getProfiles } from "@/lib/server/artifacts";
import { rowValues } from "@/lib/server/row-values";
import { parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

/** How many nodes and edges each ontology element materialises across the whole customer base. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const ontology = parseOntology(body.ontology);
  const values = await rowValues(ontology, parseRole(body.role));
  return NextResponse.json({ rows: graphStats(ontology, getProfiles(), getLite().map((p) => ({ ...p, ...values.get(p.id) }))) });
}
