import type { Metadata } from "next";
import { AudienceBuilder } from "@/components/audience-builder";
import { PlanAudience } from "@/components/plan-audience";
import { Badge, PageHeader } from "@/components/ui";
import { getStrategyTree } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

export const metadata: Metadata = { title: "Audience builder" };

/** /audiences?decision=D-… shows the customers of one plan on the board instead of the builder. */
export default async function AudiencesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { decision } = await searchParams;
  if (typeof decision === "string" && decision)
    return (
      <div>
        <PageHeader eyebrow="Customer 360" title="The customers of this plan" lead="Who gets the campaign and who is held out at random, straight from the decision on the board." />
        <PlanAudience id={decision} shipped={getStrategyTree()} shippedModel={DEFAULT_STRATEGY} />
      </div>
    );
  return (
    <div>
      <PageHeader
        eyebrow="Customer 360"
        title="Audiences that are right first time"
        lead="Marketing builds audiences from the same governed definitions the agent uses. Consent is resolved per person rather than per system, households get one letter, and the export carries IDs rather than contact details. This is where a single customer view turns into revenue and avoided risk."
      >
        <Badge tone="good">Consent-aware</Badge>
        <Badge>Ontology-driven</Badge>
      </PageHeader>
      <AudienceBuilder />
    </div>
  );
}
