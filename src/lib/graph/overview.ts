/**
 * The whole knowledge graph at a readable level: instead of 1.643 customer dots, one node per
 * segment, region, product category, source system, interaction type and household group,
 * sized by how many customers (or how much revenue) it holds. Gated by the ontology exactly
 * like the customer graph: an element that is not in the ontology does not appear.
 */
import { CATEGORIES } from "../data/reference";
import { eur } from "../money";
import type { Ontology } from "../ontology/types";
import type { ProfileLite } from "../profile/types";
import { ownClasses, ownCount, OWN_CLASS } from "./own-classes";
import type { GEdge, GNode, Graph } from "./build";

export type SizeBy = "customers" | "revenue";

export interface OverviewNode extends GNode {
  count: number;
  revenue: number;
}

export interface OverviewEdge extends GEdge {
  weight: number;
}

const hasClass = (o: Ontology, id: string) => o.classes.some((c) => c.id === id);
const hasRel = (o: Ontology, id: string) => o.relations.some((r) => r.id === id);
const hasProp = (o: Ontology, id: string) => o.properties.some((p) => p.id === id);

const SOURCE_NAME: Record<string, string> = { crm: "CRM", shop: "E-commerce", loyalty: "Loyalty and POS", support: "Customer support", esp: "Email platform" };

/** Which customers a node of the overview stands for. */
export function membersOf(nodeId: string, rows: ProfileLite[], o?: Ontology): ProfileLite[] {
  const [kind, ...rest] = nodeId.split(":");
  const v = rest.join(":");
  switch (kind) {
    case "all":
      return rows;
    case "seg":
      return rows.filter((r) => r.segment === v);
    case "region":
      return rows.filter((r) => r.region === v);
    case "city":
      return rows.filter((r) => r.city === v);
    case "cat":
      return rows.filter((r) => r.categories.includes(v));
    case "src":
      return rows.filter((r) => r.sources.includes(v as ProfileLite["sources"][number]));
    case "int":
      return rows.filter((r) => (v === "tickets" ? r.tickets > 0 : v === "loyalty" ? !!r.loyaltyTier : v === "email" ? r.emailSent > 0 : r.sessions30d > 0));
    case "class": {
      const own = o && ownClasses(o).find((x) => x.c.id === v);
      return own ? rows.filter((r) => ownCount(own, r as unknown as Record<string, unknown>) > 0) : [];
    }
    case "household":
      return rows.filter((r) => r.householdSize > 1);
    default:
      return [];
  }
}

