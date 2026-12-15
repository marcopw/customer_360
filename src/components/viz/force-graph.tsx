"use client";

import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { Graph } from "@/lib/graph/build";
import { INK, Legend, SERIES } from "../charts";

/** Node types folded into eight categorical groups, assigned in fixed palette order. */
const GROUPS: { id: string; label: string; types: string[] }[] = [
  { id: "customer", label: "Customer", types: ["customer"] },
  { id: "record", label: "Source record", types: ["source_record"] },
  { id: "order", label: "Orders", types: ["order"] },
  { id: "category", label: "Product category", types: ["product_category"] },
  { id: "interaction", label: "Interactions", types: ["support_ticket", "loyalty_membership", "email_engagement", "web_session"] },
  { id: "place", label: "Place", types: ["city", "region"] },
  { id: "segment", label: "Segment", types: ["segment"] },
  { id: "household", label: "Household", types: ["household"] },
];
const colorOf = (type: string) => SERIES[Math.max(0, GROUPS.findIndex((g) => g.types.includes(type)))];

interface N extends SimulationNodeDatum {
  id: string;
  type: string;
  label: string;
  size: number;
  detail?: string;
}
type L = SimulationLinkDatum<N> & { label: string };

export function ForceGraph({ graph, focusId, height = 460, width = 760 }: { graph: Graph; focusId: string; height?: number; width?: number }) {
  const router = useRouter();
  const [hover, setHover] = useState<N | null>(null);
  const W = width;
  const H = height;

  const layout = useMemo(() => {
    const nodes: N[] = graph.nodes.map((n) => ({ ...n, ...(n.id === focusId ? { fx: W / 2, fy: H / 2 } : {}) }));
    const links: L[] = graph.edges.map((e) => ({ source: e.source, target: e.target, label: e.label }));
    const sim = forceSimulation(nodes)
      .force("link", forceLink<N, L>(links).id((d) => d.id).distance((l) => ((l.target as N).type === "source_record" ? 60 : 95)).strength(0.7))
      .force("charge", forceManyBody().strength(W < 600 ? -180 : -260))
      .force("center", forceCenter(W / 2, H / 2))
      .force("collide", forceCollide<N>().radius((d) => d.size + 10))
      .stop();
    for (let i = 0; i < 300; i++) sim.tick();
    for (const n of nodes) {
      n.x = Math.max(24, Math.min(W - 24, n.x ?? 0));
      n.y = Math.max(24, Math.min(H - 24, n.y ?? 0));
    }
    return { nodes, links };
  }, [graph, focusId, H, W]);

  const present = GROUPS.filter((g) => graph.nodes.some((n) => g.types.includes(n.type)));
  const connected = hover ? new Set(layout.links.filter((l) => (l.source as N).id === hover.id || (l.target as N).id === hover.id).flatMap((l) => [(l.source as N).id, (l.target as N).id])) : null;

  return (
    <div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-xl border border-line bg-ink/50" role="img" aria-label={`Knowledge graph around ${graph.nodes.find((n) => n.id === focusId)?.label ?? "the customer"}: ${graph.nodes.length} nodes, ${graph.edges.length} relationships`}>
          <g>
            {layout.links.map((l, i) => {
              const s = l.source as N;
              const t = l.target as N;
              const dim = connected && !(connected.has(s.id) && connected.has(t.id));
              return <line key={i} x1={s.x} y1={s.y} x2={t.x} y2={t.y} stroke={INK.faint} strokeOpacity={dim ? 0.15 : 0.6} strokeWidth={1.2} />;
            })}
          </g>
          <g>
            {layout.nodes.map((n) => {
              const dim = connected && !connected.has(n.id);
              const isCustomer = n.type === "customer" && n.id !== focusId;
              return (
                <g
                  key={n.id}
                  transform={`translate(${n.x},${n.y})`}
                  onMouseEnter={() => setHover(n)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => isCustomer && router.push(`/customers/${n.id}`)}
                  style={{ cursor: isCustomer ? "pointer" : "default", opacity: dim ? 0.3 : 1 }}
                >
                  <circle r={n.size + 8} fill="transparent" />
                  <circle r={n.size} fill={colorOf(n.type)} stroke={n.id === focusId ? INK.fg : INK.surface} strokeWidth={n.id === focusId ? 3 : 2} />
                  {(n.size >= 10 || n.id === focusId) && (
                    <text y={n.size + 14} textAnchor="middle" fill={INK.muted} fontSize={11}>
                      {n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
        {hover && (
          <div className="pointer-events-none absolute left-3 top-3 max-w-xs rounded-lg border border-line-2 bg-panel-2/95 px-3 py-2 text-[12px] shadow-xl">
            <p className="font-medium text-fg">{hover.label}</p>
            <p className="text-muted">{GROUPS.find((g) => g.types.includes(hover.type))?.label}</p>
            {hover.detail && <p className="text-muted">{hover.detail}</p>}
            {hover.type === "customer" && hover.id !== focusId && <p className="mt-1 text-brand">Click to open profile</p>}
          </div>
        )}
      </div>
      <div className="mt-3">
        <Legend items={present.map((g) => ({ label: g.label, color: SERIES[GROUPS.indexOf(g)] }))} />
      </div>
    </div>
  );
}
