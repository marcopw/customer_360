import { NextResponse } from "next/server";
import type { TableName } from "@/lib/data/types";
import { CONTRACTS } from "@/lib/quality/contracts";
import { getSamples } from "@/lib/server/artifacts";
import { parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

/** Raw sample rows for one source table. PII columns are masked for every role except data steward. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const role = parseRole(body.role);
  const table = String(body.table ?? "") as TableName;
  const rows = getSamples()[table] as Record<string, unknown>[] | undefined;
  if (!rows) return NextResponse.json({ error: "Unknown table" }, { status: 404 });
  const contract = CONTRACTS.find((c) => c.table === table);
  const pii = new Set(contract?.fields.filter((f) => f.pii !== "none").map((f) => f.name) ?? []);
  const masked = role !== "steward";
  const out = rows.map((r) =>
    Object.fromEntries(
      Object.entries(r).map(([k, v]) => [k, masked && pii.has(k) && v !== null && v !== "" ? maskRaw(String(v)) : v]),
    ),
  );
  return NextResponse.json({ masked, pii: [...pii], rows: out });
}

/** Keeps the shape of the defect (case, whitespace, separators) visible while hiding the value. */
function maskRaw(v: string): string {
  return v.replace(/[A-Za-z0-9]/g, (ch, i) => (i === 0 || /[^A-Za-z0-9]/.test(v[i - 1] ?? "") ? ch : /[0-9]/.test(ch) ? "#" : /[A-Z]/.test(ch) ? "X" : "x"));
}
