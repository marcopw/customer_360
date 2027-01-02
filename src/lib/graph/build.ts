/**
 * Knowledge graph instantiated through the ontology: a node type exists only if its class
 * is in the ontology, and an edge exists only if the relation (or attribute property) is.
 * Removing a relation in the Ontology Studio removes those edges from the graph.
 */
import { eur } from "../money";
import { CATEGORIES } from "../data/reference";
import type { Ontology } from "../ontology/types";
import type { Profile, ProfileLite } from "../profile/types";
import { addedProps, factsOf, ownClasses, ownCount, OWN_CLASS } from "./own-classes";
import { benchmark, categoryLabel, similarCustomers, type Benchmark, type SimilarCustomer } from "./compare";

export interface GNode {
  id: string;
  type: string;
  label: string;
  size: number;
  detail?: string;
  /** A few insights for the hover card, as label and value. */
  facts?: [string, string][];
  /** On a group node: this customer next to the others in the group. */
  benchmark?: Benchmark;
}

export interface GEdge {
  source: string;
  target: string;
  label: string;
  relation: string;
  /** Optional strength, drawn as line width (used by the overview graph). */
  weight?: number;
}

export interface Graph {
  nodes: GNode[];
  edges: GEdge[];
  /** Customers most like the one in the middle, with the reason. Only in a customer's graph. */
  similar?: SimilarCustomer[];
}

const hasClass = (o: Ontology, id: string) => o.classes.some((c) => c.id === id);
const hasRel = (o: Ontology, id: string) => o.relations.some((r) => r.id === id) && o.relations.find((r) => r.id === id)!.from !== undefined;
const hasProp = (o: Ontology, id: string) => o.properties.some((p) => p.id === id);

/**
 * Ego network of one customer, two hops through households and shared attributes.
 * `values` holds what the row properties of the ontology come to for this customer (ADR 0053).
 */
