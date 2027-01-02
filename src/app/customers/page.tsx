import type { Metadata } from "next";
import { CustomerList } from "@/components/customer-list";
import { PageHeader } from "@/components/ui";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Customers" };

export default function CustomersPage() {
  return (
    <div>
      <PageHeader title="Customers" how={howFor("/customers")} />
      <CustomerList />
    </div>
  );
}
