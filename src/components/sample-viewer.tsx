"use client";

import { useEffect, useState } from "react";
import { useApp } from "./providers";
import { Badge, Pill, Table } from "./ui";

export function SampleViewer({ tables }: { tables: { id: string; label: string }[] }) {
  const { post, role } = useApp();
  const [table, setTable] = useState(tables[0].id);
  const [data, setData] = useState<{ masked: boolean; pii: string[]; rows: Record<string, unknown>[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    post<{ masked: boolean; pii: string[]; rows: Record<string, unknown>[] }>("/api/samples", { table })
      .then((d) => live && (setData(d), setError(null)))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [table, role, post]);

  const cols = data?.rows[0] ? Object.keys(data.rows[0]) : [];
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tables.map((t) => (
          <Pill key={t.id} active={t.id === table} onClick={() => setTable(t.id)}>
            {t.label}
          </Pill>
        ))}
        {data && (
          <span className="ml-auto">
            {data.masked ? <Badge tone="warn" className="max-sm:whitespace-normal">PII masked for your role. Switch to Data steward to see raw values.</Badge> : <Badge tone="violet">Steward view: raw values</Badge>}
          </span>
        )}
      </div>
      {error && <p className="text-[13px] text-s8">{error}</p>}
      {data && (
        <Table
          dense
          className="max-h-[420px]"
          columns={cols.map((c) => (
            <span key={c} className="font-mono normal-case tracking-normal">
              {c}
              {data.pii.includes(c) && <span className="ml-1 text-warn">•</span>}
            </span>
          ))}
          rows={data.rows.slice(0, 25).map((r) =>
            cols.map((c) => {
              const v = r[c];
              return v === null || v === "" ? (
                <span className="text-faint italic">null</span>
              ) : (
                <span className="whitespace-pre font-mono text-[12px]">{typeof v === "boolean" ? String(v) : JSON.stringify(v).replace(/^"|"$/g, "")}</span>
              );
            }),
          )}
        />
      )}
      <p className="mt-2 text-[12px] text-faint">First 25 rows of the raw extract, before any checks. Whitespace and casing are preserved so defects stay visible. A dot marks a PII column.</p>
    </div>
  );
}
