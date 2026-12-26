import type { Metadata } from "next";
import { DriverTree } from "@/components/driver-tree";
import { Badge, PageHeader } from "@/components/ui";
import { getStrategyTree } from "@/lib/server/artifacts";
import { TREE_PERIODS, type TreeScope } from "@/lib/strategy/tree";

export const metadata: Metadata = { title: "Driver tree" };

/** Links from the weekly brief open a box: /strategy?node=…&scope=DE&weeks=4. Unknown values are ignored. */
export default async function StrategyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tree = getStrategyTree();
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const scope = ["All", ...tree.countries.map((c) => c.code)].find((s) => s === one(q.scope)) as TreeScope | undefined;
  const weeks = TREE_PERIODS.find((w) => String(w) === one(q.weeks));
  const node = tree.snapshots[0]?.boxes.some((b) => b.id === one(q.node)) ? one(q.node) : undefined;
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
      <DriverTree artifact={tree} initial={{ scope, node, weeks }} />
    </div>
  );
}
