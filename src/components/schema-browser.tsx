"use client";

import clsx from "clsx";
import { ChevronRight, Lock, Table2, Eye } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { Role } from "@/lib/ontology/types";
import { ROLE_SCHEMAS, type CatalogTable, type LayerInfo } from "@/lib/warehouse/layers";
import { num } from "./ui";

/**
 * The structure of the warehouse at a glance: one block per layer, in pipeline order, with every
 * table and view, its row count and its columns. Clicking a table writes a query for it.
 * Layers the current role cannot read are shown, locked, so the structure is visible to everyone.
 */
export function SchemaBrowser({ layers, tables, role, onPick }: { layers: LayerInfo[]; tables: CatalogTable[]; role: Role; onPick: (sql: string, run: boolean) => void }) {
  const readable = ROLE_SCHEMAS[role];
  const [openLayer, setOpenLayer] = useState<string | null>(readable[0]);
  const [openTable, setOpenTable] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const bySchema = useMemo(() => {
    const m = new Map<string, CatalogTable[]>();
    for (const t of tables) {
      if (q && !`${t.schema}.${t.name} ${t.columns.map((c) => c.name).join(" ")}`.toLowerCase().includes(q.toLowerCase())) continue;
      m.set(t.schema, [...(m.get(t.schema) ?? []), t]);
    }
    return m;
  }, [tables, q]);

  return (
    <div className="flex flex-col gap-2">
      <label className="block">
        <span className="sr-only">Find a table or column</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a table or column" className="w-full rounded-full border-2 border-fg/30 bg-panel px-3 py-1.5 text-[13px] text-fg outline-none focus:border-fg" />
      </label>
      <ol className="flex flex-col gap-1.5">
        {layers.map((l, i) => {
          const list = bySchema.get(l.schema) ?? [];
          const can = readable.includes(l.schema);
          const isOpen = openLayer === l.schema || (q !== "" && list.length > 0);
          if (q && list.length === 0) return null;
          return (
            <li key={l.schema} className={clsx("rounded-xl border-[1.5px]", can ? "border-fg/40 bg-panel" : "border-line bg-panel-2/40")}>
              <button type="button" onClick={() => setOpenLayer(isOpen ? null : l.schema)} aria-expanded={isOpen} className="flex w-full items-center gap-2 px-3 py-2 text-left">
                <span className={clsx("flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold", i < 4 ? "bg-fg text-paper" : l.schema === "answer_key" ? "bg-yellow text-fg" : "bg-teal text-fg")}>{i < 4 ? i + 1 : l.schema === "answer_key" ? "K" : "R"}</span>
                <span className="flex-1">
                  <span className="text-[13.5px] font-bold text-fg">{l.label}</span> <span className="font-mono text-[11.5px] text-faint">{l.schema}</span>
                  <span className="block text-[11.5px] text-muted">
                    {list.length} {list.length === 1 ? "object" : "objects"} · {l.audience}
                  </span>
                </span>
                {!can && <Lock size={13} className="text-faint" aria-label="Not readable with your role" />}
                <ChevronRight size={14} className={clsx("text-faint transition", isOpen && "rotate-90")} aria-hidden />
              </button>
              {isOpen && (
                <div className="border-t border-line px-2 pb-2 pt-1.5">
                  <p className="px-1 pb-1.5 text-[11.5px] leading-snug text-muted">{l.description}</p>
                  <ul className="flex flex-col">
                    {list.map((t) => {
                      const id = `${t.schema}.${t.name}`;
                      const tOpen = openTable === id;
                      return (
                        <li key={id}>
                          <div className="group flex items-center gap-1.5 rounded-lg px-1 py-1 hover:bg-yellow/30">
                            <button type="button" onClick={() => setOpenTable(tOpen ? null : id)} aria-expanded={tOpen} aria-label={`Show columns of ${id}`} className="text-faint">
                              <ChevronRight size={12} className={clsx("transition", tOpen && "rotate-90")} />
                            </button>
                            {t.kind === "view" ? <Eye size={12} className="text-faint" aria-hidden /> : <Table2 size={12} className="text-faint" aria-hidden />}
                            <button
                              type="button"
                              title={t.comment ?? undefined}
                              onClick={() => onPick(`SELECT *\nFROM ${id}\nLIMIT 20`, can)}
                              className="flex-1 truncate text-left font-mono text-[12px] text-fg"
                            >
                              {t.name}
                            </button>
                            <span className="font-mono text-[11px] tabular-nums text-faint">{t.rows === null ? "view" : num(t.rows)}</span>
                          </div>
                          {tOpen && (
                            <div className="mb-1 ml-5 border-l-2 border-line pl-2">
                              {t.comment && <p className="py-1 text-[11.5px] leading-snug text-muted">{t.comment}</p>}
                              <ul>
                                {t.columns.map((c) => (
                                  <li key={c.name} className="py-1 text-[11.5px]">
                                    <span className="flex items-baseline gap-2">
                                      <span className="font-mono text-fg">{c.name}</span>
                                      <span className="ml-auto font-mono text-faint">{c.type.toLowerCase()}</span>
                                    </span>
                                    {c.comment && <span className="block leading-snug text-muted">{c.comment}</span>}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {!can && <p className="px-1 pt-1 text-[11.5px] text-muted">Your role sees the structure but cannot query this layer. Switch to Data steward in the top bar.</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <Link href="/models" className="px-1 text-[12.5px] font-bold text-fg underline decoration-pink decoration-2 underline-offset-2">
        See how these tables map to the data model
      </Link>
    </div>
  );
}
