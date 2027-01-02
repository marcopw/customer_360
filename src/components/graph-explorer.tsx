"use client";

import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Graph } from "@/lib/graph/build";
import { membersOf, overviewGraph, type SizeBy } from "@/lib/graph/overview";
import type { ProfileLite } from "@/lib/profile/types";
import { SERIES } from "./charts";
import { useApp } from "./providers";
import { SimilarCustomers } from "./similar-customers";
import { Badge, Card, eur, num, Pill, Table } from "./ui";
import { ForceGraph } from "./viz/force-graph";

export function GraphExplorer() {
  const { post, role, ontology } = useApp();
  const [stats, setStats] = useState<{ element: string; kind: "node" | "edge"; count: number; present: boolean }[]>([]);
  const [rows, setRows] = useState<ProfileLite[]>([]);
  const [focus, setFocus] = useState<string>("");
  const [graph, setGraph] = useState<Graph | null>(null);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"overview" | "customer">("overview");
  const [sizeBy, setSizeBy] = useState<SizeBy>("customers");
  const [picked, setPicked] = useState<string | null>(null);
  const overview = useMemo(() => (rows.length ? overviewGraph(ontology, rows, sizeBy) : null), [ontology, rows, sizeBy]);
  const members = useMemo(() => (picked ? membersOf(picked, rows, ontology).sort((a, b) => b.clv - a.clv) : []), [picked, rows, ontology]);
  const pickedNode = overview?.nodes.find((n) => n.id === picked);
  const openCustomer = (id: string) => {
    setFocus(id);
    setMode("customer");
    setQ("");
  };

  useEffect(() => {
    post<{ rows: typeof stats }>("/api/graph-stats").then((d) => setStats(d.rows));
  }, [post, ontology.id]);
  useEffect(() => {
    post<{ rows: ProfileLite[] }>("/api/customers").then((d) => {
      setRows(d.rows);
      // default focus: a multi-source customer in a household, the richest example
      setFocus((f) => f || (d.rows.find((r) => r.householdSize > 1 && r.records >= 4 && r.tickets > 0)?.id ?? d.rows[0]?.id ?? ""));
    });
  }, [post, role, ontology.id]);
  useEffect(() => {
    if (focus) post<Graph>(`/api/graph/${focus}`).then(setGraph);
  }, [focus, post, role, ontology.id]);

  const suggestions = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return [];
    return rows.filter((r) => r.id.toLowerCase().includes(n) || r.name.toLowerCase().includes(n)).slice(0, 6);
  }, [q, rows]);

  const nodes = stats.filter((s) => s.kind === "node");
  const edges = stats.filter((s) => s.kind === "edge");
  const totalNodes = nodes.reduce((s, x) => s + x.count, 0);
  const totalEdges = edges.reduce((s, x) => s + x.count, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_400px]">
        <Card
          title={mode === "overview" ? "The whole graph" : "One customer"}
          subtitle={
            mode === "overview"
              ? "Every segment, region, product category, source system and interaction type as one node, sized by what it holds. Line width shows how many customers connect. Click a node to list its customers."
              : "Two hops around one golden profile: its source records, orders, categories, interactions, household and similar customers. Point at a segment, city, tier or category to compare this customer with the others in it. Elements missing from the active ontology simply do not appear, which is what the agent experiences too."
          }
          action={
            <div className="relative flex flex-wrap items-center justify-end gap-2">
              <Pill active={mode === "overview"} onClick={() => setMode("overview")}>
                Overview
              </Pill>
              <Pill active={mode === "customer"} onClick={() => setMode("customer")}>
                One customer
              </Pill>
              <label className="relative block">
                <span className="sr-only">Find a customer</span>
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a customer" className="w-48 rounded-full border-2 border-fg/30 bg-panel py-1.5 pl-8 pr-2 text-[13px] text-fg outline-none focus:border-fg" />
              </label>
              {suggestions.length > 0 && (
                <ul className="absolute right-0 top-full z-10 mt-1 w-64 rounded-lg border border-line-2 bg-panel-2 p-1 shadow-xl">
                  {suggestions.map((s) => (
                    <li key={s.id}>
                      <button type="button" onClick={() => openCustomer(s.id)} className="w-full rounded px-2 py-1.5 text-left text-[13px] text-fg hover:bg-panel">
                        {s.name} <span className="font-mono text-[11px] text-faint">{s.id}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          }
        >
          {mode === "overview" ? (
            <>
              <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ["Customers", rows.length],
                  ["Source records", stats.find((x) => x.element === "Source record")?.count ?? 0],
                  ["Nodes", totalNodes],
                  ["Relationships", totalEdges],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border-2 border-fg/25 bg-panel px-3 py-1.5">
                    <p className="font-display text-xl tabular-nums text-fg">{num(Number(v))}</p>
                    <p className="text-[11px] uppercase tracking-wider text-faint">{k}</p>
                  </div>
                ))}
              </div>
              <div className="mb-2 flex items-center gap-2 text-[12.5px] text-muted">
                Size by
                <Pill active={sizeBy === "customers"} onClick={() => setSizeBy("customers")}>
                  Customers
                </Pill>
                <Pill active={sizeBy === "revenue"} onClick={() => setSizeBy("revenue")}>
                  Revenue
                </Pill>
              </div>
              {overview ? <ForceGraph graph={overview} focusId="all" height={600} spread={1.7} onSelect={(id) => setPicked(id === picked ? null : id)} selectedId={picked} /> : <div className="h-[560px] animate-pulse rounded-xl bg-panel-2/40" />}
            </>
          ) : graph ? (
            <>
              <ForceGraph graph={graph} focusId={focus} height={520} />
              <SimilarCustomers similar={graph.similar ?? []} />
            </>
          ) : (
            <div className="h-[520px] animate-pulse rounded-xl bg-panel-2/40" />
          )}
        </Card>

        <div className="flex flex-col gap-6">
          {mode === "overview" && pickedNode && (
            <Card title={pickedNode.label.split(" · ")[0]} subtitle={`${num(members.length)} customers, ${eur(members.reduce((s, r) => s + r.revenue, 0))} net revenue. Highest lifetime value first; open one to see their own graph.`}>
              <ul className="flex max-h-[340px] flex-col gap-1 overflow-y-auto scrollbar-thin pr-1">
                {members.slice(0, 100).map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => openCustomer(r.id)} className="flex w-full items-center gap-2 rounded-xl border-[1.5px] border-fg/20 bg-panel px-3 py-1.5 text-left text-[12.5px] hover:border-fg">
                      <span className="font-mono text-[11px] text-faint">{r.id}</span>
                      <span className="flex-1 truncate text-fg">{r.name}</span>
                      <span className="text-muted">{r.segment}</span>
                      <span className="w-20 text-right tabular-nums text-fg">{eur(r.clv)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {members.length > 100 && <p className="mt-2 text-[12px] text-faint">Showing the top 100. Use Find a customer for anyone else.</p>}
            </Card>
          )}
          <Card title="Whole graph under this ontology" subtitle={`${ontology.label}. ${num(totalNodes)} nodes and ${num(totalEdges)} relationships materialised.`}>
            <Table
              dense
              columns={["Element", "Type", "Count"]}
              rows={stats.map((s) => [
                <span key="e" className={s.present ? "text-fg" : "text-faint line-through"}>
                  {s.element}
                </span>,
                <Badge key="k" tone={s.kind === "node" ? "brand" : "violet"}>
                  {s.kind}
                </Badge>,
                s.present ? <span key="c" className="tabular-nums">{num(s.count)}</span> : <span key="c" className="text-[12px] text-faint">not in ontology</span>,
              ])}
            />
          </Card>
          <Card title="Schema" subtitle="Classes and the relations between them in the active ontology.">
            <Schema />
          </Card>
        </div>
      </div>
    </div>
  );
}

function Schema() {
  const { ontology } = useApp();
  const W = 360;
  const H = 300;
  const cx = W / 2;
  const cy = H / 2;
  const others = ontology.classes.filter((c) => c.id !== "customer");
  const pos = new Map<string, { x: number; y: number }>();
  pos.set("customer", { x: cx, y: cy });
  others.forEach((c, i) => {
    const a = (i / Math.max(1, others.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(c.id, { x: cx + Math.cos(a) * 118, y: cy + Math.sin(a) * 108 });
  });
  const propsOf = (id: string) => ontology.properties.filter((p) => p.classId === id).length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Schema with ${ontology.classes.length} classes and ${ontology.relations.length} relations`}>
      {ontology.relations.map((r) => {
        const a = pos.get(r.from);
        const b = pos.get(r.to);
        if (!a || !b) return null;
        return (
          <g key={r.id}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#1d1b4b" strokeOpacity={0.55} />
            <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 3} fill="#6f6b93" fontSize={9} textAnchor="middle">
              {r.label}
            </text>
          </g>
        );
      })}
      {ontology.classes.map((c) => {
        const p = pos.get(c.id)!;
        const r = 7 + Math.min(10, propsOf(c.id) * 1.2);
        return (
          <g key={c.id}>
            <circle cx={p.x} cy={p.y} r={r} fill={c.id === "customer" ? SERIES[0] : SERIES[6]} stroke="#1d1b4b" strokeWidth={2}>
              <title>{`${c.label}: ${c.description} (${propsOf(c.id)} properties)`}</title>
            </circle>
            <text x={p.x} y={p.y + r + 11} fill="#47447a" fontSize={10} textAnchor="middle">
              {c.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
