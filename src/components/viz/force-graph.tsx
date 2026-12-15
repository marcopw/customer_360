"use client";

import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState } from "react";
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
  facts?: [string, string][];
}
type L = SimulationLinkDatum<N> & { label: string; relation: string };

interface LabelBox {
  x: number;
  y: number;
  anchor: "middle" | "start" | "end";
}

/** Places labels greedily, biggest nodes first, below, above, right or left of the node; drops a label that fits nowhere. */
function placeLabels(nodes: N[], focusId: string, W: number, H: number): Map<string, LabelBox> {
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = nodes.map((n) => ({ x0: n.x! - n.size, y0: n.y! - n.size, x1: n.x! + n.size, y1: n.y! + n.size }));
  const out = new Map<string, LabelBox>();
  const order = [...nodes].filter((n) => n.size >= 9 || n.id === focusId).sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId) || b.size - a.size);
  for (const n of order) {
    const text = n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label;
    const w = text.length * 6.1;
    const h = 13;
    const cands: (LabelBox & { box: [number, number, number, number] })[] = [
      { x: n.x!, y: n.y! + n.size + 13, anchor: "middle", box: [n.x! - w / 2, n.y! + n.size + 2, n.x! + w / 2, n.y! + n.size + 2 + h] },
      { x: n.x!, y: n.y! - n.size - 5, anchor: "middle", box: [n.x! - w / 2, n.y! - n.size - 4 - h, n.x! + w / 2, n.y! - n.size - 4] },
      { x: n.x! + n.size + 4, y: n.y! + 4, anchor: "start", box: [n.x! + n.size + 4, n.y! - h / 2, n.x! + n.size + 4 + w, n.y! + h / 2] },
      { x: n.x! - n.size - 4, y: n.y! + 4, anchor: "end", box: [n.x! - n.size - 4 - w, n.y! - h / 2, n.x! - n.size - 4, n.y! + h / 2] },
    ];
    for (const c of cands) {
      const [x0, y0, x1, y1] = c.box;
      if (x0 < 2 || x1 > W - 2 || y0 < 2 || y1 > H - 2) continue;
      if (placed.some((b) => x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0 && !(b.x0 === n.x! - n.size && b.y0 === n.y! - n.size))) continue;
      placed.push({ x0, y0, x1, y1 });
      out.set(n.id, { x: c.x, y: c.y, anchor: c.anchor });
      break;
    }
  }
  return out;
}

export function ForceGraph({ graph, focusId, height = 460, width = 760 }: { graph: Graph; focusId: string; height?: number; width?: number }) {
  const router = useRouter();
  const [hover, setHover] = useState<N | null>(null);
  const W = width;
  const H = height;

  const layout = useMemo(() => {
    const nodes: N[] = graph.nodes.map((n) => ({ ...n, ...(n.id === focusId ? { fx: W / 2, fy: H / 2 } : {}) }));
    const links: L[] = graph.edges.map((e) => ({ source: e.source, target: e.target, label: e.label, relation: e.relation }));
    const sim = forceSimulation(nodes)
      .force("link", forceLink<N, L>(links).id((d) => d.id).distance((l) => ((l.target as N).type === "source_record" ? 60 : 95)).strength(0.7))
      .force("charge", forceManyBody().strength(W < 600 ? -180 : -260))
      .force("center", forceCenter(W / 2, H / 2))
      .force("collide", forceCollide<N>().radius((d) => d.size + (d.size >= 9 ? 18 : 10)))
      .stop();
    for (let i = 0; i < 300; i++) sim.tick();
    for (const n of nodes) {
      n.x = Math.max(n.size + 6, Math.min(W - n.size - 6, n.x ?? 0));
      n.y = Math.max(n.size + 6, Math.min(H - n.size - 6, n.y ?? 0));
    }
    return { nodes, links, labels: placeLabels(nodes, focusId, W, H) };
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
                  tabIndex={0}
                  role="button"
                  aria-label={`${n.label}, ${GROUPS.find((g) => g.types.includes(n.type))?.label ?? n.type}`}
                  onMouseEnter={() => setHover(n)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(n)}
                  onBlur={() => setHover(null)}
                  onClick={() => isCustomer && router.push(`/customers/${n.id}`)}
                  onKeyDown={(e) => e.key === "Enter" && isCustomer && router.push(`/customers/${n.id}`)}
                  className="outline-none [&:focus-visible>circle:nth-child(2)]:stroke-[#ffd23f]"
                  style={{ cursor: isCustomer ? "pointer" : "default", opacity: dim ? 0.3 : 1 }}
                >
                  <circle r={n.size + 8} fill="transparent" />
                  <circle r={n.size} fill={colorOf(n.type)} stroke={n.id === focusId || hover?.id === n.id ? INK.fg : INK.surface} strokeWidth={n.id === focusId || hover?.id === n.id ? 3 : 2} />
                </g>
              );
            })}
          </g>
          <g aria-hidden>
            {layout.nodes.map((n) => {
              const lb = layout.labels.get(n.id);
              if (!lb) return null;
              const dim = connected && !connected.has(n.id);
              return (
                <text key={n.id} x={lb.x} y={lb.y} textAnchor={lb.anchor} fill={INK.muted} fontSize={11} style={{ opacity: dim ? 0.3 : 1, pointerEvents: "none" }}>
                  {n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label}
                </text>
              );
            })}
          </g>
        </svg>
        {hover && <HoverCard node={hover} focusId={focusId} links={layout.links} W={W} H={H} />}
      </div>
      <div className="mt-3">
        <Legend items={present.map((g) => ({ label: g.label, color: SERIES[GROUPS.indexOf(g)] }))} />
      </div>
    </div>
  );
}

