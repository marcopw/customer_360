import type { Metadata } from "next";
import { SqlConsole } from "@/components/sql-console";
import { Badge, PageHeader } from "@/components/ui";
import { getCatalog } from "@/lib/server/db";

export const metadata: Metadata = { title: "SQL console" };

export default async function SqlPage() {
  const catalog = await getCatalog();
  return (
    <div>
      <PageHeader
        eyebrow="Data foundation"
        title="Query the warehouse"
        lead="The pipeline writes every layer into one DuckDB file. This console runs read-only SQL on it, in the server, with the role you pick in the top bar. Analysts and marketers only reach their masked views; data stewards can read every layer down to the raw extracts."
      >
        <Badge tone="brand">DuckDB, read-only</Badge>
        <Badge>SELECT only, 500 rows, 5 seconds</Badge>
      </PageHeader>
      <SqlConsole layers={catalog.layers} tables={catalog.tables} />
    </div>
  );
}
