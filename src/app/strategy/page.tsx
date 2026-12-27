import type { Metadata } from "next";
import { DriverTree } from "@/components/driver-tree";
import { Badge, PageHeader } from "@/components/ui";
import { getStrategyTree } from "@/lib/server/artifacts";

export const metadata: Metadata = { title: "Driver tree" };

export default function StrategyPage() {
  const tree = getStrategyTree();
  return (
    <div>
      <PageHeader
        eyebrow="Strategy model · revenue"
        title="Where the revenue change comes from"
        lead="Each solid box multiplies back to the one on its left. Dashed boxes are drivers: they move a number but sit outside the formula. Pink blocks are levers, the actions a team can take, with their limits per country."
      >
        <Badge tone="brand">Model {tree.modelVersion}</Badge>
        <Badge>Data up to {tree.asOf}</Badge>
      </PageHeader>
      <DriverTree artifact={tree} />
    </div>
  );
}