export function customerGraph(o: Ontology, p: Profile, all: ProfileLite[], allFull?: Map<string, Profile>, values: Record<string, unknown> = {}): Graph {
  const nodes = new Map<string, GNode>();
  const edges: GEdge[] = [];
  const node = (n: GNode) => (nodes.has(n.id) ? nodes.get(n.id)! : (nodes.set(n.id, n), n));
  const edge = (source: string, target: string, label: string, relation: string) => edges.push({ source, target, label, relation });

  const me = node({ id: p.id, type: "customer", label: p.name, size: 18, detail: `${p.segment}, CLV ${eur(p.clv.total)}` });

  if (hasClass(o, "source_record") && hasRel(o, "customer_resolved_from"))
    for (const r of p.records) {
      node({ id: r.key, type: "source_record", label: r.key.split(":")[1], size: 6, detail: r.source });
      edge(me.id, r.key, "resolved from", "customer_resolved_from");
    }
  if (hasClass(o, "order") && hasRel(o, "customer_places_order") && p.orders.count) {
    const oid = `${p.id}:orders`;
    node({ id: oid, type: "order", label: `${p.orders.count} orders`, size: 10, detail: `${eur(p.orders.revenue)} net revenue` });
    edge(me.id, oid, "places", "customer_places_order");
    if (hasClass(o, "product_category") && hasRel(o, "order_contains_category"))
      for (const [cat, rev] of Object.entries(p.orders.byCategory)) {
        const cid = `cat:${cat}`;
        node({ id: cid, type: "product_category", label: categoryLabel(cat), size: 8 + Math.min(10, rev / 100), detail: eur(rev) });
        edge(oid, cid, "contains", "order_contains_category");
      }
  }
  if (hasClass(o, "support_ticket") && hasRel(o, "customer_raises_ticket") && p.support.tickets) {
    const tid = `${p.id}:tickets`;
    node({ id: tid, type: "support_ticket", label: `${p.support.tickets} tickets`, size: 9, detail: p.support.avgCsat ? `CSAT ${p.support.avgCsat}` : "unrated" });
    edge(me.id, tid, "raises", "customer_raises_ticket");
  }
  if (hasClass(o, "loyalty_membership") && hasRel(o, "customer_holds_membership") && p.loyalty) {
    const lid = `${p.id}:loyalty`;
    node({ id: lid, type: "loyalty_membership", label: `${p.loyalty.tier} member`, size: 9, detail: `${p.loyalty.points} points` });
    edge(me.id, lid, "holds", "customer_holds_membership");
  }
  if (hasClass(o, "email_engagement") && hasRel(o, "customer_receives_email") && p.email.sent) {
    const eid = `${p.id}:email`;
    node({ id: eid, type: "email_engagement", label: `${Math.round(p.email.openRate * 100)}% opens`, size: 8, detail: `${p.email.sent} sends, ${p.email.status}` });
    edge(me.id, eid, "receives", "customer_receives_email");
  }
  if (hasClass(o, "web_session") && hasRel(o, "customer_has_session") && p.web.sessions) {
    const wid = `${p.id}:web`;
    node({ id: wid, type: "web_session", label: `${p.web.sessions} visits`, size: 8, detail: `${p.web.sessions30d} in the last 30 days` });
    edge(me.id, wid, "visits", "customer_has_session");
  }
  if (hasProp(o, "lifecycle_segment")) {
    node({ id: `seg:${p.segment}`, type: "segment", label: p.segment, size: 12 });
    edge(me.id, `seg:${p.segment}`, "in segment", "lifecycle_segment");
  }
  if (hasProp(o, "city") && p.city) {
    node({ id: `city:${p.city}`, type: "city", label: p.city, size: 12 });
    edge(me.id, `city:${p.city}`, "lives in", "city");
    if (hasProp(o, "region") && p.region) {
      node({ id: `region:${p.region}`, type: "region", label: p.region, size: 12 });
      edge(`city:${p.city}`, `region:${p.region}`, "in region", "region");
    }
  }
  if (hasClass(o, "household") && hasRel(o, "customer_in_household") && p.householdSize > 1) {
    const hid = p.householdId;
    node({ id: hid, type: "household", label: `Household of ${p.householdSize}`, size: 10 });
    edge(me.id, hid, "lives in", "customer_in_household");
    for (const m of allFull ? [...allFull.values()].filter((x) => x.householdId === hid && x.id !== p.id) : []) {
      node({ id: m.id, type: "customer", label: m.name, size: 12, detail: `${m.segment}` });
      edge(m.id, hid, "lives in", "customer_in_household");
    }
  }
  // the visitor's own classes, drawn from their definition
  const row = { ...all.find((x) => x.id === p.id), ...values } as Record<string, unknown>;
  const own = ownClasses(o).filter((x) => ownCount(x, row) > 0);
  for (const x of own) {
    const n = ownCount(x, row);
    node({ id: `${p.id}:class:${x.c.id}`, type: OWN_CLASS, label: x.count ? `${x.c.label} · ${n}` : x.c.label, size: 9, detail: x.c.description || undefined, facts: [...(x.count ? [[x.count.label, String(n)] as [string, string]] : []), ...factsOf(x.props, row)] });
  }
  for (const x of own) {
    const parent = nodes.get(`${p.id}:class:${x.parent}`) ?? (x.parent === "customer" ? me : [...nodes.values()].find((n) => n.type === x.parent)) ?? me;
    edge(parent.id, `${p.id}:class:${x.c.id}`, x.relation.label, x.relation.id);
  }
  // similar customers connect to the nodes they share with this one, so the picture shows why they are here
  const lite = all.find((x) => x.id === p.id);
  const bought = hasClass(o, "order") && hasRel(o, "customer_places_order") && hasClass(o, "product_category") && hasRel(o, "order_contains_category");
  const similar =
    lite && bought
      ? similarCustomers(lite, all, { segment: hasProp(o, "lifecycle_segment"), city: hasProp(o, "city"), tier: hasClass(o, "loyalty_membership") && hasRel(o, "customer_holds_membership") })
      : [];
  for (const s of similar) {
    node({ id: s.id, type: "customer", label: s.name, size: 10, detail: `${pctTxt(s.score)} purchase overlap` });
    for (const c of s.sharedCategories) if (nodes.has(`cat:${c}`)) edge(s.id, `cat:${c}`, "bought", "order_contains_category");
    for (const x of s.sharedNodes) {
      if (x.kind === "segment") edge(s.id, `seg:${x.label}`, "in segment", "lifecycle_segment");
      if (x.kind === "city") edge(s.id, `city:${x.label}`, "lives in", "city");
    }
  }
  for (const n of nodes.values()) {
    if (n.type !== OWN_CLASS) n.facts = [...factsFor(n, p, all, similar, allFull), ...(n.id.startsWith(`${p.id}:`) ? factsOf(addedProps(o, n.type), row) : [])];
    if (lite) n.benchmark = benchmarkFor(n, lite, all);
  }
  return { nodes: [...nodes.values()], edges, similar };
}

