import type { Metadata } from "next";
import { IncidentNote } from "@/components/strategy-parts";
import { PlanBoard } from "@/components/plan-board";
import { PageHeader } from "@/components/ui";
import { getStrategyTree, strategyIncidents } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

export const metadata: Metadata = { title: "Plan" };

const VIEWS = ["options", "decisions", "campaigns"] as const;

/** /strategy/plan?view=decisions opens the first card of that kind, ?country=Germany that country's options. Unknown values are ignored. */
export default async function PlanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const tree = getStrategyTree();
  const view = VIEWS.find((v) => v === q.view) ;
  const country = tree.countries.find((c) => c.name === q.country)?.name;
  return (
    <div>
      <PageHeader eyebrow="Strategy" title="From option to result" lead="Each card names the driver it has to move. Pick an option, have it approved, open its customers, and read the result against the people held out." />
      <IncidentNote incidents={strategyIncidents()} />
      <PlanBoard key={`${view}-${country}`} shipped={tree} shippedModel={DEFAULT_STRATEGY} focus={view} country={country} />
    </div>
  );
}
