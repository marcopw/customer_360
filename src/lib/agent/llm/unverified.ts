/**
 * Opt-in fallback after the grounded agent abstains: a language model writes its own SQL
 * over the masked views of the visitor's role. It is labelled unverified because nothing
 * checks its definitions against the ontology, and it never counts towards the evals.
 * The model only ever queries the masked analyst views, and even the masked personal values
 * in its results are replaced by placeholders, so no personal data reaches the model for any
 * role. The user then sees the same query run on the views their role may read.
 */
import { Redactor } from "./redact";
import { CAPS, unsupportedNumbers, type Provider } from "./shared";

export const RUN_SQL = {
  name: "run_sql",
  description: "Run one read-only DuckDB SELECT over the views listed in the system prompt. Returns columns and up to 25 rows, or the error.",
  parameters: { type: "object", properties: { sql: { type: "string", description: "One SELECT statement, no semicolon" } }, required: ["sql"] },
} as const;

export interface SqlRun {
  columns: { name: string; type: string }[];
  rows: unknown[][];
  truncated: boolean;
}

export interface UnverifiedAnswer {
  status: "answered" | "failed";
  text: string;
  sql?: string;
  table?: { columns: string[]; rows: (string | number | null)[][] };
  warnings: string[];
  engine: Provider["id"];
  model: string;
  usage: { input: number; output: number };
}

const SYSTEM = (catalog: string) => `You answer a question about Kestrel Outdoor B.V.'s customers by writing DuckDB SQL.

The governed agent could not answer it, so this answer is shown as UNVERIFIED. Work only through the run_sql tool and only over these views. Personal values in results are replaced by placeholders like [[personal_1]]; refer to them by placeholder if needed, never guess them:

${catalog}

Rules:
- One SELECT per call, no semicolon. Fix and retry if the tool returns an error.
- State every definition you had to choose (for example what "top 10%" or "active" means here) in one short sentence.
- Every figure in your answer must come from a tool result. Lead with the result, at most three sentences.`;

const cell = (v: unknown): string | number | null => (v === null || v === undefined ? null : typeof v === "number" ? Math.round(v * 100) / 100 : typeof v === "object" ? JSON.stringify(v) : String(v as string));

/** Masked personal values in the analyst views all contain a bullet. */
const personalCells = (r: SqlRun) => r.rows.flatMap((row) => row.filter((c): c is string => typeof c === "string" && c.includes("•")));

export async function answerUnverified(
  p: Provider,
  question: string,
  catalog: string,
  run: (sql: string) => Promise<SqlRun>,
  display?: (sql: string) => Promise<SqlRun>,
): Promise<UnverifiedAnswer> {
  let last: { sql: string; result: SqlRun } | null = null;
  const redactor = new Redactor();
  const runTool = async (input: unknown) => {
    const sql = typeof input === "object" && input && "sql" in input ? String((input as { sql: unknown }).sql) : "";
    try {
      const result = await run(sql);
      last = { sql, result };
      const rows = result.rows.slice(0, CAPS.maxCustomers).map((r) => r.map(cell));
      return JSON.stringify({ columns: result.columns.map((c) => c.name), rows: redactor.redact(rows, personalCells(result)), truncated: result.truncated || result.rows.length > CAPS.maxCustomers });
    } catch (e) {
      return `Invalid query: ${e instanceof Error ? e.message : String(e)}`;
    }
  };
  const out = await p.loop({ system: SYSTEM(catalog), user: `Question: ${question}`, tool: RUN_SQL, runTool });
  const base = { engine: p.id, model: p.model, usage: out.usage };
  const warnings = [
    "Unverified: the model chose its own definitions. The ontology did not check them, and the evals do not cover this answer.",
    "No personal data was sent to the model: it queried masked views and saw placeholders for personal values.",
  ];
  const got = last as { sql: string; result: SqlRun } | null;
  if (!got || out.refused) return { ...base, status: "failed", text: "The model could not produce a query that runs.", warnings };
  // the user sees the query on the views their role may read (unmasked for stewards)
  let shown = got.result;
  if (display) shown = await display(got.sql).catch(() => got.result);
  const table = { columns: shown.columns.map((c) => c.name), rows: shown.rows.slice(0, CAPS.maxCustomers).map((r) => r.map(cell)) };
  let text = out.text ? redactor.restore(out.text) : "Here is the result of the query.";
  const invented = unsupportedNumbers(text, [question, got.sql, JSON.stringify(table), JSON.stringify(got.result.rows.map((r) => r.map(cell)))]);
  if (invented.length) {
    warnings.push(`The model's wording stated ${invented.map((x) => `"${x}"`).join(", ")}, which is not in the query result, so only the table is shown.`);
    text = "See the query result below.";
  }
  return { ...base, status: "answered", text, sql: got.sql, table, warnings };
}
