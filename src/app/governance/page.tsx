import type { Metadata } from "next";
import { Badge, Card, PageHeader, Table } from "@/components/ui";
import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { CONTRACTS } from "@/lib/quality/contracts";

export const metadata: Metadata = { title: "Policies" };

export default function GovernancePage() {
  const o = DEFAULT_ONTOLOGY;
  const piiFields = CONTRACTS.flatMap((c) => c.fields.filter((f) => f.pii !== "none").map((f) => ({ system: c.system, table: c.table, ...f })));
  const masks = (r: string) => o.policies.some((p) => p.kind === "mask_pii" && p.roles.includes(r as never));

  const matrix: [string, boolean, boolean, boolean][] = [
    ["See names, emails, phones, postcodes", !masks("analyst"), !masks("marketer"), !masks("steward")],
    ["See raw source rows unmasked", false, false, true],
    ["See names in the matching workbench", false, false, true],
    ["Ask the agent aggregate questions", true, true, true],
    ["Export audience IDs (consent enforced)", true, true, true],
    ["See breakdown groups under 5 people", false, false, true],
    ["Draft ontology changes in the studio", true, true, true],
    ["Promote a version to production (review and eval gate)", false, false, true],
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Trust"
        title="Governance designed in, not bolted on"
        lead="Personal data is classified at the contract, masked at the server according to the ontology's policies, minimised in every export and never sent to a language model unmasked. The same rules govern the screens, the API, the audience builder and both agent engines."
      >
        <Badge tone="good">GDPR (AVG) and ePrivacy aware</Badge>
        <Badge>Synthetic data only</Badge>
      </PageHeader>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Who can see and do what" subtitle={`Derived from the policies of ${o.label}. Switch role in the top bar to experience each column.`}>
          <Table
            columns={["Capability", "Analyst", "Marketer", "Data steward"]}
            rows={matrix.map(([cap, a, m, s]) => [
              <span key="c" className="text-fg">{cap}</span>,
              ...[a, m, s].map((v, i) => (v ? <Badge key={i} tone="good">✓ Yes</Badge> : <Badge key={i}>✕ No</Badge>)),
            ])}
          />
        </Card>
        <Card title="Policies in force" subtitle="Enforced in the executor that every engine must call. A language model cannot talk its way around them because it never touches the data directly.">
          <ul className="flex flex-col gap-3">
            {o.policies.map((p) => (
              <li key={p.id} className="rounded-xl border border-line bg-panel-2/40 p-3.5">
                <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium text-fg">
                  {p.label} <span className="font-mono text-[11px] text-faint">{p.id}</span>
                </p>
                <p className="mt-1 text-[13px] text-muted">{p.description}</p>
                <p className="mt-1.5 text-[12px] text-faint">Applies to: {p.roles.join(", ")}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="mt-6" title="Personal data catalogue" subtitle={`${piiFields.length} PII fields declared across ${CONTRACTS.length} data contracts. Classification lives with the producer, so it travels with the data.`}>
        <Table
          dense
          className="max-h-[380px]"
          columns={["System", "Field", "Class", "Description"]}
          rows={piiFields.map((f) => [
            f.system,
            <span key="f" className="font-mono text-[12px]">{f.name}</span>,
            <Badge key="c" tone={f.pii === "sensitive" ? "bad" : "warn"}>{f.pii}</Badge>,
            <span key="d" className="text-muted">{f.description}</span>,
          ])}
        />
      </Card>
    </div>
  );
}
