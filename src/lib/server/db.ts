import "server-only";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import type { AgentDb, DataRow } from "../agent/types";
import { agentDb } from "../warehouse/agent-db";
import type { Role } from "../ontology/types";
import type { Profile, ProfileLite } from "../profile/types";
import type { OrderFact } from "../profile/order-facts";
import { checkQuery, plain, QueryRejected } from "../warehouse/guard";
import { LAYERS, ROLE_SCHEMAS, toCamel, type CatalogTable } from "../warehouse/layers";

const DB_FILE = path.join(process.cwd(), "data", "artifacts", "kestrel.duckdb");
const MAX_ROWS = 500;
const TIMEOUT_MS = 5000;

let instance: Promise<DuckDBInstance> | null = null;

/** One read-only DuckDB instance per server process. File access is switched off. */
function db(): Promise<DuckDBInstance> {
  if (!instance) {
    if (!existsSync(DB_FILE)) throw new Error('Missing data/artifacts/kestrel.duckdb. Run "npm run pipeline".');
    const scratch = path.join("/tmp", "duckdb");
    mkdirSync(scratch, { recursive: true });
    instance = DuckDBInstance.create(DB_FILE, {
      access_mode: "READ_ONLY",
      threads: "2",
      memory_limit: "256MB",
      temp_directory: scratch,
      home_directory: scratch,
      extension_directory: scratch,
      autoinstall_known_extensions: "false",
      enable_external_access: "false",
    }).catch((e) => {
      instance = null;
      throw e;
    });
  }
  return instance;
}

async function withConnection<T>(fn: (c: DuckDBConnection) => Promise<T>): Promise<T> {
  const con = await (await db()).connect();
  try {
    return await fn(con);
  } finally {
    con.closeSync();
  }
}

const camelRow = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [toCamel(k), plain(v)]));

let rowsCache: ProfileLite[] | null = null;
/** The profile summary mart, read from DuckDB and mapped back to the app's field names. */
export async function getLiteFromDb(): Promise<ProfileLite[]> {
  if (!rowsCache) {
    rowsCache = await withConnection(async (c) => {
      const r = await c.runAndReadAll("SELECT * FROM marts.profile_summary");
      return r.getRowObjectsJS().map((x) => camelRow(x) as unknown as ProfileLite);
    });
  }
  return rowsCache;
}
export const getRowsFromDb = async () => (await getLiteFromDb()) as unknown as DataRow[];

let agentDbCache: AgentDb | null = null;
/** The agent's door to the role views: compiled plans run here, role-checked, read-only. */
export function getAgentDb(): AgentDb {
  if (!agentDbCache) agentDbCache = agentDb(withConnection);
  return agentDbCache;
}

export async function getProfileFromDb(id: string): Promise<Profile | undefined> {
  return withConnection(async (c) => {
    const r = await c.runAndReadAll("SELECT doc FROM core.golden_profiles WHERE id = $id", { id });
    const row = r.getRowObjects()[0];
    return row ? (JSON.parse(String(row.doc)) as Profile) : undefined;
  });
}

export interface ConsoleResult {
  columns: { name: string; type: string }[];
  rows: unknown[][];
  truncated: boolean;
  ms: number;
}

/** Runs one read-only SELECT for a role, inside the role's schema, with a row cap and a timeout. */
export async function runConsoleQuery(sql: string, role: Role): Promise<ConsoleResult> {
  const text = sql.trim().replace(/;\s*$/, "");
  if (!text) throw new QueryRejected("Type a query.");
  if (text.length > 5000) throw new QueryRejected("Query too long.");
  return withConnection(async (c) => {
    await checkQuery(c, text, role);
    await c.run(`USE ${ROLE_SCHEMAS[role][0]}`);
    const t0 = Date.now();
    const timer = setTimeout(() => c.interrupt(), TIMEOUT_MS);
    try {
      const r = await c.runAndReadAll(`SELECT * FROM (${text}) AS q LIMIT ${MAX_ROWS + 1}`);
      const names = r.columnNames();
      const types = r.columnTypes().map((t) => t.toString());
      const all = r.getRowsJS().map((row) => row.map(plain));
      return { columns: names.map((name, i) => ({ name, type: types[i] })), rows: all.slice(0, MAX_ROWS), truncated: all.length > MAX_ROWS, ms: Date.now() - t0 };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/interrupt/i.test(msg)) throw new QueryRejected(`Stopped after ${TIMEOUT_MS / 1000} seconds.`);
      throw new QueryRejected(msg.replace(/^[A-Za-z ]+Error: /, ""));
    } finally {
      clearTimeout(timer);
    }
  });
}

