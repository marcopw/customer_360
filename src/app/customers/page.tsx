import type { Metadata } from "next";
import { CustomerList } from "@/components/customer-list";
import { Badge, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Customer profiles" };

export default function CustomersPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Customer 360"
        title="One golden profile per real person"
        lead="Each profile is assembled from every record that resolved to the same person, with survivorship rules choosing the best value and lineage kept for every attribute. Behaviour from orders, loyalty, support, email and web is rolled up into RFM, lifecycle segment, lifetime value, churn risk and a next best action."
      >
        <Badge tone="warn">PII masked by role</Badge>
      </PageHeader>
      <CustomerList />
    </div>
  );
}
