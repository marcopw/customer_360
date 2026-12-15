"use client";

import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import type { Role } from "@/lib/ontology/types";
import { ROLE_SCHEMAS, type CatalogTable, type LayerInfo } from "@/lib/warehouse/layers";
import { SchemaBrowser } from "./schema-browser";
import { useApp } from "./providers";
import { Badge, Card, num, Pill, Table } from "./ui";

interface Result {
  columns: { name: string; type: string }[];
  rows: unknown[][];
  truncated: boolean;
  ms: number;
}

const EXAMPLES: Record<Role, { label: string; sql: string }[]> = {
  analyst: [
    { label: "Revenue by country", sql: "SELECT * FROM country_summary" },
    { label: "Segments", sql: "SELECT * FROM segment_summary" },
    { label: "Masked customers", sql: "SELECT id, name, email, phone, city, segment, clv\nFROM customers\nORDER BY clv DESC\nLIMIT 20" },
    { label: "Monthly revenue", sql: "SELECT date_trunc('month', CAST(order_date AS DATE)) AS month,\n       round(sum(total_eur - discount_eur)) AS net_revenue_eur\nFROM orders\nWHERE status = 'fulfilled'\nGROUP BY 1 ORDER BY 1" },
    { label: "Try the raw layer", sql: "SELECT * FROM raw.crm_contacts LIMIT 5" },
  ],
  marketer: [
    { label: "Email audience", sql: "SELECT segment, count(*) AS emailable\nFROM email_audience\nGROUP BY segment ORDER BY emailable DESC" },
    { label: "Lapsed in Amsterdam", sql: "SELECT id, name, email, nba_rule, nba\nFROM email_audience\nWHERE segment = 'Lapsed' AND city = 'Amsterdam'" },
    { label: "Next best actions", sql: "SELECT nba_rule, nba, count(*) AS customers\nFROM customers\nGROUP BY ALL ORDER BY customers DESC" },
    { label: "Try a write", sql: "DELETE FROM customers" },
  ],
  steward: [
    { label: "Rows per layer", sql: "SELECT schema_name, table_name, estimated_size AS rows\nFROM duckdb_tables()\nORDER BY schema_name, table_name" },
    { label: "Why rows were quarantined", sql: "SELECT \"table\", check_id, count(*) AS rows\nFROM staging.quarantine\nGROUP BY ALL ORDER BY rows DESC" },
    { label: "Strongest matches across systems", sql: "SELECT p.record_a, p.record_b, p.match_weight, p.blocking_rules\nFROM core.match_pairs p\nWHERE split_part(p.record_a, ':', 1) <> split_part(p.record_b, ':', 1)\nORDER BY p.match_weight DESC\nLIMIT 20" },
    { label: "Over-merged profiles (answer key)", sql: "SELECT l.profile_id, count(DISTINCT k.person_id) AS real_people, list(DISTINCT k.person_id) AS people\nFROM core.record_lineage l\nJOIN answer_key.record_person k USING (record_key)\nGROUP BY l.profile_id\nHAVING real_people > 1" },
    { label: "Raw vs standardised phone", sql: "SELECT c.crm_id, c.phone AS raw_phone, s.phone AS e164\nFROM raw.crm_contacts c\nJOIN staging.identity_records s ON s.key = 'crm:' || c.crm_id\nWHERE c.phone IS NOT NULL\nLIMIT 15" },
  ],
};

const cell = (v: unknown) => {
  if (v === null || v === undefined) return <span className="text-faint">null</span>;
  if (typeof v === "number") return <span className="tabular-nums">{Number.isInteger(v) ? num(v) : v.toLocaleString("nl-NL", { maximumFractionDigits: 3 })}</span>;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "object") return <span className="font-mono text-[12px]">{JSON.stringify(v)}</span>;
  return String(v);
};

export function SqlConsole({ layers, tables }: { layers: LayerInfo[]; tables: CatalogTable[] }) {
  const { post, role } = useApp();
  const [sql, setSql] = useState(EXAMPLES[role][0].sql);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSql(EXAMPLES[role][0].sql);
    setResult(null);
    setError(null);
  }, [role]);

  const run = async (text = sql) => {
    setBusy(true);
    setError(null);
    try {
      setResult(await post<Result>("/api/sql", { sql: text }));
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : "Query failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
      <Card title="Warehouse structure" subtitle="Every layer the pipeline writes, in order. Click a table to query it; open it to see its columns." className="lg:sticky lg:top-20">
        <SchemaBrowser
          layers={layers}
          tables={tables}
          role={role}
          onPick={(text, canRun) => {
            setSql(text);
            if (canRun) void run(text);
            else {
              setResult(null);
              setError(null);
            }
          }}
        />
      </Card>
    <div className="flex min-w-0 flex-col gap-6">
      <Card
        title="Query"
        subtitle={
          <>
            Role <span className="font-bold text-fg">{role}</span> can read: {ROLE_SCHEMAS[role].join(", ")}. Unqualified table names resolve in the <code>{ROLE_SCHEMAS[role][0]}</code> schema. Change the role in the top bar.
          </>
        }
      >
        <div className="mb-3 flex flex-wrap gap-1.5">
          {EXAMPLES[role].map((x) => (
            <Pill
              key={x.label}
              active={x.sql === sql}
              onClick={() => {
                setSql(x.sql);
                void run(x.sql);
              }}
            >
              {x.label}
            </Pill>
          ))}
        </div>
        <label htmlFor="sql" className="sr-only">
          SQL query
        </label>
        <textarea
          id="sql"
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void run();
          }}
          spellCheck={false}
          rows={Math.min(12, Math.max(4, sql.split("\n").length + 1))}
          className="w-full rounded-2xl border-2 border-fg bg-panel p-3 font-mono text-[13px] text-fg outline-none focus:ring-2 focus:ring-pink"
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-fg px-4 py-2 text-[13.5px] font-semibold text-paper transition hover:bg-pink hover:text-fg disabled:opacity-40"
          >
            <Play size={15} aria-hidden /> {busy ? "Running…" : "Run query"}
          </button>
          <span className="text-[12.5px] text-muted">Ctrl or Cmd + Enter also runs it.</span>
        </div>
      </Card>

      {error && (
        <Card title="Not run">
          <p role="alert" className="text-[13.5px] font-medium text-fg">
            {error}
          </p>
        </Card>
      )}

      {result && (
        <Card
          title={`${num(result.rows.length)} row${result.rows.length === 1 ? "" : "s"}`}
          subtitle={`${result.ms} ms in DuckDB${result.truncated ? ". Only the first 500 rows are shown." : "."}`}
          action={result.truncated ? <Badge tone="warn">Truncated</Badge> : undefined}
        >
          <Table
            dense
            className="max-h-[520px]"
            columns={result.columns.map((c) => (
              <span key={c.name} className="whitespace-nowrap">
                {c.name} <span className="font-mono text-[11px] font-normal text-faint">{c.type}</span>
              </span>
            ))}
            rows={result.rows.map((r) => r.map((v, i) => <span key={i}>{cell(v)}</span>))}
          />
        </Card>
      )}
    </div>
    </div>
  );
}
