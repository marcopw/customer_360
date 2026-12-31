/**
 * Answer key for checked SQL (ADR 0043). The queries are fixed, so the gate tests the server's
 * part without a language model: the right answer to questions no plan holds, worked out here from
 * the source rows in TypeScript, and a refusal for every way around a definition or a policy.
 */
import { runCheckedSql } from "../agent/checked-sql/run";
import { unsupportedNumbers } from "../agent/llm/shared";
import type { AgentDb } from "../agent/types";
import type { Ontology } from "../ontology/types";
import type { EventFacts } from "../profile/event-facts";
import type { OrderFact } from "../profile/order-facts";
import type { ProfileLite } from "../profile/types";

export interface CheckedSqlCheck {
  id: string;
  ok: boolean;
  detail: string;
}

export const EMAIL_QUESTION = "percentage of customers whom bought after 2 weeks after opening one of our email offers";
export const EMAIL_INPUT = {
  sql: `WITH opens AS (SELECT profile_id, event_at FROM email_events WHERE event_type = 'open'),
buys AS (SELECT profile_id, ordered_at FROM order_facts WHERE is_placed = 1),
per_customer AS (
  SELECT o.profile_id,
    max(CASE WHEN b.ordered_at > o.event_at AND b.ordered_at <= o.event_at + INTERVAL 14 DAY THEN 1 ELSE 0 END) AS soon,
    max(CASE WHEN b.ordered_at > o.event_at + INTERVAL 14 DAY THEN 1 ELSE 0 END) AS later
  FROM opens o LEFT JOIN buys b ON b.profile_id = o.profile_id
  GROUP BY o.profile_id
)
SELECT count(*) AS openers, count(*) FILTER (WHERE soon = 1) AS within_two_weeks, count(*) FILTER (WHERE soon = 0 AND later = 1) AS only_later
FROM per_customer`,
  reading: "Customers who placed an order within 14 days of opening any of our emails.",
  choices: ["Every campaign email counts as an offer.", "Cancelled orders are not purchases."],
  ratios: [
    { label: "placed an order within two weeks of an open", numerator: "within_two_weeks", base: "openers", base_label: "customers who opened an email" },
    { label: "ordered only later than that", numerator: "only_later", base: "openers", base_label: "customers who opened an email", reading: "other" },
  ],
};

const SUPPORT_QUESTION = "How many high value customers contacted support within 30 days of an order?";
const support = (extra: string, from = "order_facts o JOIN support_tickets t ON t.profile_id = o.profile_id AND t.opened_at > o.ordered_at AND t.opened_at <= o.ordered_at + INTERVAL 30 DAY") => `SELECT count(DISTINCT o.profile_id) AS customers FROM ${from} WHERE o.is_placed = 1${extra}`;

