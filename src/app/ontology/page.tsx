import type { Metadata } from "next";
import { OntologyStudio } from "@/components/ontology-studio";
import { PageHeader } from "@/components/ui";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Ontology" };

export default function OntologyPage() {
  return (
    <div>
      <PageHeader title="Ontology" lead="What the business means by its words. Ask can only answer through these." how={howFor("/ontology")} />
      <OntologyStudio />
    </div>
  );
}