let catalogCache: { layers: typeof LAYERS; tables: CatalogTable[]; bytes: number; version: string } | null = null;
/** The physical catalogue, read from DuckDB's own system tables. */
export async function getCatalog() {
  if (!catalogCache) {
    catalogCache = await withConnection(async (c) => {
      const tables = (await c.runAndReadAll(`SELECT schema_name, table_name, estimated_size, comment FROM duckdb_tables() WHERE database_name = current_database()`)).getRowObjectsJS();
      const views = (await c.runAndReadAll(`SELECT schema_name, view_name, comment FROM duckdb_views() WHERE database_name = current_database() AND NOT internal`)).getRowObjectsJS();
      const cols = (
        await c.runAndReadAll(`SELECT schema_name, table_name, column_name, data_type, is_nullable, comment FROM duckdb_columns() WHERE database_name = current_database() ORDER BY schema_name, table_name, column_index`)
      ).getRowObjectsJS();
      const size = (await c.runAndReadAll(`SELECT total_blocks * block_size AS bytes FROM pragma_database_size() WHERE database_name = current_database()`)).getRowObjectsJS()[0];
      const version = String((await c.runAndReadAll("SELECT version() AS v")).getRowObjectsJS()[0].v);
      const colsOf = (s: unknown, t: unknown) =>
        cols.filter((x) => x.schema_name === s && x.table_name === t).map((x) => ({ name: String(x.column_name), type: String(x.data_type), nullable: Boolean(x.is_nullable), comment: (x.comment as string) || null }));
      const order = LAYERS.map((l) => l.schema);
      const all: CatalogTable[] = [
        ...tables.map((t) => ({ schema: String(t.schema_name), name: String(t.table_name), kind: "table" as const, rows: Number(t.estimated_size), comment: (t.comment as string) || null, columns: colsOf(t.schema_name, t.table_name) })),
        ...views.map((v) => ({ schema: String(v.schema_name), name: String(v.view_name), kind: "view" as const, rows: null, comment: (v.comment as string) || null, columns: colsOf(v.schema_name, v.view_name) })),
      ].sort((a, b) => order.indexOf(a.schema) - order.indexOf(b.schema) || a.name.localeCompare(b.name));
      return { layers: LAYERS, tables: all, bytes: Number(size?.bytes ?? 0), version };
    });
  }
  return catalogCache;
}

/** How a source row maps to an identity record key, for tracing a failing row into the profiles. */
const IDENTITY_KEY: Record<string, string> = {
  crm_contacts: "'crm:' || r.crm_id",
  shop_customers: "'shop:' || r.shop_customer_id",
  shop_orders: "'shop:' || r.shop_customer_id",
  loyalty_members: "'loyalty:' || r.member_no",
  support_tickets: "'support:' || r.requester_id",
  esp_subscribers: "'esp:' || r.subscriber_id",
};

export interface CheckFailureDetail {
  table: string;
  primaryKey: string;
  total: number;
  columns: string[];
  rows: Record<string, unknown>[];
  impact: { rows: number; records: number; inProfiles: number; people: number; peopleWithProfile: number } | null;
}

