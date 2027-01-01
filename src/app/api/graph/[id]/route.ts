import { NextResponse } from "next/server";
import { customerGraph } from "@/lib/graph/build";
import { maskValue } from "@/lib/agent/executor";
import { getLite, getProfile, getProfileMap } from "@/lib/server/artifacts";
import { rowValues } from "@/lib/server/row-values";
import { masksFor, parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = getProfile(id);
  if (!p) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const ontology = parseOntology(body.ontology);
  const role = parseRole(body.role);
  const values = await rowValues(ontology, role, id);
  const g = customerGraph(ontology, p, getLite(), getProfileMap(), values.get(id));
  if (masksFor(ontology, role)) {
    for (const n of g.nodes) if (n.type === "customer") n.label = maskValue("name", n.label);
    for (const s of g.similar ?? []) s.name = maskValue("name", s.name);
  }
  return NextResponse.json(g);
}
