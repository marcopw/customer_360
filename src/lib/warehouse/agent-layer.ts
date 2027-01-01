/**
 * The part of the warehouse the agent reads: the profile summary and order facts marts and
 * the role views over them. One function builds it, for the DuckDB file at build time and for
 * an in-memory database in evals and tests, so both read exactly the same views.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import type { Role } from "../ontology/types";
import type { OrderFact } from "../profile/order-facts";
import { toSnake } from "./layers";
import type { EventFacts } from "../profile/event-facts";
import { CAMPAIGN_EXPOSURE_COLUMNS, EMAIL_EVENT_COLUMNS, EVENT_CALENDAR_COLUMNS, LOYALTY_CARD_COLUMNS, ORDER_FACT_COLUMNS, PROFILE_COLUMNS, SOURCE_DAILY_VOLUME_COLUMNS, TICKET_COLUMNS, WEB_EVENT_COLUMNS, WEEKLY_FACT_COLUMNS } from "./agent-columns";

/** Marts besides profiles, orders and weekly facts: what refute reads, and the dated events checked SQL reads. */
export interface AgentMarts {
  calendar?: object[];
  volume?: object[];
  exposures?: object[];
  events?: EventFacts;
}

export { ORDER_FACT_COLUMNS, PROFILE_COLUMNS };

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Masked select list for the profile summary, mirroring the mask_pii policy. */
export const MASKED_PROFILE_COLUMNS = `
  * REPLACE (
    regexp_replace(name, '(\\S)\\S*', '\\1•', 'g') AS name,
    CASE WHEN email IS NULL THEN NULL ELSE email[1] || '•••@' || split_part(email, '@', 2) END AS email,
    CASE WHEN phone IS NULL THEN NULL ELSE '+' || phone[1:2] || ' ••• •••' || phone[-3:] END AS phone,
    CASE WHEN postcode IS NULL THEN NULL ELSE split_part(postcode, ' ', 1)[1:2] || '•• •••' END AS postcode,
    NULL::BIGINT AS age
  )`;

export const AGENT_ROLES: Role[] = ["analyst", "marketer", "steward"];

async function load(con: DuckDBConnection, dir: string, table: string, columns: Record<string, string>, rows: object[]) {
  const file = path.join(dir, `${table.replace(".", "__")}.ndjson`);
  // every row gets every column (missing ones as null), so partial rows from tests load too
  const keys = Object.keys(columns);
  writeFileSync(file, rows.map((r) => JSON.stringify(Object.fromEntries(keys.map((k) => [toSnake(k), (r as Record<string, unknown>)[k] ?? null])))).join("\n") || "");
  const cols = `{${keys.map((k) => `${q(toSnake(k))}: ${q(columns[k])}`).join(", ")}}`;
  const empty = rows.length === 0;
  await con.run(
    empty
      ? `CREATE TABLE ${table} (${keys.map((k) => `${toSnake(k)} ${columns[k]}`).join(", ")})`
      : `CREATE TABLE ${table} AS SELECT * FROM read_json(${q(file)}, format = 'newline_delimited', columns = ${cols}, dateformat = '%Y-%m-%d')`,
  );
}

