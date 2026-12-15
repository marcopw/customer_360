import { NextResponse } from "next/server";
import { maskValue } from "@/lib/agent/executor";
import { CONTRACTS } from "@/lib/quality/contracts";
import { getCheckFailures } from "@/lib/server/db";
import { masksFor, parseOntology, parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

/** Raw values are not standardised yet, so masking keeps only a hint of the shape. */
const maskRaw = (field: string, v: unknown) => {
  const s = String(v);
  if (/email/.test(field) && s.includes("@")) return maskValue("email", s);
  if (/postcode/.test(field)) return `${s.slice(0, 2)}•• •••`;
  if (s.length <= 3) return "•••";
  return `${s[0]}•••${s.length > 6 ? s.slice(-2) : ""}`;
};

/** Failing rows of one contract check, from the raw layer, masked by the ontology's policy for the role. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const checkId = typeof body.checkId === "string" ? body.checkId.slice(0, 80) : "";
  const ontology = parseOntology(body.ontology);
  const role = parseRole(body.role);
  const masked = masksFor(ontology, role);
  const piiFields = new Set(CONTRACTS.flatMap((c) => c.fields.filter((f) => f.pii !== "none").map((f) => f.name)));
  const detail = await getCheckFailures(checkId, (field, v) => (masked && v !== null && v !== undefined && v !== "" && piiFields.has(field) ? maskRaw(field, v) : v));
  if (!detail) return NextResponse.json({ error: "No failing rows stored for this check." }, { status: 404 });
  return NextResponse.json({ masked, ...detail });
}