/** The insight card next to a hovered or focused node. */
function HoverCard({ node, focusId, links, W, H }: { node: N; focusId: string; links: L[]; W: number; H: number }) {
  const group = GROUPS.find((g) => g.types.includes(node.type));
  const groups = new Map<string, { label: string; relation: string; others: string[] }>();
  for (const l of links) {
    const s = l.source as N;
    const t = l.target as N;
    if (s.id !== node.id && t.id !== node.id) continue;
    const other = s.id === node.id ? t : s;
    const g = groups.get(l.relation) ?? { label: l.label, relation: l.relation, others: [] };
    g.others.push(other.label);
    groups.set(l.relation, g);
  }
  const rels = [...groups.values()].slice(0, 4);
  // the card sits in the corner furthest from the node, so it never covers it or leaves the graph
  const left = (node.x ?? 0) > W / 2;
  const top = (node.y ?? 0) > H * 0.45;
  const style: React.CSSProperties = { [left ? "left" : "right"]: 8, [top ? "top" : "bottom"]: 8 };
  return (
    <div className="pointer-events-none absolute z-10 w-64 max-w-[70%] rounded-2xl border-2 border-fg bg-paper p-3 text-[12px] shadow-[4px_4px_0_#1d1b4b]" style={style} role="tooltip">
      <div className="flex items-center gap-2">
        <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: colorOf(node.type) }} aria-hidden />
        <span className="text-[11px] font-bold uppercase tracking-wider text-muted">{group?.label ?? node.type}</span>
      </div>
      <p className="mt-1 text-[14px] font-bold leading-tight text-fg">{node.label}</p>
      {node.facts && node.facts.length > 0 ? (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {node.facts.map(([k, v]) => (
            <Fragment key={k}>
              <dt className="text-faint">{k}</dt>
              <dd className="text-right font-medium text-fg">{v}</dd>
            </Fragment>
          ))}
        </dl>
      ) : (
        node.detail && <p className="mt-1 text-muted">{node.detail}</p>
      )}
      {rels.length > 0 && (
        <div className="mt-2 border-t border-line pt-1.5 text-[11.5px] text-muted">
          <p className="mb-0.5 text-[10.5px] font-bold uppercase tracking-wider text-faint">Ontology relations</p>
          {rels.map((g) => (
            <p key={g.relation} className="leading-snug">
              <span className="font-bold text-fg">{g.label}</span> {g.others.length > 2 ? `${g.others.slice(0, 2).join(", ")} and ${g.others.length - 2} more` : g.others.join(", ")}
              <span className="ml-1 font-mono text-[10.5px] text-faint">{g.relation}</span>
            </p>
          ))}
        </div>
      )}
      {node.type === "customer" && node.id !== focusId && <p className="mt-1.5 font-bold text-pink">Click to open this profile</p>}
    </div>
  );
}
