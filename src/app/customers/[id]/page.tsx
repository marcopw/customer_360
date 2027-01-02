import type { Metadata } from "next";
import { CustomerDetail } from "@/components/customer-detail";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Customer profile" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CustomerDetail id={id} model={DEFAULT_STRATEGY} how={howFor("/customers/[id]")} />;
}
