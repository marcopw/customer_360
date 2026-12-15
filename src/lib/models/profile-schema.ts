/**
 * Profiles the physical tables the pipeline actually produced: every column, the type observed
 * in the data, its share of empty values and its number of distinct values. The Data models page
 * shows this next to the type declared in the data contract, so drift between the two is visible.
 */
export type ObservedType = "string" | "number" | "boolean" | "date" | "datetime" | "mixed" | "empty";

export interface ColumnProfile {
  name: string;
  observed: ObservedType;
  nullPct: number;
  distinct: number;
}

export interface TableProfile {
  table: string;
  rows: number;
  columns: ColumnProfile[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function typeOf(v: unknown): ObservedType | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "string") return ISO_DATETIME.test(v) ? "datetime" : ISO_DATE.test(v) ? "date" : "string";
  return "string";
}

export function profileTable(table: string, rows: Record<string, unknown>[]): TableProfile {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(0, 200))
    for (const k of Object.keys(r))
      if (!seen.has(k)) {
        seen.add(k);
        names.push(k);
      }
  const columns = names.map((name) => {
    const types = new Set<ObservedType>();
    const values = new Set<string>();
    let nulls = 0;
    for (const r of rows) {
      const v = r[name];
      const t = typeOf(v);
      if (!t) {
        nulls++;
        continue;
      }
      types.add(t);
      if (values.size < 100_000) values.add(typeof v === "object" ? JSON.stringify(v) : String(v));
    }
    // A date column holding some full timestamps is a date-time column.
    if (types.has("date") && types.has("datetime")) types.delete("date");
    const observed: ObservedType = types.size === 0 ? "empty" : types.size === 1 ? [...types][0] : "mixed";
    return { name, observed, nullPct: rows.length ? nulls / rows.length : 0, distinct: values.size };
  });
  return { table, rows: rows.length, columns };
}
