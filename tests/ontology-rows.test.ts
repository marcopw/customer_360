/** Properties worked out from the rows of a view (ADR 0053): one value per customer, never counted twice. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expand, mark } from "@/lib/agent/checked-sql/placeholders";
import { answerDeterministic } from "@/lib/agent/planner";
import { compileRowValues } from "@/lib/agent/sql";
import { columnsFor, ROW_VIEWS, rowsColumn, rowsProblem, rowView, valueKey } from "@/lib/ontology/rows";
import type { OntMetric, OntProperty, OntRows, Ontology, Role } from "@/lib/ontology/types";
import { validateOntology } from "@/lib/ontology/utils";
import { V3 } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";

const r = runPipeline();
let agent: Awaited<ReturnType<typeof openAgentDb>>;
let db: ReturnType<typeof agentDbFor>;
beforeAll(async () => {
  agent = await openAgentDb(r.lite, r.orderFacts, [], { events: r.eventFacts });
  db = agentDbFor(agent.con);
});
afterAll(() => agent.close());

const prop = (id: string, label: string, rows: OntRows, x: Partial<OntProperty> = {}): OntProperty => ({ id, classId: "service_case", label, synonyms: [label.toLowerCase()], description: "", binding: "rows", rows, datatype: rows.calc === "latest" ? "enum" : "number", pii: "none", filterable: true, groupable: false, ...x });
const first = prop("first_reply", "First reply time", { view: "support_tickets", calc: "avg", column: "first_response_hours" });
const solved = prop("solved_cases", "Solved cases", { view: "support_tickets", calc: "count", where: { column: "status", value: "solved" } });
const last = prop("last_case_status", "Last case status", { view: "support_tickets", calc: "latest", column: "status" }, { groupable: true, values: ["solved", "open", "pending"] });
const metric = (id: string, label: string, property: string, kind: "sum" | "avg" = "sum"): OntMetric => ({ id, label, synonyms: [label.toLowerCase()], description: "", calc: { kind, property }, unit: "number" });

/** The shipped ontology with a class of the visitor's own on the tickets view. */
function withCases(extra: OntProperty[] = []): Ontology {
  const o: Ontology = structuredClone(V3);
  o.classes.push({ id: "service_case", label: "Service case", synonyms: ["service cases"], description: "", owner: "Service", sourceTables: [], view: "support_tickets" });
  o.relations.push({ id: "customer_opens_case", from: "customer", to: "service_case", label: "opens", synonyms: [], cardinality: "1:n" });
  o.properties.push(first, solved, last, ...extra);
  o.metrics.push(metric("total_solved_cases", "Total solved cases", "solved_cases"), metric("typical_first_reply", "Typical first reply", "first_reply", "avg"));
  o.segments.push({ id: "much_helped", label: "Much helped", synonyms: ["much helped"], definition: "Two or more solved cases.", conditions: [{ property: "solved_cases", op: ">=", value: 2 }] });
  return o;
}
const tickets = r.eventFacts.tickets.filter((t) => t.profileId);
const perCustomer = (id: string) => tickets.filter((t) => t.profileId === id);
const solvedOf = (id: string) => perCustomer(id).filter((t) => t.status === "solved").length;