const SOURCE_NAME: Record<string, string> = { crm: "CRM", shop: "E-commerce", loyalty: "Loyalty and POS", support: "Customer support", esp: "Email platform" };
const pctTxt = (x: number) => `${Math.round(x * 100)}%`;

/** The group a node stands for, compared with this customer. Other nodes have no group. */
function benchmarkFor(n: GNode, me: ProfileLite, all: ProfileLite[]): Benchmark | undefined {
  switch (n.type) {
    case "segment":
      return benchmark(me, all.filter((x) => x.segment === me.segment), `${me.segment} customers`);
    case "city":
      return benchmark(me, all.filter((x) => x.city === me.city), `customers in ${me.city}`);
    case "region":
      return benchmark(me, all.filter((x) => x.region === me.region), `customers in ${me.region}`);
    case "loyalty_membership":
      return benchmark(me, all.filter((x) => x.loyaltyTier === me.loyaltyTier), `${me.loyaltyTier} members`);
    case "product_category":
      return benchmark(me, all.filter((x) => x.categories.includes(n.id.slice(4))), `buyers of ${n.label}`);
    default:
      return undefined;
  }
}

/** Insights for the hover card of a node in a customer's graph. */
function factsFor(n: GNode, p: Profile, all: ProfileLite[], similar: SimilarCustomer[], allFull?: Map<string, Profile>): [string, string][] {
  const lite = all.find((x) => x.id === n.id);
  switch (n.type) {
    case "customer": {
      if (n.id === p.id)
        return [
          ["Segment", p.segment],
          ["Lifetime value", eur(p.clv.total)],
          ["Churn risk", `${pctTxt(p.churnRisk)} (${p.churnBand})`],
          ["Next best action", p.nba.action],
        ];
      const match = similar.find((x) => x.id === n.id);
      if (match)
        return [
          ["Linked by", "similar purchases"],
          ["Purchase overlap", pctTxt(match.score)],
          ["Both bought", match.sharedCategories.map(categoryLabel).join(", ")],
          ...(match.sharedNodes.length ? [["Also shared", match.sharedNodes.map((x) => x.label).join(", ")] as [string, string]] : []),
          ...(match.segment === p.segment ? [] : [["Segment", match.segment] as [string, string]]),
          ["Orders", `${match.orders} (this customer ${p.orders.count})`],
        ];
      const full = allFull?.get(n.id);
      return [
        ["Linked by", "same address (household)"],
        ["Segment", lite?.segment ?? full?.segment ?? "–"],
        ["Lifetime value", eur(lite?.clv ?? full?.clv.total ?? 0)],
        ["Orders", String(lite?.orders ?? full?.orders.count ?? 0)],
      ];
    }
    case "source_record": {
      const [src, id] = n.id.split(":");
      return [
        ["System", SOURCE_NAME[src] ?? src],
        ["Record", id],
        ["Merged into", p.id],
        ["Records in profile", String(p.records.length)],
      ];
    }
    case "order":
      return [
        ["Orders", String(p.orders.count)],
        ["Net revenue", eur(p.orders.revenue)],
        ["Average order", eur(p.orders.aov)],
        ["Last order", p.orders.last?.slice(0, 10) ?? "–"],
      ];
    case "product_category": {
      const cat = n.id.slice(4);
      const rev = p.orders.byCategory[cat] ?? 0;
      return [
        ["Revenue", eur(rev)],
        ["Share of their spend", p.orders.revenue ? pctTxt(rev / p.orders.revenue) : "–"],
        ["Customers who buy it", String(allFull ? [...allFull.values()].filter((x) => (x.orders.byCategory[cat] ?? 0) > 0).length : "–")],
      ];
    }
    case "support_ticket":
      return [
        ["Tickets", String(p.support.tickets)],
        ["Open", String(p.support.open)],
        ["Average CSAT", p.support.avgCsat ? String(p.support.avgCsat) : "unrated"],
        ["Last ticket", p.support.lastTicket?.slice(0, 10) ?? "–"],
      ];
    case "loyalty_membership":
      return p.loyalty
        ? [
            ["Tier", p.loyalty.tier],
            ["Points", String(p.loyalty.points)],
            ["Home store", p.loyalty.homeStore],
          ]
        : [];
    case "email_engagement":
      return [
        ["Status", p.email.status],
        ["Sends", String(p.email.sent)],
        ["Open rate", pctTxt(p.email.openRate)],
        ["Click rate", pctTxt(p.email.clickRate)],
      ];
    case "web_session":
      return [
        ["Visits", String(p.web.sessions)],
        ["Last 30 days", String(p.web.sessions30d)],
        ["Cart adds", String(p.web.cartAdds)],
        ["Last seen", p.web.lastSeen?.slice(0, 10) ?? "–"],
      ];
    case "segment": {
      const k = all.filter((x) => x.segment === p.segment);
      return [
        ["Customers", String(k.length)],
        ["Share of base", pctTxt(k.length / all.length)],
        ["Average lifetime value", eur(k.reduce((s, x) => s + x.clv, 0) / Math.max(1, k.length))],
      ];
    }
    case "city":
    case "region": {
      const k = all.filter((x) => (n.type === "city" ? x.city : x.region) === n.label);
      return [
        ["Customers", String(k.length)],
        ["Net revenue", eur(k.reduce((s, x) => s + x.revenue, 0))],
        ["Average lifetime value", eur(k.reduce((s, x) => s + x.clv, 0) / Math.max(1, k.length))],
      ];
    }
    case "household":
      return [
        ["Members", String(p.householdSize)],
        ["Why grouped", "same street and postcode"],
        ["Mail", "one catalogue per household"],
      ];
    default:
      return [];
  }
}