/** Every failing row of one contract check (first 50 shown), read from the raw layer, plus where those rows ended up. */
export async function getCheckFailures(checkId: string, mask: (field: string, v: unknown) => unknown): Promise<CheckFailureDetail | null> {
  const { CONTRACTS } = await import("../quality/contracts");
  return withConnection(async (c) => {
    const head = (await c.runAndReadAll("SELECT \"table\", count(*) AS n FROM staging.check_failures WHERE check_id = $id GROUP BY 1", { id: checkId })).getRowObjectsJS()[0];
    if (!head) return null;
    const contract = CONTRACTS.find((x) => x.table === head.table);
    if (!contract) return null;
    const t = contract.table; // identifier from the contract list, never from the request
    const pk = contract.primaryKey;
    const rows = (
      await c.runAndReadAll(
        `SELECT r.* FROM raw.${t} r JOIN (SELECT DISTINCT row_id FROM staging.check_failures WHERE check_id = $id) f ON CAST(r.${pk} AS VARCHAR) = f.row_id ORDER BY r.${pk} LIMIT 50`,
        { id: checkId },
      )
    ).getRowObjectsJS();
    const columns = rows.length ? Object.keys(rows[0]) : contract.fields.map((f) => f.name);
    let impact: CheckFailureDetail["impact"] = null;
    const key = IDENTITY_KEY[t];
    if (key) {
      const r = (
        await c.runAndReadAll(
          `WITH f AS (SELECT DISTINCT ${key} AS record_key FROM raw.${t} r JOIN (SELECT DISTINCT row_id FROM staging.check_failures WHERE check_id = $id) x ON CAST(r.${pk} AS VARCHAR) = x.row_id),
                p AS (SELECT DISTINCT k.person_id FROM f JOIN answer_key.record_person k USING (record_key))
           SELECT (SELECT count(*) FROM f) AS records,
                  (SELECT count(*) FROM f JOIN core.record_lineage l USING (record_key)) AS in_profiles,
                  (SELECT count(*) FROM p) AS people,
                  (SELECT count(DISTINCT p.person_id) FROM p JOIN answer_key.record_person k USING (person_id) JOIN core.record_lineage l USING (record_key)) AS people_with_profile`,
          { id: checkId },
        )
      ).getRowObjectsJS()[0];
      impact = { rows: Number(head.n), records: Number(r.records), inProfiles: Number(r.in_profiles), people: Number(r.people), peopleWithProfile: Number(r.people_with_profile) };
    }
    return {
      table: t,
      primaryKey: pk,
      total: Number(head.n),
      columns,
      rows: rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, mask(k, plain(v))]))),
      impact,
    };
  });
}

export { QueryRejected };

let orderFactsCache: OrderFact[] | null = null;
/** The order-fact mart with app field names. The studio preview rebuilds measure facts from it for a draft model. */
export async function getOrderFactsFromDb(): Promise<OrderFact[]> {
  if (!orderFactsCache) {
    orderFactsCache = await withConnection(async (c) => {
      const r = await c.runAndReadAll("SELECT * FROM marts.order_facts ORDER BY order_date, order_id");
      return r.getRowObjectsJS().map((x) => {
        const row = camelRow(x) as Record<string, unknown>;
        row.orderDate = String(row.orderDate).slice(0, 10);
        return row as unknown as OrderFact;
      });
    });
  }
  return orderFactsCache;
}

/** The event calendar mart, dates as YYYY-MM-DD. */
export async function getCalendarFromDb(): Promise<{ event_id: string; name: string; kind: string; country: string | null; start_date: string; end_date: string }[]> {
  return withConnection(async (c) => {
    const r = await c.runAndReadAll("SELECT event_id, name, kind, country, start_date, end_date FROM marts.event_calendar ORDER BY start_date, event_id");
    return r.getRowObjectsJS().map((x) => {
      const e = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
      return { event_id: String(e.event_id), name: String(e.name), kind: String(e.kind), country: e.country ? String(e.country) : null, start_date: String(e.start_date).slice(0, 10), end_date: String(e.end_date).slice(0, 10) };
    });
  });
}
