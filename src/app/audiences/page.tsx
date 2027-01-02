import type { Metadata } from "next";
import { AudienceBuilder } from "@/components/audience-builder";
import { PlanAudience } from "@/components/plan-audience";
import { PageHeader } from "@/components/ui";
import { getStrategyTree } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Audiences" };

/** /audiences?decision=D-… shows the customers of one plan on the board instead of the builder. */
export default async function AudiencesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { decision } = await searchParams;
  if (typeof decision === "string" && decision)
    return (
      <div>
        <PageHeader title="The customers of this plan" lead="Who gets the campaign and who is held out at random." how={howFor("/strategy/plan")} />
        <PlanAudience id={decision} shipped={getStrategyTree()} shippedModel={DEFAULT_STRATEGY} />
      </div>
    );
  return (
    <div>
      <PageHeader title="Audiences" how={howFor("/audiences")} />
      <AudienceBuilder />
    </div>
  );
}