/** Creates marts.profile_summary, marts.order_facts and the agent's role views. */
export async function createAgentLayer(con: DuckDBConnection, lite: object[], orderFacts: OrderFact[], weeklyFacts: object[] = [], marts: AgentMarts = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "kestrel-agent-"));
  try {
    for (const s of ["marts", ...AGENT_ROLES]) await con.run(`CREATE SCHEMA IF NOT EXISTS ${s}`);
    await load(con, dir, "marts.profile_summary", PROFILE_COLUMNS, lite);
    await con.run(`COMMENT ON TABLE marts.profile_summary IS 'One row per golden profile: segment, value, churn, consent and next best action. The agent and the customer list read this table.'`);
    await load(con, dir, "marts.order_facts", ORDER_FACT_COLUMNS, orderFacts);
    await con.run(
      `COMMENT ON TABLE marts.order_facts IS 'One row per order that passed the contract checks and belongs to a golden profile, with net revenue (fulfilled only) and the buyer''s non-personal attributes. The agent answers period, channel, store and category questions from it.'`,
    );
    for (const role of AGENT_ROLES) {
      await con.run(`CREATE VIEW ${role}.customers AS SELECT ${role === "steward" ? "*" : MASKED_PROFILE_COLUMNS} FROM marts.profile_summary`);
      // order facts carry no personal data, so every role sees the same columns
      await con.run(`CREATE VIEW ${role}.order_facts AS SELECT * REPLACE (coalesce(ordered_at, CAST(order_date AS TIMESTAMP)) AS ordered_at) FROM marts.order_facts`);
    }
    await load(con, dir, "marts.weekly_facts", WEEKLY_FACT_COLUMNS, weeklyFacts);
    await con.run(`COMMENT ON TABLE marts.weekly_facts IS 'One row per Monday-start week, country and segment. Detect and decompose read this table.'`);
    for (const role of AGENT_ROLES) await con.run(`CREATE VIEW ${role}.weekly_facts AS SELECT * FROM marts.weekly_facts`);
    // dated events: always there, empty when a caller has none, so every agent database has the same views
    for (const [name, columns, rows, comment] of [
      ["email_events", EMAIL_EVENT_COLUMNS, marts.events?.email, "One row per marketing email event (sent, open, click, bounce, unsubscribe) with its campaign and date, linked to the golden profile."],
      ["support_tickets", TICKET_COLUMNS, marts.events?.tickets, "One row per support ticket with the date it was opened, linked to the golden profile. Contact details stay in staging."],
      ["web_events", WEB_EVENT_COLUMNS, marts.events?.web, "One row per website or app event. Visitors who were not logged in have no profile_id."],
      ["loyalty_cards", LOYALTY_CARD_COLUMNS, marts.events?.cards, "One row per loyalty card with its tier and points today, linked to the golden profile. The card number stays in staging."],
    ] as const) {
      await load(con, dir, `marts.${name}`, columns, [...(rows ?? [])]);
      await con.run(`COMMENT ON TABLE marts.${name} IS ${q(comment)}`);
      for (const role of AGENT_ROLES) await con.run(`CREATE VIEW ${role}.${name} AS SELECT * FROM marts.${name}`);
    }
    if (marts.calendar) {
      await load(con, dir, "marts.event_calendar", EVENT_CALENDAR_COLUMNS, marts.calendar);
      await load(con, dir, "marts.source_daily_volume", SOURCE_DAILY_VOLUME_COLUMNS, marts.volume ?? []);
      await load(con, dir, "marts.campaign_exposures", CAMPAIGN_EXPOSURE_COLUMNS, marts.exposures ?? []);
      for (const role of AGENT_ROLES) {
        await con.run(`CREATE VIEW ${role}.event_calendar AS SELECT * FROM marts.event_calendar`);
        await con.run(`CREATE VIEW ${role}.source_daily_volume AS SELECT * FROM marts.source_daily_volume`);
        await con.run(`CREATE VIEW ${role}.campaign_exposures AS SELECT * FROM marts.campaign_exposures`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** An in-memory database with only the agent layer, for evals and tests. */
export async function openAgentDb(lite: object[], orderFacts: OrderFact[], weeklyFacts: object[] = [], marts: AgentMarts = {}): Promise<{ con: DuckDBConnection; close: () => void }> {
  const db = await DuckDBInstance.create(":memory:", { threads: "2" });
  const con = await db.connect();
  await createAgentLayer(con, lite, orderFacts, weeklyFacts, marts);
  return {
    con,
    close: () => {
      con.closeSync();
      db.closeSync();
    },
  };
}
