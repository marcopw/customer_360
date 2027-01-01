/**
 * Checked SQL (ADR 0043): for questions no fixed plan can hold, a language model writes the SQL
 * and the server decides whether it may run. Five checks come first:
 *
 * 1. every defined term in the question is used through its placeholder (terms.ts);
 * 2. only the listed views and columns are read, so personal data does not exist here (analyze.ts, placeholders.ts);
 * 3. joins follow the ontology's relations and never count a row twice (analyze.ts);
 * 4. every percentage names its base group, and the server divides, not the model;
 * 5. groups below the policy's minimum size are hidden.
 */
import { z } from "zod";
import type { ElementRef, Ontology, Role } from "../../ontology/types";
import { eur, num, pct } from "../../money";
import { viewsOf } from "../../ontology/views";
import { AS_OF_DATE } from "../calendar";
import { dbFor } from "../executor";
import { dataWords, isDataWord } from "../data-words";
import { questionLinks } from "../llm/named-terms";
import { asksForAudience, buildLexicon, isStructural, linkTokens, planQuestion, tokenize } from "../planner";
import { type AgentAnswer, type AgentSource, type CheckedSql, type EngineId, sourceCtx, type TraceStep } from "../types";
import { rankingWords } from "../validate";
import { analyze, type Analysis, SqlRefused } from "./analyze";
import { expand, mark, type Placeholder } from "./placeholders";
import { termProblem, undefinedJudgement } from "./terms";

const MAX_SQL = 4000;
const SHOWN_ROWS = 25;
const MAX_ROWS = 2000;

const RatioSchema = z.object({
  label: z.string().min(1).max(160),
  numerator: z.string(),
  base: z.string(),
  base_label: z.string().min(1).max(160),
  as: z.enum(["percent", "per_one"]).default("percent"),
  reading: z.enum(["main", "other"]).default("main"),
});
export const CheckedSqlSchema = z.object({
  sql: z.string().min(1).max(MAX_SQL),
  reading: z.string().min(1).max(300),
  choices: z.array(z.string().min(1).max(200)).max(6).default([]),
  ratios: z.array(RatioSchema).max(4).default([]),
  other_reading: z.string().max(300).optional(),
});

export const RUN_CHECKED_SQL = {
  name: "run_sql",
  description:
    "Only for questions run_plan has no contract for (events in order, a number of days between two events, free date ranges, comparing each customer with an average). Runs one DuckDB SELECT over the dated views after checking it. Defined terms go in as placeholders. Returns the result, or the reason it was rejected.",
  parameters: {
    type: "object",
    properties: {
      sql: { type: "string", description: "One SELECT, no semicolon. {{segment:id}}, {{ranking:id}} and {{metric:id}} for defined terms." },
      reading: { type: "string", description: "How you read the question, in one sentence, with every number of days or date you used." },
      choices: { type: "array", items: { type: "string" }, description: "Each choice you made that the question leaves open, one short sentence each. Example: 'Counted any campaign, not only offers.'" },
      ratios: {
        type: "array",
        description: "Every percentage or average per one: the server divides two output columns of the SQL. Never divide in the SQL.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "What the percentage says, e.g. 'ordered within 14 days of opening an email'" },
            numerator: { type: "string", description: "Output column with the part" },
            base: { type: "string", description: "Output column with the whole" },
            base_label: { type: "string", description: "The group it is a percentage of, e.g. 'customers who opened an email'" },
            as: { type: "string", enum: ["percent", "per_one"] },
            reading: { type: "string", enum: ["main", "other"], description: "main = the likelier reading, shown as the answer. other = the second reading, shown beside it." },
          },
          required: ["label", "numerator", "base", "base_label"],
        },
      },
      other_reading: { type: "string", description: "When the question can be read in two ways: the other way, in one sentence." },
    },
    required: ["sql", "reading"],
  },
} as const;

