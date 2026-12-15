import type { Metadata } from "next";
import { CustomerDetail } from "@/components/customer-detail";

export const metadata: Metadata = { title: "Customer profile" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CustomerDetail id={id} />;
}