/** Whole-graph statistics under an ontology: how many nodes and edges each element produces. */
export function graphStats(o: Ontology, profiles: Profile[], rows: Record<string, unknown>[] = []) {
  const out: { element: string; kind: "node" | "edge"; count: number; present: boolean }[] = [];
  const add = (element: string, kind: "node" | "edge", count: number, present: boolean) => out.push({ element, kind, count: present ? count : 0, present });
  add("Customer", "node", profiles.length, hasClass(o, "customer"));
  add("Source record", "node", profiles.reduce((s, p) => s + p.records.length, 0), hasClass(o, "source_record"));
  add("Order", "node", profiles.reduce((s, p) => s + p.orders.count, 0), hasClass(o, "order"));
  add("Support ticket", "node", profiles.reduce((s, p) => s + p.support.tickets, 0), hasClass(o, "support_ticket"));
  add("Loyalty membership", "node", profiles.filter((p) => p.loyalty).length, hasClass(o, "loyalty_membership"));
  add("Household", "node", new Set(profiles.filter((p) => p.householdSize > 1).map((p) => p.householdId)).size, hasClass(o, "household"));
  add("Product category", "node", CATEGORIES.length, hasClass(o, "product_category"));
  add("resolved from", "edge", profiles.reduce((s, p) => s + p.records.length, 0), hasRel(o, "customer_resolved_from"));
  add("places", "edge", profiles.reduce((s, p) => s + p.orders.count, 0), hasRel(o, "customer_places_order"));
  add("contains", "edge", profiles.reduce((s, p) => s + Object.keys(p.orders.byCategory).length, 0), hasRel(o, "order_contains_category"));
  add("raises", "edge", profiles.reduce((s, p) => s + p.support.tickets, 0), hasRel(o, "customer_raises_ticket"));
  add("holds", "edge", profiles.filter((p) => p.loyalty).length, hasRel(o, "customer_holds_membership"));
  add("lives in (household)", "edge", profiles.filter((p) => p.householdSize > 1).length, hasRel(o, "customer_in_household"));
  for (const x of ownClasses(o)) {
    const n = rows.reduce((s, r) => s + ownCount(x, r), 0);
    add(x.c.label, "node", n, true);
    add(x.relation.label, "edge", n, true);
  }
  return out;
}
