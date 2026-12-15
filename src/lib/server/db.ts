import "server-only";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import type { DataRow } from "../agent/types";
import type { Role } from "../ontology/types";
import type { Profile, ProfileLite } from "../profile/types";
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

export { QueryRejected };
