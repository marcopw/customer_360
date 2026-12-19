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

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Column types of marts.profile_summary, in the order of ProfileLite. */
export const PROFILE_COLUMNS: Record<string, string> = {
  id: "VARCHAR", name: "VARCHAR", email: "VARCHAR", phone: "VARCHAR", city: "VARCHAR", region: "VARCHAR", country: "VARCHAR", segment: "VARCHAR",
  orders: "BIGINT", revenue: "DOUBLE", clv: "DOUBLE", churnRisk: "DOUBLE", churnBand: "VARCHAR", recencyDays: "BIGINT", topCategory: "VARCHAR",
  emailConsent: "BOOLEAN", consentConflict: "BOOLEAN", loyaltyTier: "VARCHAR", tickets: "BIGINT", avgCsat: "DOUBLE", sources: "VARCHAR[]", records: "BIGINT",
  householdSize: "BIGINT", householdId: "VARCHAR", sessions30d: "BIGINT", nba: "VARCHAR", nbaRule: "VARCHAR", postcode: "VARCHAR", age: "BIGINT",
  fulfilledOrders: "BIGINT", returns: "BIGINT", aov: "DOUBLE", categories: "VARCHAR[]", emailSent: "BIGINT", emailOpens: "BIGINT",
};

/** Column types of marts.order_facts. */
export const ORDER_FACT_COLUMNS: Record<keyof OrderFact, string> = {
  orderId: "VARCHAR", profileId: "VARCHAR", orderDate: "DATE", orderMonth: "VARCHAR", channel: "VARCHAR", storeId: "VARCHAR", storeName: "VARCHAR", category: "VARCHAR", items: "BIGINT",
  totalEur: "DOUBLE", discountEur: "DOUBLE", status: "VARCHAR", netEur: "DOUBLE", isFulfilled: "BIGINT", isReturned: "BIGINT", isPlaced: "BIGINT", country: "VARCHAR", region: "VARCHAR", city: "VARCHAR", segment: "VARCHAR",
  loyaltyTier: "VARCHAR", emailConsent: "BOOLEAN",
};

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
export async function createAgentLayer(con: DuckDBConnection, lite: object[], orderFacts: OrderFact[]) {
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
      await con.run(`CREATE VIEW ${role}.order_facts AS SELECT * FROM marts.order_facts`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** An in-memory database with only the agent layer, for evals and tests. */
export async function openAgentDb(lite: object[], orderFacts: OrderFact[]): Promise<{ con: DuckDBConnection; close: () => void }> {
  const db = await DuckDBInstance.create(":memory:", { threads: "2" });
  const con = await db.connect();
  await createAgentLayer(con, lite, orderFacts);
  return {
    con,
    close: () => {
      con.closeSync();
      db.closeSync();
    },
  };
}
