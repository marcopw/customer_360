"use client";

import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ProfileLite, Segment } from "@/lib/profile/types";
import { SEGMENTS } from "@/lib/profile/types";
import { SimpleBars } from "./charts";
import { useApp } from "./providers";
import { Badge, Card, gbp, Pill, Table } from "./ui";

const SOURCE: Record<string, string> = { crm: "CRM", shop: "Shop", loyalty: "Loyalty", support: "Support", esp: "Email" };
type SortKey = "clv" | "revenue" | "churnRisk" | "records";

export function CustomerList() {
  const { post, role, ontology } = useApp();
  const [rows, setRows] = useState<ProfileLite[] | null>(null);
  const [masked, setMasked] = useState(true);
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState<Segment | "All">("All");
  const [multi, setMulti] = useState(false);
  const [sort, setSort] = useState<SortKey>("clv");
  const [page, setPage] = useState(0);
  const PAGE = 25;

  useEffect(() => {
    post<{ masked: boolean; rows: ProfileLite[] }>("/api/customers").then((d) => {
      setRows(d.rows);
      setMasked(d.masked);
    });
  }, [post, role, ontology.id]);

  const filtered = useMemo(() => {
    if (!rows) return [];
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => (seg === "All" || r.segment === seg) && (!multi || r.records > 2) && (!needle || r.id.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle) || (r.city ?? "").toLowerCase().includes(needle)))
      .sort((a, b) => (b[sort] as number) - (a[sort] as number));
  }, [rows, q, seg, multi, sort]);

  useEffect(() => {
    setPage(0);
  }, [q, seg, multi, sort]);

  const segCounts = useMemo(() => SEGMENTS.map((s) => ({ label: s, value: rows?.filter((r) => r.segment === s).length ?? 0 })), [rows]);
  const recCounts = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of rows ?? []) m.set(Math.min(r.records, 7), (m.get(Math.min(r.records, 7)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ label: k === 7 ? "7+" : String(k), value: v }));
  }, [rows]);

  if (!rows) return <div className="h-96 animate-pulse rounded-2xl bg-panel-2/40" aria-label="Loading profiles" />;
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const pages = Math.ceil(filtered.length / PAGE);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Profiles by lifecycle segment" subtitle="Rules are defined in the ontology and computed in the profile layer.">
          <SimpleBars data={segCounts} height={200} name="Profiles" />
        </Card>
        <Card title="Source records per golden profile" subtitle="Most people exist in three or more systems. This is the fragmentation the platform removes.">
          <SimpleBars data={recCounts} height={200} name="Profiles" color="#0093a6" />
        </Card>
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">Search profiles</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by ID, name or city"
              className="w-64 rounded-full border-2 border-fg/30 bg-panel py-2 pl-9 pr-3 text-[13.5px] text-fg outline-none placeholder:text-faint focus:border-fg"
            />
          </label>
          <Pill active={seg === "All"} onClick={() => setSeg("All")}>
            All
          </Pill>
          {SEGMENTS.map((s) => (
            <Pill key={s} active={seg === s} onClick={() => setSeg(s)}>
              {s}
            </Pill>
          ))}
          <Pill active={multi} onClick={() => setMulti(!multi)}>
            3+ source records
          </Pill>
          <label className="ml-auto flex items-center gap-2 text-[12.5px] text-muted">
            Sort by
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="rounded-xl border-2 border-fg/30 bg-panel px-2 py-1.5 text-fg outline-none">
              <option value="clv">Lifetime value</option>
              <option value="revenue">Revenue</option>
              <option value="churnRisk">Churn risk</option>
              <option value="records">Source records</option>
            </select>
          </label>
        </div>
        {masked && <p className="mb-3 text-[12.5px] text-muted">Names and contact details are masked for your role by the active ontology&apos;s PII policy. Switch to Data steward to unmask.</p>}
        <Table
          columns={["Profile", "Segment", "City", "Sources", "Orders", "Revenue", "CLV", "Churn risk", "Email consent", "Next best action"]}
          rows={shown.map((r) => [
            <Link key="n" href={`/customers/${r.id}`} className="block min-w-[150px] hover:text-brand">
              <span className="text-fg">{r.name}</span>
              <span className="block font-mono text-[11px] text-faint">{r.id}</span>
            </Link>,
            <Badge key="s" tone={r.segment === "Champion" || r.segment === "Loyal" ? "brand" : r.segment === "At risk" || r.segment === "Lapsed" ? "warn" : "neutral"}>
              {r.segment}
            </Badge>,
            r.city ?? "–",
            <span key="src" className="flex min-w-[130px] gap-0.5" aria-label={r.sources.map((s) => SOURCE[s]).join(", ")}>
              {r.sources.map((s) => (
                <span
                  key={s}
                  title={SOURCE[s]}
                  className="inline-flex h-6 min-w-6 items-center justify-center rounded-full border-[1.5px] border-fg px-1 text-[10px] font-bold text-fg"
                  style={{ background: ["#ffb3dc", "#9fe6ec", "#ffe58a", "#cdb8ef", "#9fe3c0", "#ffc49a"][Object.keys(SOURCE).indexOf(s) % 6] }}
                  aria-hidden
                >
                  {SOURCE[s].slice(0, 2)}
                </span>
              ))}
            </span>,
            <span key="o" className="tabular-nums">{r.orders}</span>,
            <span key="r" className="tabular-nums">{gbp(r.revenue)}</span>,
            <span key="c" className="tabular-nums">{gbp(r.clv)}</span>,
            <span key="ch" className={`tabular-nums ${r.churnBand === "high" ? "text-s8" : r.churnBand === "medium" ? "text-warn" : "text-muted"}`}>
              {Math.round(r.churnRisk * 100)}%
            </span>,
            r.emailConsent ? <Badge key="e" tone="good">✓ Yes</Badge> : <Badge key="e">{r.consentConflict ? "No · conflict" : "No"}</Badge>,
            <span key="nba" className="block min-w-[200px] text-muted"><span className="mr-1 font-bold text-fg" title="Deterministic rule from the next best action catalogue">{r.nbaRule}</span>{r.nba}</span>,
          ])}
        />
        <div className="mt-3 flex items-center justify-between text-[12.5px] text-muted">
          <span>
            {filtered.length.toLocaleString("en-GB")} profiles · page {page + 1} of {Math.max(1, pages)}
          </span>
          <span className="flex gap-2">
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="rounded-lg border border-line p-1.5 disabled:opacity-40" aria-label="Previous page">
              <ChevronLeft size={16} />
            </button>
            <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="rounded-lg border border-line p-1.5 disabled:opacity-40" aria-label="Next page">
              <ChevronRight size={16} />
            </button>
          </span>
        </div>
      </Card>
    </div>
  );
}