export function overviewGraph(o: Ontology, rows: ProfileLite[], sizeBy: SizeBy = "customers"): Graph & { nodes: OverviewNode[]; edges: OverviewEdge[] } {
  const nodes: OverviewNode[] = [];
  const edges: OverviewEdge[] = [];
  const total = rows.length;
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const add = (id: string, type: string, label: string, relation: string, relLabel: string, from = "all") => {
    const m = membersOf(id, rows, o);
    if (m.length === 0) return;
    const revenue = m.reduce((s, r) => s + r.revenue, 0);
    nodes.push({
      id,
      type,
      label,
      size: 0,
      count: m.length,
      revenue,
      facts: [
        ["Customers", `${m.length.toLocaleString("nl-NL")} (${Math.round((m.length / total) * 100)}%)`],
        ["Net revenue", eur(revenue)],
        ["Average lifetime value", eur(m.reduce((s, r) => s + r.clv, 0) / m.length)],
        ["Email consent", `${Math.round((m.filter((r) => r.emailConsent).length / m.length) * 100)}%`],
      ],
    });
    edges.push({ source: from, target: id, label: relLabel, relation, weight: m.length });
  };

  nodes.push({
    id: "all",
    type: "customer",
    label: `${total.toLocaleString("nl-NL")} customers`,
    size: 0,
    count: total,
    revenue: totalRevenue,
    facts: [
      ["Golden profiles", total.toLocaleString("nl-NL")],
      ["Net revenue", eur(totalRevenue)],
      ["Source records", rows.reduce((s, r) => s + r.records, 0).toLocaleString("nl-NL")],
    ],
  });

  if (hasProp(o, "lifecycle_segment")) for (const s of ["Champion", "Loyal", "New", "Promising", "At risk", "Lapsed", "Prospect"]) add(`seg:${s}`, "segment", s, "lifecycle_segment", "in segment");
  if (hasProp(o, "region")) for (const r of [...new Set(rows.map((x) => x.region).filter(Boolean))] as string[]) add(`region:${r}`, "region", r, "region", "lives in");
  else if (hasProp(o, "city"))
    for (const c of Object.entries(rows.reduce<Record<string, number>>((m, r) => (r.city ? ((m[r.city] = (m[r.city] ?? 0) + 1), m) : m), {}))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([c]) => c))
      add(`city:${c}`, "city", c, "city", "lives in");
  if (hasClass(o, "source_record") && hasRel(o, "customer_resolved_from")) for (const s of Object.keys(SOURCE_NAME)) add(`src:${s}`, "source_record", SOURCE_NAME[s], "customer_resolved_from", "resolved from");
  if (hasClass(o, "support_ticket") && hasRel(o, "customer_raises_ticket")) add("int:tickets", "support_ticket", "Support tickets", "customer_raises_ticket", "raises");
  if (hasClass(o, "loyalty_membership") && hasRel(o, "customer_holds_membership")) add("int:loyalty", "loyalty_membership", "Loyalty members", "customer_holds_membership", "holds");
  if (hasClass(o, "email_engagement") && hasRel(o, "customer_receives_email")) add("int:email", "email_engagement", "Email engagement", "customer_receives_email", "receives");
  if (hasClass(o, "web_session") && hasRel(o, "customer_has_session")) add("int:web", "web_session", "Recent web visits", "customer_has_session", "visits");
  if (hasClass(o, "household") && hasRel(o, "customer_in_household")) add("household", "household", "Shared households", "customer_in_household", "lives in");

  // the visitor's own classes hang off the class they are connected to, when that is drawn
  for (const x of ownClasses(o)) add(`class:${x.c.id}`, OWN_CLASS, x.c.label, x.relation.id, x.relation.label);
  for (const x of ownClasses(o)) {
    const edge = edges.find((e) => e.target === `class:${x.c.id}`);
    const parent = nodes.find((n) => n.id === `class:${x.parent}` || n.type === x.parent);
    if (edge && parent) edge.source = parent.id;
  }

  // product categories hang off the segments whose customers buy them (multi-hop: customer, order, category)
  if (hasClass(o, "product_category") && hasRel(o, "order_contains_category") && hasClass(o, "order")) {
    const segs = nodes.filter((n) => n.type === "segment");
    for (const c of CATEGORIES) {
      const before = edges.length;
      add(`cat:${c.id}`, "product_category", c.label, "order_contains_category", "bought", segs.length ? segs[0].id : "all");
      if (edges.length === before) continue;
      edges.pop();
      const buyers = membersOf(`cat:${c.id}`, rows);
      const bySeg = segs.map((s) => ({ s, n: buyers.filter((b) => `seg:${b.segment}` === s.id).length })).sort((a, b) => b.n - a.n);
      const links = segs.length ? bySeg.filter((x, i) => i < 2 && x.n > 0) : [{ s: nodes[0], n: buyers.length }];
      for (const l of links) edges.push({ source: l.s.id, target: `cat:${c.id}`, label: "bought", relation: "order_contains_category", weight: l.n });
    }
  }

  const metric = (n: OverviewNode) => (sizeBy === "revenue" ? n.revenue : n.count);
  const max = Math.max(...nodes.filter((n) => n.id !== "all").map(metric), 1);
  for (const n of nodes) n.size = n.id === "all" ? 26 : 6 + Math.sqrt(metric(n) / max) * 18;
  for (const n of nodes) if (n.id !== "all") n.label = `${n.label} · ${sizeBy === "revenue" ? eur(n.revenue) : n.count.toLocaleString("nl-NL")}`;
  return { nodes, edges };
}