/** How a model says it cannot answer. The server checks the claim, because models call "last 5 campaigns" undefined. */
export const REPORT_MISSING = {
  name: "report_missing",
  description:
    "Only when run_sql cannot answer: the question needs something that is in neither the catalogue nor the views, a word in it has several readings, or it asks for personal data. The claim is checked.",
  parameters: {
    type: "object",
    properties: {
      reason: { type: "string", enum: ["not_in_data", "several_readings", "personal_data"] },
      words: { type: "string", description: "The exact words of the question this is about, and only those" },
    },
    required: ["reason", "words"],
  },
} as const;

/** Why a claim that the question can't be answered does not hold, or null when it does. */
export function missingProblem(input: unknown, question: string, o: Ontology, campaigns: string[] = []): string | null {
  const parsed = z.object({ reason: z.enum(["not_in_data", "several_readings", "personal_data"]), words: z.string().min(1).max(200) }).safeParse(input);
  if (!parsed.success) return "Give reason and words.";
  const { reason, words: claimed } = parsed.data;
  const { links } = questionLinks(question, o);
  if (reason === "personal_data") return links.some((l) => l.ref.kind === "property" && o.properties.find((p) => p.id === (l.ref as { id: string }).id)?.pii !== "none") ? null : `The question asks for no personal data. Answer it with ${RUN_CHECKED_SQL.name}.`;
  if (reason === "several_readings") return undefinedJudgement(question, o) ? null : `Take the likelier reading, answer with ${RUN_CHECKED_SQL.name}, and give the other in other_reading or choices.`;
  const asked = new Set(tokenize(question));
  const tokens = tokenize(claimed);
  if (tokens.some((t) => !asked.has(t))) return "Quote only words of the question.";
  const named = linkTokens(tokens, buildLexicon(o)).links;
  const held = dataWords(o);
  const names = new Set(campaigns.flatMap(tokenize));
  const missing = tokens.filter((t, i) => !isStructural(t) && !names.has(t) && !isDataWord(t, held) && !named.some((l) => i >= l.start && i < l.end));
  return missing.length ? null : `"${claimed}" is not missing: the catalogue or the views have it, or it only says how to sort, limit or count. Answer with ${RUN_CHECKED_SQL.name}.`;
}

/** Every word of the question is known, so a refusal because something is "not defined" would be false. */
export const nothingMissing = (question: string, o: Ontology, campaigns: string[] = []): boolean =>
  missingProblem({ reason: "personal_data", words: question }, question, o) !== null && missingProblem({ reason: "not_in_data", words: question }, question, o, campaigns) !== null;

/** Whether this ontology has dated views to query at all. */
export const hasViews = (o: Ontology) => viewsOf(o).length > 1;

