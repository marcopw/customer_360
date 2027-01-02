/** Classes made in the studio appear in the customer graph, drawn from their definition (ADR 0054). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileRowValues } from "@/lib/agent/sql";
import { customerGraph, graphStats } from "@/lib/graph/build";
import { membersOf, overviewGraph, type OverviewNode } from "@/lib/graph/overview";
import { ownClasses } from "@/lib/graph/own-classes";
import { isRows, rowsColumn, valueKey } from "@/lib/ontology/rows";
import type { OntProperty, Ontology } from "@/lib/ontology/types";
import { V3 } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import type { ProfileLite } from "@/lib/profile/types";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const r = runPipeline();
const p = (x: Partial<OntProperty> & Pick<OntProperty, "id" | "classId" | "label" | "binding">): OntProperty => ({ synonyms: [], description: "", datatype: "number", pii: "none", filterable: true, groupable: false, ...x });
const own: Ontology = structuredClone(V3);
own.classes.push(
  { id: "service_case", label: "Service case", synonyms: [], description: "", owner: "", sourceTables: [], view: "support_tickets" },
  { id: "points_account", label: "Points account", synonyms: [], description: "", owner: "", sourceTables: [] },
  { id: "reply", label: "Reply", synonyms: [], description: "", owner: "", sourceTables: [], view: "support_tickets" },
  { id: "review", label: "Review", synonyms: [], description: "", owner: "", sourceTables: [] },
  { id: "loose", label: "Loose", synonyms: [], description: "", owner: "", sourceTables: [], view: "support_tickets" },
);
own.relations.push(
  { id: "customer_opens_case", from: "customer", to: "service_case", label: "opens", synonyms: [], cardinality: "1:n" },
  { id: "customer_has_points", from: "customer", to: "points_account", label: "saves in", synonyms: [], cardinality: "1:1" },
  { id: "case_gets_reply", from: "service_case", to: "reply", label: "gets", synonyms: [], cardinality: "1:n" },
  { id: "customer_writes_review", from: "customer", to: "review", label: "writes", synonyms: [], cardinality: "1:n" },
);
own.properties.push(
  p({ id: "solved", classId: "service_case", label: "Solved", binding: "rows", rows: { view: "support_tickets", calc: "count", where: { column: "status", value: "solved" } } }),
  p({ id: "balance", classId: "points_account", label: "Balance", binding: "loyaltyPoints" }),
  // a posted ontology may call an address harmless; the graph still leaves it out
  p({ id: "sneaky", classId: "points_account", label: "Sneaky", binding: "email", datatype: "string" }),
  p({ id: "stars", classId: "review", label: "Stars", binding: "planned" }),
  p({ id: "card_points", classId: "loyalty_membership", label: "Card points", binding: "rows", rows: { view: "loyalty_cards", calc: "sum", column: "points" } }),
);
const tickets = (id: string) => r.eventFacts.tickets.filter((t) => t.profileId === id);
const full = new Map(r.profiles.map((x) => [x.id, x]));
const someone = r.lite.find((x) => x.tickets > 1 && x.loyaltyPoints)!;
const without = r.lite.find((x) => x.tickets === 0 && x.loyaltyPoints === null)!;

let close = () => {};
let rows: (ProfileLite & Record<string, unknown>)[];
beforeAll(async () => {
  const agent = await openAgentDb(r.lite, r.orderFacts, [], { events: r.eventFacts });
  close = agent.close;
  const props = [...own.properties.filter(isRows), ...ownClasses(own).flatMap((x) => x.count ?? [])];
  const q = compileRowValues(props, "analyst");
  const values = new Map((await agentDbFor(agent.con).query(q.sql, q.params, "analyst")).map((x) => [x.id, Object.fromEntries(props.map((y) => [valueKey(y), x[rowsColumn(y)]]))]));
  rows = r.lite.map((x) => ({ ...x, ...values.get(x.id) }));
});
afterAll(() => close());
const graphOf = (id: string, o = own) => customerGraph(o, full.get(id)!, r.lite, full, rows.find((x) => x.id === id));
const label = (g: ReturnType<typeof graphOf>) => g.nodes.filter((n) => n.type === "own_class").map((n) => n.label.split(" · ")[0]);

describe("own classes in the graph", () => {
  it("are nodes with the customer's rows and properties as facts", () => {
    const g = graphOf(someone.id);
    expect(label(g)).toEqual(["Service case", "Points account", "Reply"]);
    const mine = tickets(someone.id);
    expect(g.nodes.find((n) => n.id.endsWith(":class:service_case"))!.facts).toEqual([["Support tickets", String(mine.length)], ["Solved", String(mine.filter((t) => t.status === "solved").length)]]);
  });
  it("hang off the class they are connected to", () => {
    const g = graphOf(someone.id);
    expect(g.edges).toContainEqual({ source: someone.id, target: `${someone.id}:class:service_case`, label: "opens", relation: "customer_opens_case" });
    expect(g.edges).toContainEqual({ source: `${someone.id}:class:service_case`, target: `${someone.id}:class:reply`, label: "gets", relation: "case_gets_reply" });
  });
  it("stay away without data, without a relation and when only planned", () => {
    expect(label(graphOf(without.id))).toEqual([]);
    expect(ownClasses(own).map((x) => x.c.id)).not.toContain("loose");
    expect(ownClasses(own).map((x) => x.c.id)).not.toContain("review");
    expect(label(graphOf(someone.id, { ...own, relations: own.relations.filter((x) => x.id !== "customer_has_points") }))).not.toContain("Points account");
  });
  it("never show a personal column", () => {
    const facts = graphOf(someone.id).nodes.filter((n) => n.type === "own_class").flatMap((n) => n.facts!);
    expect(facts.map(([k]) => k)).not.toContain("Sneaky");
    expect(JSON.stringify(facts)).not.toContain("@");
  });
  it("add the visitor's row properties to a shipped node", () => {
    const facts = graphOf(someone.id).nodes.find((n) => n.type === "loyalty_membership")!.facts!;
    expect(facts.map(([k]) => k)).toEqual(["Tier", "Points", "Home store", "Card points"]);
  });
  it("count in the overview and the statistics as the data does", () => {
    const withTickets = r.lite.filter((x) => x.tickets > 0).length;
    const node = overviewGraph(own, rows).nodes.find((n) => n.id === "class:service_case") as OverviewNode;
    expect(node.count).toBe(withTickets);
    expect(membersOf("class:service_case", rows, own)).toHaveLength(withTickets);
    const stats = graphStats(own, r.profiles, rows);
    expect(stats.find((x) => x.element === "Service case")!.count).toBe(r.lite.reduce((s, x) => s + x.tickets, 0));
    expect(stats.find((x) => x.element === "Points account")!.count).toBe(r.lite.filter((x) => x.loyaltyPoints !== null).length);
  });
  it("leave the shipped graph as it was", () => {
    expect(ownClasses(V3)).toEqual([]);
    expect(graphOf(someone.id, V3).nodes.some((n) => n.type === "own_class")).toBe(false);
  });
});
