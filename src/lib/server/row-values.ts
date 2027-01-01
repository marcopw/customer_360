import "server-only";
import { compileRowValues } from "../agent/sql";
import { ownClasses } from "../graph/own-classes";
import { isRows, rowsColumn, rowsProblem, valueKey } from "../ontology/rows";
import type { OntProperty, Ontology, Role } from "../ontology/types";
import { getAgentDb } from "./db";

/**
 * What each customer's row properties come to, by customer id (ADR 0053), and how many rows each of
 * the visitor's own classes has (ADR 0054). Empty for an ontology without any.
 */
export async function rowValues(o: Ontology, role: Role, customer?: string): Promise<Map<string, Record<string, unknown>>> {
  const all = [...o.properties.filter((p) => isRows(p) && !rowsProblem(p)), ...ownClasses(o).flatMap((x) => x.count ?? [])];
  const props = [...new Map(all.map((p): [string, OntProperty] => [valueKey(p), p])).values()];
  if (!props.length) return new Map();
  const q = compileRowValues(props, role, customer);
  const rows = await getAgentDb().query(q.sql, q.params, role);
  return new Map(rows.map((r) => [String(r.id), Object.fromEntries(props.map((p) => [valueKey(p), r[rowsColumn(p)]]))]));
}
