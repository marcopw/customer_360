/**
 * Guards the read-only SQL console. DuckDB parses the query (json_serialize_sql only accepts
 * SELECT statements), then every table and table function in the syntax tree is checked
 * against the schemas the role may read. The database is also opened read-only with file
 * access disabled, so this is a second line of defence, not the only one.
 */
import type { DuckDBConnection } from "@duckdb/node-api";
import type { Role } from "../ontology/types";
import { ALLOWED_TABLE_FUNCTIONS, CATALOG_SCHEMAS, ROLE_SCHEMAS } from "./layers";

export class QueryRejected extends Error {}

type Node = Record<string, unknown>;

function walk(node: unknown, visit: (n: Node) => void) {
  if (Array.isArray(node)) for (const x of node) walk(x, visit);
  else if (node && typeof node === "object") {
    visit(node as Node);
    for (const v of Object.values(node)) walk(v, visit);
  }
}

export async function checkQuery(con: DuckDBConnection, sql: string, role: Role): Promise<void> {
  const reader = await con.runAndReadAll("SELECT json_serialize_sql($sql) AS ast", { sql });
  const ast = JSON.parse(String(reader.getRowObjects()[0].ast)) as { error: boolean; error_message?: string; statements?: unknown[] };
  if (ast.error) {
    const msg = ast.error_message ?? "Invalid query";
    throw new QueryRejected(/Only SELECT/i.test(msg) ? "Only SELECT queries are allowed. The warehouse is read-only." : msg);
  }
  if ((ast.statements?.length ?? 0) !== 1) throw new QueryRejected("Run one statement at a time.");

  const allowed = new Set([...ROLE_SCHEMAS[role], ...CATALOG_SCHEMAS]);
  const ctes = new Set<string>();
  walk(ast.statements, (n) => {
    const map = (n.cte_map as { map?: { key: string }[] } | undefined)?.map;
    if (map) for (const m of map) ctes.add(m.key.toLowerCase());
  });
  walk(ast.statements, (n) => {
    if (n.type === "BASE_TABLE") {
      const catalog = String(n.catalog_name ?? "");
      const schema = String(n.schema_name ?? "").toLowerCase();
      const table = String(n.table_name ?? "");
      if (catalog && !["", "kestrel", "system", "temp"].includes(catalog.toLowerCase())) throw new QueryRejected(`Catalog ${catalog} is not available.`);
      if (!schema) {
        if (ctes.has(table.toLowerCase())) return;
        if (/[./\\]/.test(table)) throw new QueryRejected("Reading files is not allowed.");
        return; // resolves inside the role's own schema (set with USE)
      }
      if (!allowed.has(schema)) throw new QueryRejected(`The ${role} role cannot read the ${schema} schema. Allowed: ${ROLE_SCHEMAS[role].join(", ")}.`);
    }
    if (n.type === "TABLE_FUNCTION") {
      const fn = n.function as { function_name?: string } | undefined;
      const name = String(fn?.function_name ?? "").toLowerCase();
      if (!ALLOWED_TABLE_FUNCTIONS.includes(name)) throw new QueryRejected(`The table function ${name || "(unknown)"} is not allowed in the console.`);
    }
  });
}

/** Converts DuckDB values to plain JSON-safe values. */
export function plain(v: unknown): unknown {
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}
