/**
 * The agent's read-only door to DuckDB. Every compiled statement passes the console's role
 * guard (one SELECT over the role's own schemas) before it runs, with a timeout and a row cap.
 */
import type { DuckDBConnection } from "@duckdb/node-api";
import type { AgentDb } from "../agent/types";
import type { Role } from "../ontology/types";
import { checkQuery, plain } from "./guard";

const TIMEOUT_MS = 5000;
/** No agent statement needs more rows than this: groups are few, customer lists are capped. */
export const AGENT_MAX_ROWS = 5000;

/** Wraps a function that lends a connection per statement as the agent's database. */
export function agentDb(withConnection: <T>(fn: (c: DuckDBConnection) => Promise<T>) => Promise<T>): AgentDb & { statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    async query(sql: string, params: Record<string, string | number | boolean>, role: Role) {
      return withConnection(async (con) => {
        await checkQuery(con, sql, role);
        statements.push(sql);
        const timer = setTimeout(() => con.interrupt(), TIMEOUT_MS);
        try {
          const r = await con.runAndReadAll(`SELECT * FROM (${sql}) AS q LIMIT ${AGENT_MAX_ROWS}`, params);
          return r.getRowObjectsJS().map((x) => plain(x) as Record<string, unknown>);
        } finally {
          clearTimeout(timer);
        }
      });
    },
  };
}

/** An agent database over one open connection (evals and tests). */
export const agentDbFor = (con: DuckDBConnection) => agentDb(async (fn) => fn(con));
