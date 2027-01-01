import { NextResponse } from "next/server";
import { rowValues } from "@/lib/server/row-values";
import { getLiteFromDb } from "@/lib/server/db";
import { maskLite, masksFor, parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

/** Golden profile summaries from the DuckDB marts layer, masked server-side according to the ontology's policy for the role. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const ontology = parseOntology(body.ontology);
  const role = parseRole(body.role);
  const masked = masksFor(ontology, role);
  const values = await rowValues(ontology, role);
  return NextResponse.json({ masked, rows: (await getLiteFromDb()).map((p) => ({ ...maskLite(p, masked), ...values.get(p.id) })) });
}
