import { NextResponse } from "next/server";
import { firstNamesConflict } from "@/lib/resolution/compare";
import { getLinkage } from "@/lib/server/artifacts";
import { parseRole } from "@/lib/server/governance";

export const runtime = "nodejs";

/**
 * Everything the live threshold explorer needs. Guardrail keys are pseudonymised: dates of
 * birth and first names become opaque tokens, and name compatibility ships as a matrix over
 * tokens, so the browser can re-cluster without ever seeing a birth date. Names are reduced
 * to initials unless the caller is a data steward.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const steward = parseRole(body.role) === "steward";
  const l = getLinkage();
  const tokens = (values: (string | null)[], prefix: string) => {
    const ids = new Map<string, string>();
    return {
      ids,
      out: values.map((v) => {
        if (!v) return null;
        if (!ids.has(v)) ids.set(v, `${prefix}${ids.size}`);
        return ids.get(v)!;
      }),
    };
  };
  const dob = tokens(l.records.map((r) => r.dob), "d");
  const first = tokens(l.records.map((r) => r.first), "n");
  const names = [...first.ids.keys()];
  // conflict matrix as a bit string, row-major over name tokens
  let conflicts = "";
  for (const a of names) for (const b of names) conflicts += firstNamesConflict(a, b) ? "1" : "0";

  return NextResponse.json({
    threshold: l.threshold,
    prior: l.params.prior,
    bayesFactors: l.params.bayesFactors,
    pairs: l.pairs,
    guards: l.records.map((_, i) => ({ dob: dob.out[i], first: first.out[i] })),
    nameTokens: names.length,
    conflicts,
    truth: l.truth,
    records: l.records.map((r) => ({
      key: r.key,
      source: r.source,
      name: steward ? r.name : r.name.split(" ").map((w) => (w ? `${w[0]}.` : "")).join(" "),
      district: r.postcode ? r.postcode.split(" ")[0] : null,
    })),
    comparisons: l.comparisons,
    steward,
  });
}