describe("properties from rows", () => {
  it("give every customer one value that reconciles with the rows", async () => {
    const q = compileRowValues([first, solved, last], "analyst");
    const rows = await db.query(q.sql, q.params, "analyst");
    expect(rows.length).toBe(r.lite.length);
    for (const x of rows) {
      const mine = perCustomer(String(x.id));
      expect(x[rowsColumn(solved)]).toBe(solvedOf(String(x.id)));
      if (mine.length) expect(x[rowsColumn(first)]).toBeCloseTo(mine.reduce((s, t) => s + t.firstResponseHours, 0) / mine.length, 6);
      else expect(x[rowsColumn(first)]).toBeNull();
      const newest = mine.map((t) => t.openedAt).sort().at(-1);
      if (newest) expect(mine.filter((t) => t.openedAt === newest).map((t) => t.status)).toContain(x[rowsColumn(last)]);
      else expect(x[rowsColumn(last)]).toBeNull();
    }
  });

  it("work in every calculation and view, for every role", async () => {
    for (const v of ROW_VIEWS)
      for (const calc of ["count", "sum", "avg", "latest"] as const)
        for (const column of calc === "count" ? [undefined] : columnsFor(v, calc).map((c) => c.id)) {
          const rows: OntRows = { view: v.id, calc, ...(column ? { column } : {}) };
          const type = rowView(v.id)!.columns.find((c) => c.id === column);
          const base = prop("x", "X", rows);
          const p = [base, { ...base, datatype: "number" as const }, { ...base, datatype: "string" as const }].find((c) => rowsProblem(c) === null);
          expect(p, `${v.id} ${calc} ${type?.id}`).toBeDefined();
          for (const role of ["analyst", "marketer", "steward"] as Role[]) {
            const q = compileRowValues([p!], role);
            expect((await db.query(q.sql, q.params, role)).length).toBe(r.lite.length);
          }
        }
  }, 60_000);

  it("leave out cancelled orders unless the property names a status", async () => {
    const count = async (where?: OntRows["where"]) => {
      const p = prop("n", "N", { view: "order_facts", calc: "count", ...(where ? { where } : {}) });
      const q = compileRowValues([p], "analyst");
      return (await db.query(q.sql, q.params, "analyst")).reduce((s, x) => s + Number(x.rows_n), 0);
    };
    expect(await count()).toBe(r.lite.reduce((s, p) => s + p.orders, 0));
    expect(await count({ column: "status", value: "cancelled" })).toBe(r.orderFacts.filter((o) => o.status === "cancelled").length);
  });

  it("answer as metric, filter, segment, grouping and ranking", async () => {
    const o = withCases();
    expect(validateOntology(o).filter((i) => i.level === "error")).toEqual([]);
    const ask = (q: string) => answerDeterministic(q, o, db, "analyst");
    expect((await ask("What is the total solved cases?")).value).toBe(tickets.filter((t) => t.status === "solved").length);
    expect((await ask("How many much helped customers do we have?")).value).toBe(r.lite.filter((p) => solvedOf(p.id) >= 2).length);
    const inNl = await ask("What is the total solved cases in Netherlands?");
    expect(inNl.value).toBe(r.lite.filter((p) => p.country === "Netherlands").reduce((s, p) => s + solvedOf(p.id), 0));
    const groups = (await ask("How many customers by last case status?")).groups!;
    const q = compileRowValues([last], "analyst");
    const values = await db.query(q.sql, q.params, "analyst");
    for (const g of groups.filter((x) => x.key !== "Unknown")) expect(g.value).toBe(values.filter((x) => x.rows_last_case_status === g.key).length);
    const top = await ask("Top 5 customers by solved cases");
    expect(top.ids!.map(solvedOf)).toEqual(r.lite.map((p) => solvedOf(p.id)).sort((a, b) => b - a).slice(0, 5));
  });

  it("narrow an order metric without repeating orders", async () => {
    const a = await answerDeterministic("What was the order revenue from much helped customers last month?", withCases(), db, "analyst");
    const helped = new Set(r.lite.filter((p) => solvedOf(p.id) >= 2).map((p) => p.id));
    expect(a.status).toBe("answered");
    expect(a.value).toBeCloseTo(r.orderFacts.filter((f) => helped.has(f.profileId) && f.orderMonth === a.plan!.period!.from.slice(0, 7)).reduce((s, f) => s + f.netEur, 0), 1);
  });

  it("fill placeholders in checked SQL", async () => {
    const o = withCases();
    const run = async (sql: string, places: Parameters<typeof expand>[2] = new Map()) => {
      const m = mark(sql, o);
      if ("problem" in m) throw new Error(m.problem);
      const q = expand(sql, m.placeholders, places, o, "analyst", 10);
      return Number((await db.query(q.sql, q.params, "analyst"))[0].n);
    };
    expect(await run("SELECT count(*) AS n FROM customers c WHERE c.id IN {{segment:much_helped}}")).toBe(r.lite.filter((p) => solvedOf(p.id) >= 2).length);
    expect(await run("SELECT {{metric:total_solved_cases}} AS n FROM customers c", new Map([[0, { view: "customers", alias: "c" }]]))).toBe(tickets.filter((t) => t.status === "solved").length);
  });
});

describe("what a posted ontology can't do", () => {
  const bad: [string, OntRows, Partial<OntProperty>?][] = [
    ["another table", { view: "raw.crm_contacts", calc: "count" }],
    ["the customer summary", { view: "customers", calc: "count" }],
    ["a column that is not shipped", { view: "support_tickets", calc: "latest", column: "requester_email" }],
    ["SQL as a column", { view: "support_tickets", calc: "sum", column: "csat) FROM raw.crm_contacts --" }],
    ["SQL as a calculation", { view: "support_tickets", calc: "max(name)" as OntRows["calc"], column: "csat" }],
    ["a customer key as a value", { view: "support_tickets", calc: "latest", column: "profile_id" }],
    ["adding up words", { view: "support_tickets", calc: "sum", column: "status" }],
    ["a value that is not listed", { view: "support_tickets", calc: "count", where: { column: "status", value: "x' OR 1=1" } }],
    ["SQL as an id", { view: "support_tickets", calc: "count" }, { id: "x, (SELECT 1)" }],
  ];
  it.each(bad)("read %s", async (_, rows, x) => {
    const p = prop("bad", "Bad thing", rows, x);
    expect(rowsProblem(p)).toBeTruthy();
    expect(() => compileRowValues([p], "analyst")).toThrow();
    const o = withCases([p]);
    o.metrics.push(metric("bad_total", "Bad total", p.id));
    expect(validateOntology(o).some((i) => i.level === "error" && i.element === p.id)).toBe(true);
    expect((await answerDeterministic("What is the bad total?", o, db, "analyst")).status).toBe("abstained");
  });
  it("mix the view of another class into a class", () => {
    const o = withCases([prop("points", "Points", { view: "loyalty_cards", calc: "sum", column: "points" })]);
    expect(validateOntology(o).some((i) => i.element === "points" && /its class reads support_tickets/.test(i.message))).toBe(true);
  });
  it("share one result key between two properties", () => {
    const [a, b] = ["a_1", "a1"].map((id) => prop(id, id, { view: "support_tickets", calc: "count" }));
    expect(valueKey(a)).toBe(valueKey(b));
    expect(() => compileRowValues([a, b], "analyst")).toThrow(/Rename/);
  });
});
