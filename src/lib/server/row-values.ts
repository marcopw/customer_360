import "server-only";
import { compileRowValues } from "../agent/sql";
import { isRows, rowsColumn, rowsProblem, valueKey } from "../ontology/rows";
import type { Ontology, Role } from "../ontology/types";
import { getAgentDb } from "./db";

/** What each customer's row properties come to, by customer id (ADR 0053). Empty for an ontology without any. */
export async function rowValues(o: Ontology, role: Role): Promise<Map<string, Record<string, unknown>>> {
  const props = o.properties.filter((p) => isRows(p) && !rowsProblem(p));
  if (!props.length) return new Map();
  const q = compileRowValues(props, role);
  const rows = await getAgentDb().query(q.sql, q.params, role);
  return new Map(rows.map((r) => [String(r.id), Object.fromEntries(props.map((p) => [valueKey(p), r[rowsColumn(p)]]))]));
}
