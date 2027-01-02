import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Scorecard } from "@/components/scorecard";
import { getStrategyTree, strategyIncidents } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Scorecard" };

/** Links made before ADR 0055 (/strategy?node=…, ?dataset=…) meant the driver tree, and still open it. */
export default async function ScorecardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const old = ["node", "scope", "weeks", "dataset"].flatMap((k) => (typeof q[k] === "string" ? [[k, q[k]] as [string, string]] : []));
  if (old.length) redirect(`/strategy/tree?${new URLSearchParams(old)}`);
  return <Scorecard shipped={getStrategyTree()} shippedModel={DEFAULT_STRATEGY} incidents={strategyIncidents()} how={howFor("/strategy")} />;
}
