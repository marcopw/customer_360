"use client";

import Link from "next/link";
import { useState } from "react";
import { LOGICAL_ENTITIES } from "@/lib/models/logical";
import type { TableProfile } from "@/lib/models/profile-schema";
import { CONTRACTS } from "@/lib/quality/contracts";
import { useApp } from "./providers";
import { Badge, Card, num, pct, Pill, Table } from "./ui";

/** Which logical entity carries each ontology class. */
const CLASS_TO_ENTITY: Record<string, string> = {
  customer: "golden_profile",
  order: "order",
  product_category: "order",
  support_ticket: "interaction",
  email_engagement: "interaction",
  web_session: "interaction",
  loyalty_membership: "golden_profile",
  source_record: "identity_record",
  household: "household",
};

const entityLabel = (id: string) => LOGICAL_ENTITIES.find((e) => e.id === id)?.label ?? id;
const code = (t: string) => (
  <code key={t} className="mr-1 inline-block rounded bg-fg/10 px-1 text-[12px]">
    {t}
  </code>
);

export function DataModels({ schema }: { schema: TableProfile[] }) {
  const { ontology } = useApp();
  const [table, setTable] = useState(schema[0]?.table ?? "");
  const t = schema.find((s) => s.table === table);
  const contract = CONTRACTS.find((c) => c.table === table);

  return (
    <div className="flex flex-col gap-6">
      <Card title="How the three levels connect" subtitle={`Each business concept in the active ontology (${ontology.label.split(" · ")[0]}) is carried by a logical entity, which is built from physical tables.`}>
        <Table
          dense
          columns={["Conceptual: business concept", "Logical: entity", "Physical: source tables"]}
          rows={ontology.classes.map((c) => [
            <span key="c" className="font-bold">
              {c.label}
            </span>,
            <span key="l">{CLASS_TO_ENTITY[c.id] ? entityLabel(CLASS_TO_ENTITY[c.id]) : "Not modelled yet"}</span>,
            <span key="p">{c.sourceTables.length ? c.sourceTables.map(code) : <span className="text-muted">Derived, no source table</span>}</span>,
          ])}
        />
      </Card>

      <Card
        title="Conceptual model: the ontology"
        subtitle="What the business means by each term. The agent, the audience builder and the knowledge graph all read this, and every property is bound to a column of the profile summary table."
        action={
          <Link href="/ontology" className="text-[13px] font-bold underline decoration-pink decoration-2 underline-offset-2">
            Edit in the ontology studio
          </Link>
        }
      >
        <div className="grid gap-4 xl:grid-cols-2">
          <Table
            dense
            columns={["Concept", "Meaning", "Owner", "Properties"]}
            rows={ontology.classes.map((c) => [
              <span key="l" className="font-bold">
                {c.label}
              </span>,
              <span key="d" className="text-muted">
                {c.description}
              </span>,
              <span key="o">{c.owner}</span>,
              <span key="n" className="tabular-nums">
                {ontology.properties.filter((p) => p.classId === c.id).length}
              </span>,
            ])}
          />
          <Table
            dense
            columns={["From", "Relation", "To", "Cardinality"]}
            rows={ontology.relations.map((r) => [
              <span key="f">{ontology.classes.find((c) => c.id === r.from)?.label ?? r.from}</span>,
              <span key="l" className="font-bold">
                {r.label}
              </span>,
              <span key="t">{ontology.classes.find((c) => c.id === r.to)?.label ?? r.to}</span>,
              <span key="c">{r.cardinality}</span>,
            ])}
          />
        </div>
        <details className="mt-4 text-[13px]">
          <summary className="cursor-pointer font-bold">Show the {ontology.properties.length} properties and the column each is bound to</summary>
          <Table
            className="mt-2"
            dense
            columns={["Property", "Concept", "Type", "Personal data", "Bound to column"]}
            rows={ontology.properties.map((p) => [
              <span key="l" className="font-bold">
                {p.label}
              </span>,
              <span key="c">{ontology.classes.find((c) => c.id === p.classId)?.label ?? p.classId}</span>,
              <span key="t">{p.datatype}</span>,
              p.pii === "none" ? <span key="p" className="text-muted">No</span> : <Badge key="p" tone="warn">{p.pii}</Badge>,
              code(`profile_summary.${p.binding}`),
            ])}
          />
        </details>
      </Card>

      <Card title="Logical model: what the platform builds" subtitle="Entities and their keys, independent of storage. Staging standardises the sources, the core layer resolves identities, and the consumption layer serves the app.">
        <Table
          dense
          columns={["Entity", "Layer", "Key", "Main attributes", "Relations", "Built from"]}
          rows={LOGICAL_ENTITIES.map((e) => [
            <span key="l" className="block min-w-[140px]">
              <span className="font-bold">{e.label}</span>
              <span className="mt-0.5 block text-[12px] text-muted">{e.description}</span>
            </span>,
            <Badge key="y" tone={e.layer === "Core" ? "brand" : e.layer === "Staging" ? "neutral" : "good"}>
              {e.layer}
            </Badge>,
            <span key="k" className="whitespace-nowrap">
              {e.key}
            </span>,
            <span key="a" className="block min-w-[180px] text-muted">
              {e.attributes.join(", ")}
            </span>,
            <span key="r" className="block min-w-[160px]">
              {e.relations.map((r) => (
                <span key={r.to + r.label} className="block">
                  {r.label} <span className="font-bold">{entityLabel(r.to)}</span> ({r.cardinality})
                </span>
              ))}
            </span>,
            <span key="b">{e.builtFrom.map((b) => (LOGICAL_ENTITIES.some((x) => x.id === b) ? <span key={b} className="mr-1 font-bold">{entityLabel(b)}</span> : code(b)))}</span>,
          ])}
        />
      </Card>

      <Card
        title="Physical model: tables as stored"
        subtitle="Profiled from the data on every pipeline run, next to the type each data contract declares. A difference between the two is schema drift that the owner of the source has to fix or the contract has to accept."
      >
        <div className="mb-3 flex flex-wrap gap-1.5">
          {schema.map((s) => (
            <Pill key={s.table} active={s.table === table} onClick={() => setTable(s.table)}>
              {s.table}
            </Pill>
          ))}
        </div>
        {t && (
          <>
            <p className="mb-3 text-[13px] text-muted">
              <span className="font-bold text-fg">{num(t.rows)} rows</span>, {t.columns.length} columns.{" "}
              {contract
                ? `System: ${contract.system} (like ${contract.vendorLike}). Primary key ${contract.primaryKey}. Owner: ${contract.owner}.`
                : t.table === "profile_summary"
                  ? "Built by the pipeline, one row per golden profile. This is the table the agent and the audience builder query."
                  : "Event stream without a data contract yet: a gap worth closing."}
            </p>
            <Table
              dense
              columns={["Column", "Declared type", "Observed type", "Empty", "Distinct values", "Personal data", "Description"]}
              rows={t.columns.map((c) => {
                const spec = contract?.fields.find((f) => f.name === c.name);
                const drift = spec && c.observed !== "empty" && c.observed !== spec.type;
                return [
                  code(c.name),
                  <span key="d">{spec ? spec.type : <span className="text-muted">Not in a contract</span>}</span>,
                  <span key="o" className="flex flex-wrap items-center gap-1">
                    {c.observed}
                    {drift && <Badge tone="warn">Differs</Badge>}
                  </span>,
                  <span key="n" className="tabular-nums">
                    {pct(c.nullPct)}
                  </span>,
                  <span key="v" className="tabular-nums">
                    {num(c.distinct)}
                  </span>,
                  spec ? spec.pii === "none" ? <span key="p" className="text-muted">No</span> : <Badge key="p" tone="warn">{spec.pii}</Badge> : <span key="p" className="text-muted">Unknown</span>,
                  <span key="x" className="block min-w-[200px] text-muted">
                    {spec?.description ?? ""}
                  </span>,
                ];
              })}
            />
          </>
        )}
      </Card>
    </div>
  );
}
