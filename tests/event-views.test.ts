/** Dated views of email events, support tickets and web events (ADR 0042). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerDeterministic } from "@/lib/agent/planner";
import { V1, V2, V3 } from "@/lib/ontology/versions";
import { VIEWS, viewsOf } from "@/lib/ontology/views";
import { runPipeline } from "@/lib/pipeline";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import type { Role } from "@/lib/ontology/types";

const ROLES: Role[] = ["analyst", "marketer", "steward"];
const r = runPipeline();
let agent: Awaited<ReturnType<typeof openAgentDb>>;
let db: ReturnType<typeof agentDbFor>;
beforeAll(async () => {
  agent = await openAgentDb(r.lite, r.orderFacts, [], { events: r.eventFacts });
  db = agentDbFor(agent.con);
});
afterAll(() => agent.close());
const one = async (sql: string, role: Role = "analyst") => (await db.query(sql, {}, role))[0];

describe("dated views", () => {
  it("reconcile with their sources, for every role", async () => {
    const src = r.warehouse.clean;
    for (const role of ROLES) {
      expect(Number((await one(`SELECT count(*) AS n FROM ${role}.email_events`, role)).n)).toBe(src.email_events.length);
      expect(Number((await one(`SELECT count(*) AS n FROM ${role}.support_tickets`, role)).n)).toBe(src.support_tickets.length);
      expect(Number((await one(`SELECT count(*) AS n FROM ${role}.web_events`, role)).n)).toBe(src.web_events.length);
      expect(Number((await one(`SELECT count(*) AS n FROM ${role}.loyalty_cards`, role)).n)).toBe(src.loyalty_members.length);
    }
  });
  it("add up to the totals already on each customer", async () => {
    const opens = await db.query("SELECT profile_id AS id, count(*) AS n FROM analyst.email_events WHERE event_type = 'open' GROUP BY 1", {}, "analyst");
    const tickets = await db.query("SELECT profile_id AS id, count(*) AS n FROM analyst.support_tickets GROUP BY 1", {}, "analyst");
    const map = (rows: Record<string, unknown>[]) => new Map(rows.map((x) => [String(x.id), Number(x.n)]));
    const [o, t] = [map(opens), map(tickets)];
    for (const p of r.lite) {
      expect(o.get(p.id) ?? 0).toBe(p.emailOpens);
      expect(t.get(p.id) ?? 0).toBe(p.tickets);
    }
  });
  it("give an open rate per campaign", async () => {
    const rows = await db.query("SELECT campaign_id AS c, count(*) FILTER (WHERE event_type = 'open') AS opens, count(*) FILTER (WHERE event_type = 'sent') AS sent FROM analyst.email_events GROUP BY 1", {}, "analyst");
    const src = r.warehouse.clean.email_events;
    for (const x of rows) {
      expect(Number(x.opens)).toBe(src.filter((e) => e.campaign_id === x.c && e.type === "open").length);
      expect(Number(x.sent)).toBe(src.filter((e) => e.campaign_id === x.c && e.type === "sent").length);
    }
    expect(rows.filter((x) => Number(x.sent) > 0).length).toBe(9);
  });
  it("hold nothing personal, and only the columns the ontology describes", async () => {
    const personal = /name$|email$|phone|postcode|age$|dob|subscriber|requester|anonymous|user_id|household/;
    for (const v of VIEWS) {
      const cols = await db.query(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'analyst' AND table_name = '${v.id}'`, {}, "analyst");
      const real = cols.map((c) => String(c.c));
      for (const c of v.columns) expect(real, `${v.id}.${c.id}`).toContain(c.id);
      for (const c of v.columns.map((x) => x.id).filter((x) => x !== "campaign_name" && x !== "store_name")) expect(c).not.toMatch(personal);
      if (["email_events", "support_tickets", "web_events", "loyalty_cards"].includes(v.id)) expect(v.columns.map((c) => c.id).sort()).toEqual(real.sort());
    }
  });
  it("follow the relations of the ontology in use", () => {
    expect(viewsOf(V3).map((v) => v.id)).toEqual(["customers", "order_facts", "email_events", "support_tickets", "web_events", "loyalty_cards"]);
    expect(viewsOf(V1).map((v) => v.id)).toEqual(["customers", "order_facts"]);
    expect(viewsOf({ ...V2, relations: V2.relations.filter((x) => x.id !== "customer_receives_email") }).map((v) => v.id)).not.toContain("email_events");
    // an ontology saved before the views existed still gets them
    expect(viewsOf({ ...V3, views: undefined })).toHaveLength(6);
  });
  it("makes 'opened an email' a group instead of a request for addresses", async () => {
    const a = await answerDeterministic("How many customers opened an email?", V3, db, "analyst");
    expect(a.value).toBe(r.lite.filter((p) => p.emailOpens > 0).length);
  });
});