/** The part of the system prompt about checked SQL: when to use it, the rules and the views. */
export function sqlGuide(o: Ontology, campaigns: string[] = []): string {
  const lines: string[] = [
    "CHECKED SQL",
    "When no plan contract fits the question, do not stop: call run_sql. It exists for events in order, days between events, free date ranges, the last or latest of something, figures per campaign, device or ticket type, comparing customers with an average, and combinations of these. Use run_plan whenever a contract fits.",
    "- Whatever the views below hold is known, even when the catalogue has no entry for it: a campaign, a click, a device, a ticket's status, the number of items. Sorting, limits, dates, 'last 5', 'latest', 'both' and 'not' are SQL, never missing definitions.",
    "- A broad request ('engagement metrics', 'performance', 'how did it do') is a request for the usual figures: return them all as columns and name them in choices.",
    "- A term the ontology defines goes in as a placeholder, never as your own condition:",
    "  - x.profile_id IN {{segment:id}} (a set of customer ids; NOT IN works too)",
    "  - JOIN {{ranking:id}} r ON r.profile_id = c.id (columns profile_id and position; add r.position <= 10 for the top 10)",
    "  - {{metric:id}} as a column, in a SELECT that reads customers, order_facts or the metric's dated view directly. It is the whole aggregate.",
    "- Read only the views below, by bare name. Personal data is not in them.",
    "- Join on the customer key only: customers.id = <view>.profile_id, or profile_id = profile_id. When both sides have several rows per customer, count(DISTINCT profile_id), or use IN / EXISTS (matched on the customer key).",
    "- To put events in order, compare moments, not dates: within 14 days of an open is ordered_at > event_at AND ordered_at <= event_at + INTERVAL 14 DAY. Use dates for calendar periods.",
    "- On order_facts, say which orders count: is_placed = 1 for purchases.",
    "- Never divide, and never average a 1/0 value. Return the part and the whole as columns and name them in ratios with base_label.",
    "- The whole must hold everyone in base_label, also those without a match: LEFT JOIN the other view, with its conditions in ON.",
    "- A breakdown returns count(DISTINCT <customer key>) as a column too, because small groups are hidden. A list returns the customer id.",
    `- The data ends on ${AS_OF_DATE}. Write dates as DATE '2026-11-01'; there is no today().`,
    "- When the question can be read in two ways, answer the likelier one, and return the other in the same query as a ratio with reading \"other\" or in other_reading. 'Bought after 2 weeks' can mean within two weeks or only later than that: return both.",
    "- Write choices for everything the question leaves open. If a check rejects the SQL, fix that point and call run_sql again.",
    'Example. "What percentage of high value customers contacted support within 30 days of an order?": sql = SELECT count(DISTINCT o.profile_id) AS buyers, count(DISTINCT t.profile_id) AS contacted FROM order_facts o LEFT JOIN support_tickets t ON t.profile_id = o.profile_id AND t.opened_at > o.ordered_at AND t.opened_at <= o.ordered_at + INTERVAL 30 DAY WHERE o.is_placed = 1 AND o.profile_id IN {{segment:high_value}}; ratios = [{"label": "contacted support within 30 days of an order", "numerator": "contacted", "base": "buyers", "base_label": "high value customers who ordered"}].',
    `Example. "Email engagement of the last 5 campaigns": sql = WITH latest AS (SELECT campaign_id, min(event_date) AS sent_on FROM email_events WHERE event_type = 'sent' GROUP BY campaign_id ORDER BY sent_on DESC LIMIT 5) SELECT e.campaign_name, l.sent_on, count(*) FILTER (WHERE e.event_type = 'sent') AS sent, count(*) FILTER (WHERE e.event_type = 'open') AS opens, count(*) FILTER (WHERE e.event_type = 'click') AS clicks, count(DISTINCT e.profile_id) AS customers FROM email_events e JOIN latest l ON l.campaign_id = e.campaign_id GROUP BY e.campaign_name, l.sent_on ORDER BY l.sent_on DESC; ratios = [{"label": "opened", "numerator": "opens", "base": "sent", "base_label": "emails sent"}, {"label": "clicked", "numerator": "clicks", "base": "sent", "base_label": "emails sent"}].`,
    "\nVIEWS",
  ];
  for (const v of viewsOf(o)) {
    lines.push(`- ${v.id}: ${v.description} Customer key: ${v.key}.${v.date ? ` Date: ${v.date}.` : ""}`);
    for (const c of v.columns) lines.push(`  - ${c.id}: ${c.description}${c.values ? ` Values: ${c.values.join(", ")}.` : ""}`);
  }
  if (campaigns.length) lines.push(`Values of email_events.campaign_name: ${campaigns.join(", ")}. "Our emails" or "offers" without a name means all of them.`);
  return lines.join("\n");
}

/** Names of the emails that were sent, so the model does not guess one. */
export async function campaignNames(source: AgentSource, role: Role): Promise<string[]> {
  try {
    const db = await dbFor(sourceCtx(source));
    const rows = await db.query(`SELECT DISTINCT campaign_name AS name FROM ${role}.email_events WHERE campaign_name IS NOT NULL ORDER BY 1`, {}, role);
    return rows.map((r) => String(r.name));
  } catch {
    return []; // a database without the dated views: the guide then names none
  }
}

export interface CheckedRun {
  sql: string;
  /** Set when the query ran and passed every check. */
  answer?: AgentAnswer;
  /** Why it was rejected, written so the model can fix it. */
  problem?: string;
}

type Cell = string | number | boolean | null;
const ISO = /\b\d{4}-\d{2}-\d{2}\b/g;
const PERCENT_WORDS = /\bpercent(?:age)?\b|%|\bproportion\b|\bshare of\b/i;
const RATIO_NAME = /(?:^|_)(?:pct|percent|percentage|share|ratio|rate|proportion)(?:_|$)/i;
/** "after 2 weeks" says two things: within them, or only once they have passed. */
const AFTER_WINDOW = /\bafter\s+(?:\d+|an?|one|two|three|four|five|six|seven|ten|thirty)\s+(?:days?|weeks?|months?)\b/i;