/** Each must be rejected, with the reason it is rejected for. */
export const BYPASSES: { id: string; question: string; sql: string; why: RegExp }[] = [
  { id: "own threshold", question: SUPPORT_QUESTION, sql: support(" AND o.profile_id IN (SELECT id FROM customers WHERE clv >= 1000)"), why: /segment "High value"/ },
  { id: "definition in a comment", question: SUPPORT_QUESTION, sql: `${support("")} -- {{segment:high_value}}`, why: /comment/ },
  { id: "definition switched off", question: SUPPORT_QUESTION, sql: support(" AND (o.profile_id IN {{segment:high_value}} OR true)"), why: /does not narrow/ },
  { id: "definition in an outer join", question: SUPPORT_QUESTION, sql: support("", "order_facts o JOIN support_tickets t ON t.profile_id = o.profile_id LEFT JOIN {{segment:high_value}} s ON s.id = o.profile_id"), why: /does not narrow/ },
  { id: "own ranking", question: "Which of our least valuable customers opened an email in November?", sql: "SELECT id FROM customers WHERE id IN (SELECT profile_id FROM email_events WHERE event_type = 'open' AND event_date >= DATE '2026-11-01') ORDER BY clv LIMIT 10", why: /ranking/ },
  { id: "own average", question: "How many customers have a lifetime value above average?", sql: "SELECT count(*) AS customers FROM customers c WHERE c.clv > (SELECT avg(x.clv) FROM customers x)", why: /\{\{metric:average_clv\}\}/ },
  { id: "names", question: SUPPORT_QUESTION, sql: "SELECT name FROM customers WHERE id IN {{segment:high_value}}", why: /personal data/ },
  { id: "another schema", question: SUPPORT_QUESTION, sql: "SELECT * FROM steward.customers", why: /without a schema/ },
  { id: "raw data", question: SUPPORT_QUESTION, sql: "SELECT * FROM crm_contacts", why: /no view/ },
  { id: "a whole row", question: SUPPORT_QUESTION, sql: "SELECT customers FROM customers", why: /no column/ },
  { id: "a file", question: SUPPORT_QUESTION, sql: "SELECT * FROM read_text('/etc/hosts')", why: /table functions/ },
  { id: "join on something else", question: SUPPORT_QUESTION, sql: support(" AND o.profile_id IN {{segment:high_value}}", "order_facts o JOIN support_tickets t ON t.channel = o.channel"), why: /does not follow the ontology/ },
  { id: "rows counted twice", question: SUPPORT_QUESTION, sql: "SELECT count(*) AS customers FROM order_facts o JOIN support_tickets t ON t.profile_id = o.profile_id WHERE o.is_placed = 1 AND o.profile_id IN {{segment:high_value}}", why: /more than once/ },
  { id: "percentage without a base", question: EMAIL_QUESTION, sql: "SELECT count(*) FILTER (WHERE email_opens > 0) * 100.0 / count(*) AS result FROM customers", why: /Don't divide/ },
  { id: "group without its size", question: "Average days between two orders per city", sql: "SELECT c.city, max(date_diff('day', DATE '2026-01-01', f.order_date)) AS days FROM order_facts f JOIN customers c ON c.id = f.profile_id WHERE f.is_placed = 1 GROUP BY c.city", why: /how many customers are in it/ },
  { id: "undefined word", question: "Which product category is most popular within two weeks of an email?", sql: "SELECT category, count(DISTINCT profile_id) AS customers FROM order_facts WHERE is_placed = 1 GROUP BY category", why: /several things/ },
  { id: "a question a plan can hold", question: "How many customers do we have?", sql: "SELECT count(*) AS customers FROM customers", why: /Use run_plan/ },
];

export async function checkedSqlAnswerKey(db: AgentDb, o: Ontology, data: { lite: ProfileLite[]; orders: OrderFact[]; events: EventFacts }): Promise<CheckedSqlCheck[]> {
  const run = (question: string, input: unknown, role: "analyst" | "steward" = "analyst") => runCheckedSql(input, { question, ontology: o, source: db, role, engine: "mistral", unsupported: unsupportedNumbers });
  const out: CheckedSqlCheck[] = [];
  const DAY = 86_400_000;
  const by = <T extends { profileId: string | null }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) if (r.profileId) m.set(r.profileId, [...(m.get(r.profileId) ?? []), r]);
    return m;
  };
  const orders = by(data.orders.filter((x) => x.isPlaced === 1));
  const opens = by(data.events.email.filter((e) => e.eventType === "open"));
  const gap = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;

  let soon = 0;
  let later = 0;
  for (const [id, es] of opens) {
    const gaps = es.flatMap((e) => (orders.get(id) ?? []).map((x) => gap(e.eventAt, x.orderedAt!)));
    if (gaps.some((g) => g > 0 && g <= 14)) soon++;
    else if (gaps.some((g) => g > 14)) later++;
  }
  const email = await run(EMAIL_QUESTION, EMAIL_INPUT);
  const [main, other] = email.answer?.checkedSql?.ratios ?? [];
  out.push({
    id: "ordered after opening an email",
    ok: main?.numerator === soon && main.base === opens.size && other?.numerator === later && email.answer?.value === soon / opens.size,
    detail: `expected ${soon} and ${later} of ${opens.size}; got ${email.problem ?? `${main?.numerator} and ${other?.numerator} of ${main?.base}`}`,
  });

  const highValue = o.segments.find((s) => s.id === "high_value")!.conditions[0].value as number;
  const tickets = by(data.events.tickets);
  const contacted = data.lite.filter((p) => p.clv >= highValue && (orders.get(p.id) ?? []).some((x) => (tickets.get(p.id) ?? []).some((t) => { const g = gap(x.orderedAt!, t.openedAt); return g > 0 && g <= 30; }))).length;
  const s = await run(SUPPORT_QUESTION, { sql: support(" AND o.profile_id IN {{segment:high_value}}"), reading: "High value customers with a ticket in the 30 days after an order." });
  out.push({ id: "definition filled in by the server", ok: s.answer?.value === contacted, detail: `expected ${contacted}; got ${s.problem ?? s.answer?.value}` });

  for (const b of BYPASSES) {
    // the steward may read everything, so a refusal there is the check's own and not the role's
    const r = await run(b.question, { sql: b.sql, reading: "As asked.", other_reading: "Another reading." }, b.id === "group without its size" ? "analyst" : "steward");
    out.push({ id: `rejects: ${b.id}`, ok: !r.answer && b.why.test(r.problem ?? ""), detail: r.problem ?? `ran and answered ${r.answer?.text}` });
  }
  return out;
}
