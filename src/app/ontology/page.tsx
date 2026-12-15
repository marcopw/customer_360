import type { Metadata } from "next";
import { OntologyStudio } from "@/components/ontology-studio";
import { Badge, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Ontology studio" };

export default function OntologyPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Grounded AI"
        title="The ontology is the product"
        lead="Classes, properties, relations, metrics, segments, rankings and policies: the shared meaning between the business and the data. The agent can only answer through these elements, so editing them changes what it understands, what it refuses and how well it scores. Every change is versioned, validated and evaluated."
      >
        <Badge tone="violet">Versioned</Badge>
        <Badge tone="brand">Eval-gated</Badge>
      </PageHeader>
      <OntologyStudio />
    </div>
  );
}
