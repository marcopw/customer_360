import { NextResponse } from "next/server";
import { getLinkage } from "@/lib/server/artifacts";
import { getProfileFromDb } from "@/lib/server/db";
import { maskProfile, parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await getProfileFromDb(id);
  if (!p) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const ontology = parseOntology(body.ontology);
  const role = parseRole(body.role);
  const masked = maskProfile(p, ontology, role);
  // raw source records behind this profile, for the "how was this built" panel
  const link = getLinkage();
  const keys = new Set(p.records.map((r) => r.key));
  const idx = link.records.map((r, i) => (keys.has(r.key) ? i : -1)).filter((i) => i >= 0);
  const idxSet = new Set(idx);
  const records = idx.map((i) => {
    const r = link.records[i];
    return masked.masked ? { ...r, name: r.name ? `${r.name[0]}•••` : "", email: r.email ? "••••@••••" : null, phone: r.phone ? "•••" : null, postcode: r.postcode ? r.postcode.split(" ")[0] + " •••" : null, dob: r.dob ? "••••" : null } : r;
  });
  const pairs = link.pairs.filter((x) => idxSet.has(x[0]) && idxSet.has(x[1])).map((x) => ({ a: link.records[x[0]].key, b: link.records[x[1]].key, weight: x[2] / 100, levels: x.slice(4) }));
  return NextResponse.json({ profile: masked, records, pairs, comparisons: link.comparisons, threshold: link.threshold });
}
