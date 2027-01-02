import type { Metadata } from "next";
import { IncidentNote } from "@/components/strategy-parts";
import { PlanBoard } from "@/components/strategy-views";
import { PageHeader } from "@/components/ui";
import { getStrategyTree, strategyIncidents } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

export const metadata: Metadata = { title: "Plan" };

const VIEWS = ["options", "decisions", "campaigns"] as const;

/** /strategy/plan?view=options&country=Germany opens one view, and one country's options. Unknown values are ignored. */
export default async function PlanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const tree = getStrategyTree();
  const view = VIEWS.find((v) => v === q.view) ?? "options";
  const country = tree.countries.find((c) => c.name === q.country)?.name;
  return (
    <div>
      <PageHeader eyebrow="Strategy" title="From option to result" lead="Weigh what could move the goal, decide with a reason, and read past campaigns against the customers who were held out." />
      <IncidentNote incidents={strategyIncidents()} />
      <PlanBoard key={`${view}-${country}`} shipped={tree} shippedModel={DEFAULT_STRATEGY} initial={view} country={country} />
    </div>
  );
}
