import type { Metadata } from "next";
import { GraphExplorer } from "@/components/graph-explorer";
import { Badge, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Knowledge graph" };

export default function GraphPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Grounded AI"
        title="A knowledge graph shaped by the ontology"
        lead="Golden profiles, their source records, purchases, interactions and households form a graph. The ontology decides which nodes and relationships exist: switch to Level 1 in the top bar and watch whole parts of the graph, and the questions that depend on them, disappear."
      >
        <Badge tone="violet">Ontology-gated</Badge>
      </PageHeader>
      <GraphExplorer />
    </div>
  );
}
