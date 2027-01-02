import type { Metadata } from "next";
import { DataModels } from "@/components/data-models";
import { PageHeader } from "@/components/ui";
import { getMeta } from "@/lib/server/artifacts";
import { getCatalog } from "@/lib/server/db";
import { howFor } from "@/lib/server/how";


export const metadata: Metadata = { title: "Data models" };

export default async function ModelsPage() {
  const meta = getMeta();
  const catalog = await getCatalog();
  return (
    <div>
      <PageHeader title="Data models" lead="What the business means, what the platform builds and what is stored." how={howFor("/models")} />
      <DataModels schema={meta.schema} catalog={catalog} />
    </div>
  );
}
