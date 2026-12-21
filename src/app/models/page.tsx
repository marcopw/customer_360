import type { Metadata } from "next";
import { DataModels } from "@/components/data-models";
import { Badge, PageHeader } from "@/components/ui";
import { getMeta } from "@/lib/server/artifacts";
import { getCatalog } from "@/lib/server/db";


export const metadata: Metadata = { title: "Data models" };

export default async function ModelsPage() {
  const meta = getMeta();
  const catalog = await getCatalog();
  return (
    <div>
      <PageHeader
        eyebrow="Data foundation"
        title="One model, three levels"
        lead="The conceptual model is what the business means, the logical model is what the platform builds, and the physical model is what is actually stored. The revenue metric tree sits with the conceptual model: it says how net revenue breaks into orders, customers and order value, and which levers may move those drivers."
      >
        <Badge tone="brand">DuckDB, {catalog.tables.filter((t) => t.kind === "table").length} tables and {catalog.tables.filter((t) => t.kind === "view").length} views</Badge>
        <Badge>Rebuilt and profiled on every run</Badge>
      </PageHeader>
      <DataModels schema={meta.schema} catalog={catalog} />
    </div>
  );
}
