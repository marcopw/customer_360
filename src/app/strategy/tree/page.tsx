import type { Metadata } from "next";
import Link from "next/link";
import { DriverTree } from "@/components/driver-tree";
import { IncidentNote } from "@/components/strategy-parts";
import { TreeView } from "@/components/strategy-views";
import { Badge, PageHeader } from "@/components/ui";
import { getImportTree, getStrategyTree, listImports, strategyIncidents } from "@/lib/server/artifacts";
import { TREE_PERIODS, type TreeScope } from "@/lib/strategy/tree";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Driver tree" };

/**
 * Links from the brief and the scorecard open a box: /strategy/tree?node=…&scope=DE&weeks=4. ?dataset=<id>
 * shows an imported dataset's tree (slice 2.0b). Unknown values are ignored.
 */
export default async function DriverTreePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const datasetId = one(q.dataset);
  const imported = datasetId && listImports().includes(datasetId) ? getImportTree(datasetId) : null;
  const tree = imported ?? getStrategyTree();
  const scope = ["All", ...tree.countries.map((c) => c.code)].find((s) => s === one(q.scope)) as TreeScope | undefined;
  const weeks = TREE_PERIODS.find((w) => String(w) === one(q.weeks));
  const node = tree.snapshots[0]?.boxes.some((b) => b.id === one(q.node)) ? one(q.node) : undefined;
  return (
    <div>
      <PageHeader
        title="Driver tree"
        lead="Solid boxes multiply back to the one on their left. Dashed boxes explain a number without being part of the sum. Pink blocks are the levers a team can pull."
        how={howFor("/strategy/tree")}
      >
        {imported && <Badge tone="warn">{tree.dataset.label}</Badge>}
      </PageHeader>
      {imported ? (
        <>
          <p className="mb-6 text-[14px] text-muted">
            Imported from CSV through a column mapping, with the same model and code as the Kestrel tree.{" "}
            <Link href="/strategy/tree" className="font-bold text-fg underline">Back to Kestrel</Link> · <Link href="/import" className="font-bold text-fg underline">Import checks</Link>
          </p>
          <DriverTree key={tree.dataset.id} artifact={tree} initial={{ scope, node, weeks }} />
        </>
      ) : (
        <>
          <IncidentNote incidents={strategyIncidents()} />
          <TreeView key={`${node}-${scope}-${weeks}`} shipped={tree} shippedModel={DEFAULT_STRATEGY} initial={{ scope, node, weeks }} />
        </>
      )}
    </div>
  );
}