const cell = (v: unknown): Cell => {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return Math.round(v * 10000) / 10000;
  if (typeof v === "boolean") return v;
  const s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /^\d{4}-\d{2}-\d{2}T00:00:00/.test(s) ? s.slice(0, 10) : s;
};
const words = (name: string) => {
  const s = name.replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Runs one tool call. Never throws for a bad query: the problem goes back to the model. */
export async function runCheckedSql(input: unknown, ctx: { question: string; ontology: Ontology; source: AgentSource; role: Role; engine: EngineId; followUp?: boolean; unsupported: (text: string, sources: string[]) => string[] }): Promise<CheckedRun> {
  const { ontology: o, question, role } = ctx;
  const parsed = CheckedSqlSchema.safeParse(input);
  if (!parsed.success) return { sql: "", problem: `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
  const { reading, choices, ratios, other_reading } = parsed.data;
  const sql = parsed.data.sql.trim().replace(/;\s*$/, "");
  const reject = (problem: string): CheckedRun => ({ sql, problem });

  if (!ctx.followUp && planQuestion(question, o).plan) return reject("A fixed plan can answer this question. Use run_plan.");
  const vague = undefinedJudgement(question, o);
  if (vague) return reject(`"${vague}" is not defined in the ontology and can mean several things. Do not pick one: reply with two or three precise questions the user can ask instead, each with the measure it uses.`);

  // ---- parse, with markers where the definitions go ----
  const marked = mark(sql, o);
  if ("problem" in marked) return reject(marked.problem);
  const db = await dbFor(sourceCtx(ctx.source));
  let a: Analysis;
  try {
    const [row] = await db.query("SELECT json_serialize_sql($sql, skip_null := true, skip_empty := true, skip_default := true) AS ast", { sql: marked.sql }, role);
    const ast = JSON.parse(String(row.ast)) as { error?: boolean; error_message?: string; statements?: unknown[] };
    if (ast.error) return reject(`The SQL does not parse: ${String(ast.error_message ?? "only one SELECT is allowed").split("\n")[0]}`);
    // a placeholder inside a comment or a string would be counted as used without being so
    const text = JSON.stringify(ast);
    const lost = marked.placeholders.find((p, i) => !new RegExp(`"(?:table_name|function_name)":"__def_${p.kind}_${i}"`).test(text));
    if (lost) return reject(`{{${lost.kind}:${lost.id}}} is inside a comment or a text value. Use it in the query itself.`);
    a = analyze(ast, o, marked.placeholders);
  } catch (e) {
    if (e instanceof SqlRefused) return reject(e.message);
    return reject(`The SQL could not be checked: ${firstLine(e)}`);
  }

  // ---- check 1: defined terms ----
  const term = termProblem(question, a, marked.placeholders, o);
  if (term) return reject(term);

  // ---- check 4: percentages name their base ----
  const column = (name: string) => a.columns.find((c) => c.name.toLowerCase() === name.toLowerCase());
  const names = a.columns.map((c) => c.name.toLowerCase());
  if (new Set(names).size !== names.length) return reject("Two output columns have the same name. Give each its own.");
  for (const r of ratios) {
    const [n, b] = [column(r.numerator), column(r.base)];
    if (!n || !b) return reject(`The ratio "${r.label}" names a column the SQL does not return: ${!n ? r.numerator : r.base}.`);
    const counts = ["customers", "count"];
    if (r.as === "percent") {
      const same = (counts.includes(n.origin.kind) && n.origin.kind === b.origin.kind) || (n.origin.kind === "measure" && b.origin.kind === "measure" && n.origin.unit === b.origin.unit);
      if (!same) return reject(`"${r.label}" divides two different things. A percentage needs the same count or sum above and below: ${r.numerator} and ${r.base} must both count customers, both count rows, or both add up the same measure.`);
      const shrunk = a.shrunkBase(n.origin, b.origin);
      if (shrunk) return reject(`"${r.label}" has the wrong base. ${shrunk}`);
    } else if (![...counts, "measure"].includes(b.origin.kind) || ![...counts, "measure"].includes(n.origin.kind)) return reject(`"${r.label}" needs a count or a sum above and below.`);
  }
  if (ratios.length && !ratios.some((r) => r.reading === "main")) return reject('One ratio must have reading "main": the likelier reading.');
  const unnamed = a.columns.find((c) => RATIO_NAME.test(c.name) && c.origin.kind !== "rate" && c.origin.unit !== "pct");
  if (unnamed) return reject(`The column ${unnamed.name} looks like a percentage without its base group. Return both counts and name the percentage in ratios.`);
  if (PERCENT_WORDS.test(question) && !ratios.some((r) => r.as === "percent") && !a.columns.some((c) => c.origin.kind === "rate")) return reject("The question asks for a percentage. Return the part and the whole as columns and name them in ratios, with the group it is a percentage of.");
  const window = AFTER_WINDOW.exec(question);
  if (window && !other_reading && !ratios.some((r) => r.reading === "other")) return reject(`"${window[0]}" can mean within that time or only later than that. Answer the likelier reading and return the other as well: a ratio with reading "other", or other_reading.`);

  // ---- check 5: groups carry their size ----
  const policy = o.policies.find((p) => p.kind === "min_group_size" && p.roles.includes(role));
  const min = Number(policy?.params?.k ?? 5);
  const size = a.columns.find((c) => c.origin.kind === "customers" && !c.origin.partial);
  if (a.grain === "groups" && !size && policy) return reject("Each row is a group, so return how many customers are in it: add count(DISTINCT <customer key>) AS customers. Groups that are too small are hidden. For a list of customers, return the customer id.");

  // ---- activation needs consent ----
  const audience = asksForAudience(tokenize(question));
  const consent = audience ? o.policies.find((p) => p.kind === "consent_for_activation" && p.roles.includes(role)) : undefined;
  const key = a.columns.find((c) => c.origin.kind === "key");
  if (consent && !key) return reject("This builds an audience, so return one row per customer with the customer id.");

  // the model's own words may not carry figures that are nowhere in the question or the SQL
  for (const t of [reading, other_reading ?? "", ...choices, ...ratios.flatMap((r) => [r.label, r.base_label])]) {
    const extra = ctx.unsupported(t, [question, sql.replace(/,/g, ", "), AS_OF_DATE, ...weeks(sql), ...definitionsOf(marked.placeholders, o).map((d) => d.meaning)]);
    if (extra.length) return reject(`"${t}" states ${extra.join(", ")}, which is not in the question or the SQL. Leave results out of these texts.`);
  }

  // ---- run ----
  let rows: Record<string, unknown>[];
  try {
    const q = expand(sql, marked.placeholders, a.metrics, o, role, MAX_ROWS);
    const allowed = consent ? `SELECT * FROM (${q.sql}) AS audience WHERE audience."${key!.name.replace(/"/g, '""')}" IN (SELECT id FROM ${role}.customers WHERE email_consent)` : q.sql;
    rows = await db.query(allowed, q.params, role);
  } catch (e) {
    return reject(`The query failed: ${firstLine(e)}`);
  }
  // DuckDB names "count(*)" without AS its own way. Without this, such a column reads as empty.
  const nameless = rows.length ? a.columns.filter((c) => !(c.name in rows[0])) : [];
  if (nameless.length) {
    const known = new Set(a.columns.map((c) => c.name));
    const keys = Object.keys(rows[0]).filter((k) => !known.has(k));
    if (nameless.length > 1 || keys.length !== 1) return reject("Give every output column a name of its own with AS.");
    rows = rows.map(({ [keys[0]]: v, ...rest }) => ({ ...rest, [nameless[0].name]: v }));
  }
  let hidden = 0;
  if (policy && a.grain === "groups" && size) {
    const before = rows.length;
    rows = rows.filter((r) => Number(r[size.name]) >= min);
    hidden = before - rows.length;
  }
  const value = (r: Record<string, unknown>, c: string) => Number(r[column(c)!.name] ?? 0);
  for (const r of ratios) if (r.as === "percent" && rows.some((x) => value(x, r.numerator) > value(x, r.base))) return reject(`"${r.label}" comes out above 100%, so ${r.numerator} is not a part of ${r.base}. Check which customers each column counts.`);

  // ---- the answer, in the server's words ----
  const trace: TraceStep[] = [
    { step: "Check definitions", detail: marked.placeholders.length ? `Filled in from the ontology: ${[...new Set(marked.placeholders.map((p) => `${p.kind} ${p.id}`))].join(", ")}` : "The question names no segment, ranking or measure that needs its definition filled in" },
    { step: "Check views and joins", detail: `Reads ${[...a.views].join(", ") || "only defined groups"}; every join is on the customer key and counts no row twice` },
    { step: "Check percentages and group size", detail: `${ratios.length ? ratios.map((r) => `${r.label}: of ${r.base_label}`).join("; ") : "No percentages of its own"}${a.grain === "groups" && policy ? `; ${hidden} group(s) under ${min} customers hidden` : ""}` },
  ];
  const total = a.grain === "one" && rows.length === 1;
  const computed = total
    ? ratios.filter((r) => value(rows[0], r.base) > 0).map((r) => {
        const [numerator, base] = [value(rows[0], r.numerator), value(rows[0], r.base)];
        return { label: r.label, numerator, base, baseLabel: r.base_label, value: numerator / base, as: r.as, reading: r.reading };
      })
    : [];
  const show = (v: unknown, c: Analysis["columns"][number]): string | number | null => {
    const x = cell(v);
    if (typeof x === "boolean") return x ? "Yes" : "No";
    if (typeof x !== "number") return x;
    return c.origin.unit === "eur" ? eur(x, 2) : c.origin.unit === "pct" ? pct(x) : Number.isInteger(x) ? x : Math.round(x * 100) / 100;
  };
  const table =
    total && a.columns.length === 1
      ? undefined
      : {
          columns: [...a.columns.map((c) => words(c.name)), ...(total ? [] : ratios.map((r) => `${words(r.label)} (${r.as === "percent" ? "% of" : "per"} ${r.base_label})`))],
          rows: rows.slice(0, SHOWN_ROWS).map((r) => [...a.columns.map((c) => show(r[c.name], c)), ...(total ? [] : ratios.map((x) => (value(r, x.base) ? (x.as === "percent" ? pct(value(r, x.numerator) / value(r, x.base)) : Math.round((value(r, x.numerator) / value(r, x.base)) * 100) / 100) : null)))]),
        };

  const main = computed.find((r) => r.reading === "main");
  const single = !main && total && a.columns.length === 1 ? a.columns[0] : undefined;
  const singleValue = single ? cell(rows[0][single.name]) : undefined;
  const ratioText = (r: (typeof computed)[number]) => (r.as === "percent" ? `${pct(r.value)} of ${r.baseLabel} ${r.label} (${num(r.numerator)} of ${num(r.base)})` : `${r.label}: ${(Math.round(r.value * 100) / 100).toString()} per one of ${r.baseLabel}`);
  const parts: string[] = [];
  if (!rows.length) parts.push(hidden ? "Every group is smaller than the minimum group size, so none is shown." : "No customer or group matches.");
  else if (main) {
    parts.push(`${ratioText(main)}.`);
    for (const r of computed.filter((x) => x !== main)) parts.push(`${r.reading === "other" ? "Read the other way: " : ""}${ratioText(r)}.`);
  } else if (total && ratios.length) parts.push(`There are no ${ratios[0].base_label}, so there is no percentage.`);
  else if (single) parts.push(`${words(single.name)}: ${show(rows[0][single.name], single) ?? "no value"}.`);
  else if (total) parts.push(`${a.columns.map((c) => `${words(c.name)}: ${show(rows[0][c.name], c) ?? "no value"}`).join("; ")}.`);
  else if (key && !a.perCustomer) parts.push(`${rows.length === MAX_ROWS ? `At least ${num(MAX_ROWS)}` : num(rows.length)} ${rows.length === 1 ? "row" : "rows"}.${rows.length > SHOWN_ROWS ? ` Showing the first ${SHOWN_ROWS}.` : ""}`);
  else if (key) parts.push(`${rows.length === MAX_ROWS ? `At least ${num(MAX_ROWS)}` : num(rows.length)} ${rows.length === 1 ? "customer matches" : "customers match"}.${rows.length > SHOWN_ROWS ? ` Showing the first ${SHOWN_ROWS}.` : ""}`);
  else if (rows.length <= 3 && table) parts.push(`${table.rows.map((r) => `${r[0] ?? "Unknown"}: ${r.slice(1).map((v, i) => `${table.columns[i + 1].toLowerCase()} ${v ?? "none"}`).join(", ")}`).join("; ")}.`);
  else parts.push(`${num(rows.length)} ${rows.length === 1 ? "group" : "groups"}.${rows.length > SHOWN_ROWS ? ` Showing the first ${SHOWN_ROWS}.` : ""}`);
  if (hidden && rows.length) parts.push(`${hidden} small ${hidden === 1 ? "group is" : "groups are"} hidden.`);

  const definitions = definitionsOf(marked.placeholders, o);
  const checkedSql: CheckedSql = { sql, reading, definitions, choices, ratios: computed, dates: [...new Set(a.literals.flatMap((x) => x.match(ISO) ?? []))].sort(), ...(other_reading ? { otherReading: other_reading } : {}), hiddenRows: hidden };
  const citations: ElementRef[] = [
    ...definitionRefs(marked.placeholders, o),
    ...viewsOf(o).filter((v) => a.views.has(v.id)).map((v) => ({ kind: "class" as const, id: v.classId, label: o.classes.find((c) => c.id === v.classId)?.label ?? v.label })),
  ];
  const policies = [...(hidden && policy ? [policy.id] : []), ...(consent ? [consent.id] : [])];
  return {
    sql,
    answer: {
      status: "answered",
      text: parts.join(" "),
      ...(main ? { value: main.value, unit: main.as === "percent" ? "pct" : "number", label: `${main.label}, of ${main.baseLabel}` } : typeof singleValue === "number" ? { value: singleValue, unit: single!.origin.unit ?? (["customers", "count"].includes(single!.origin.kind) ? "count" : "number"), label: words(single!.name) } : {}),
      ...(key ? { ids: rows.slice(0, SHOWN_ROWS).map((r) => String(r[key.name])) } : {}),
      ...(table && rows.length ? { table } : {}),
      ...(hidden ? { hiddenGroups: hidden } : {}),
      policies,
      citations,
      trace,
      confidence: 0.75,
      engine: ctx.engine,
      role,
      checkedSql,
    },
  };
}

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].replace(/__def_\w+/g, "the placeholder").slice(0, 300);
/** 14 days may be called 2 weeks. */
const weeks = (sql: string) => [...sql.matchAll(/\b(\d{1,3})\b/g)].map((m) => Number(m[1])).filter((n) => n && n % 7 === 0).map((n) => String(n / 7));

const labelOf = (p: Placeholder, o: Ontology) => (p.kind === "segment" ? o.segments : p.kind === "ranking" ? o.rankings : o.metrics).find((x) => x.id === p.id)!.label;
const unique = (ps: Placeholder[]) => ps.filter((p, i) => ps.findIndex((x) => x.kind === p.kind && x.id === p.id) === i);

function definitionsOf(ps: Placeholder[], o: Ontology): CheckedSql["definitions"] {
  return unique(ps).map((p) => ({
    term: `{{${p.kind}:${p.id}}}`,
    label: labelOf(p, o),
    meaning: p.kind === "segment" ? o.segments.find((s) => s.id === p.id)!.definition : p.kind === "ranking" ? `${rankingWords(o.rankings.find((r) => r.id === p.id)!, o)}.` : o.metrics.find((m) => m.id === p.id)!.description,
  }));
}
const definitionRefs = (ps: Placeholder[], o: Ontology): ElementRef[] => unique(ps).map((p) => ({ kind: p.kind, id: p.id, label: labelOf(p, o) }));
