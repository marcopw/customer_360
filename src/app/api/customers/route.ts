import { NextResponse } from "next/server";
import { getLite } from "@/lib/server/artifacts";
import { maskLite, masksFor, parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

/** Golden profile summaries, masked server-side according to the ontology's policy for the role. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const ontology = parseOntology(body.ontology);
  const role = parseRole(body.role);
  const masked = masksFor(ontology, role);
  return NextResponse.json({ masked, rows: getLite().map((p) => maskLite(p, masked)) });
}
