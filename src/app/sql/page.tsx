import type { Metadata } from "next";
import { SqlConsole } from "@/components/sql-console";
import { PageHeader } from "@/components/ui";
import { getCatalog } from "@/lib/server/db";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "SQL console" };

export default async function SqlPage() {
  const catalog = await getCatalog();
  return (
    <div>
      <PageHeader title="SQL console" lead="Read only. Your role decides which tables you can query." how={howFor("/sql")} />
      <SqlConsole layers={catalog.layers} tables={catalog.tables} />
    </div>
  );
}
