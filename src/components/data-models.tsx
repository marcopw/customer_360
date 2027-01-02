"use client";

import { viewsOf } from "@/lib/ontology/views";
import { rowsWords } from "@/lib/ontology/rows";
import Link from "next/link";
import { useState } from "react";
import { LOGICAL_ENTITIES } from "@/lib/models/logical";
import type { TableProfile } from "@/lib/models/profile-schema";
import type { CatalogTable, LayerInfo } from "@/lib/warehouse/layers";
import { CONTRACTS } from "@/lib/quality/contracts";
import { useApp } from "./providers";
import { Badge, Card, num, pct, Pill, Table } from "./ui";
import { fixed } from "@/lib/money";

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

export interface Catalog {
  layers: LayerInfo[];
  tables: CatalogTable[];
  bytes: number;
  version: string;
}

/** Does the type DuckDB inferred from the data match the type the contract declares? */
const fitsDeclared = (duck: string, declared: string) => {
  const t = duck.toUpperCase();
  if (declared === "string") return t === "VARCHAR";
  if (declared === "number") return /INT|DOUBLE|DECIMAL|FLOAT/.test(t);
  if (declared === "date" || declared === "datetime") return t.startsWith("DATE") || t.startsWith("TIMESTAMP");
  if (declared === "boolean") return t === "BOOLEAN";
  return true;
};

const entityLabel = (id: string) => LOGICAL_ENTITIES.find((e) => e.id === id)?.label ?? id;
const code = (t: string) => (
  <code key={t} className="mr-1 inline-block rounded bg-fg/10 px-1 text-[12px]">
    {t}
  </code>
);

export function DataModels({ schema, catalog }: { schema: TableProfile[]; catalog: Catalog }) {
  const { ontology } = useApp();
  const [layer, setLayer] = useState("raw");
  const inLayer = catalog.tables.filter((x) => x.schema === layer);
  const [tableName, setTableName] = useState(inLayer[0]?.name ?? "");
  const pickLayer = (l: string) => {
    setLayer(l);
    setTableName(catalog.tables.find((x) => x.schema === l)?.name ?? "");
  };
  const layerInfo = catalog.layers.find((l) => l.schema === layer);
  const dt = inLayer.find((x) => x.name === tableName);
  const profiled = layer === "raw" ? schema.find((s) => s.table === tableName) : undefined;
  const contract = layer === "raw" || layer === "staging" ? CONTRACTS.find((c) => c.table === tableName) : undefined;

  return (
    <div className="flex flex-col gap-6">
      <Card title="Revenue driver tree" subtitle="The strategy model says how net revenue breaks into orders, customers and order value, and which levers may move those drivers.">
        <Link href="/strategy/tree" className="text-[14px] font-bold underline">
          Open the driver tree, with values, changes and a why check per box
        </Link>
      </Card>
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
              p.binding === "planned" ? <Badge key="b" tone="warn">planned, no column yet</Badge> : p.rows ? code(rowsWords(p.rows)) : code(p.binding.startsWith("order.") ? `order_facts.${p.binding.slice(6)}` : `profile_summary.${p.binding}`),
            ])}
          />
        </details>
        <details className="mt-2 text-[13px]">
          <summary className="cursor-pointer font-bold">Show the {viewsOf(ontology).length} dated views and how each connects to the customer</summary>
          <Table
            className="mt-2"
            dense
            columns={["View", "What one row is", "Connected by", "Columns"]}
            rows={viewsOf(ontology).map((v) => [
              <span key="l" className="font-bold">
                {v.label}
              </span>,
              <span key="d" className="text-muted">{v.description}</span>,
              <span key="r">{v.relation ? `Customer ${ontology.relations.find((r) => r.id === v.relation)?.label ?? ""} · ${v.key}` : "The customer itself"}</span>,
              <span key="c">{v.columns.map((c) => c.id).join(", ")}</span>,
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
        title="Physical model: the DuckDB warehouse"
        subtitle={`Read live from DuckDB's own catalogue (${catalog.version}, ${fixed(catalog.bytes / 1e6, 1)} MB file). One schema per layer, as a dbt project on Snowflake or Databricks would lay it out. For raw tables the type DuckDB inferred is shown next to the type the data contract declares: a difference is schema drift.`}
      >
        <div className="mb-2 flex flex-wrap gap-1.5">
          {catalog.layers.map((l) => (
            <Pill key={l.schema} active={l.schema === layer} onClick={() => pickLayer(l.schema)}>
              {l.label}
            </Pill>
          ))}
        </div>
        {layerInfo && (
          <p className="mb-3 text-[13px] text-muted">
            {code(layerInfo.schema)} {layerInfo.description} <span className="font-bold text-fg">Readable by: {layerInfo.audience}.</span>
          </p>
        )}
        <div className="mb-3 flex flex-wrap gap-1.5">
          {inLayer.map((x) => (
            <Pill key={x.name} active={x.name === tableName} onClick={() => setTableName(x.name)}>
              {x.name}
              {x.kind === "view" ? " (view)" : ""}
            </Pill>
          ))}
        </div>
        {dt && (
          <>
            <p className="mb-3 text-[13px] text-muted">
              <span className="font-bold text-fg">
                {dt.schema}.{dt.name}
              </span>
              {dt.rows !== null ? `, ${num(dt.rows)} rows` : ", view"}, {dt.columns.length} columns. {dt.comment ?? ""}
              {contract ? ` Owner: ${contract.owner}. Primary key ${contract.primaryKey}.` : ""}
            </p>
            <Table
              dense
              columns={profiled ? ["Column", "DuckDB type", "Declared type", "Empty", "Distinct values", "Personal data", "Description"] : ["Column", "DuckDB type", "Nullable", "Description"]}
              rows={dt.columns.map((c) => {
                if (!profiled) return [code(c.name), <span key="t" className="font-mono text-[12px]">{c.type}</span>, <span key="n" className="text-muted">{c.nullable ? "Yes" : "No"}</span>, <span key="x" className="block min-w-[200px] text-muted">{c.comment ?? ""}</span>];
                const spec = contract?.fields.find((f) => f.name === c.name);
                const prof = profiled.columns.find((x) => x.name === c.name);
                const drift = spec && prof && prof.observed !== "empty" && !fitsDeclared(c.type, spec.type);
                return [
                  code(c.name),
                  <span key="o" className="flex flex-wrap items-center gap-1 font-mono text-[12px]">
                    {c.type}
                    {drift && <Badge tone="warn">Differs</Badge>}
                  </span>,
                  <span key="d">{spec ? spec.type : <span className="text-muted">Not in a contract</span>}</span>,
                  <span key="e" className="tabular-nums">
                    {prof ? pct(prof.nullPct) : ""}
                  </span>,
                  <span key="v" className="tabular-nums">
                    {prof ? num(prof.distinct) : ""}
                  </span>,
                  spec ? spec.pii === "none" ? <span key="p" className="text-muted">No</span> : <Badge key="p" tone="warn">{spec.pii}</Badge> : <span key="p" className="text-muted">Unknown</span>,
                  <span key="x" className="block min-w-[200px] text-muted">
                    {spec?.description ?? c.comment ?? ""}
                  </span>,
                ];
              })}
            />
            <p className="mt-3 text-[13px] text-muted">
              Query it yourself in the <Link href="/sql" className="font-bold text-fg underline">SQL console</Link>. Analysts and marketers only see their masked views; data stewards see every layer.
            </p>
          </>
        )}
      </Card>
    </div>
  );
}
