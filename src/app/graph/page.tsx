import type { Metadata } from "next";
import { GraphExplorer } from "@/components/graph-explorer";
import { PageHeader } from "@/components/ui";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Knowledge graph" };

export default function GraphPage() {
  return (
    <div>
      <PageHeader title="Knowledge graph" lead="How customers, purchases, contacts and households connect." how={howFor("/graph")} />
      <GraphExplorer />
    </div>
  );
}
