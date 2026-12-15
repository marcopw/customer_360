import type { Metadata } from "next";
import { AudienceBuilder } from "@/components/audience-builder";
import { Badge, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Audience builder" };

export default function AudiencesPage() {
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
