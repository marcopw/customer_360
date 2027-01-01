/**
 * Provider-neutral part of the language-model engine. A model never sees raw tables: it
 * receives the ontology catalogue as its grounding and can only act through one tool,
 * run_plan, which runs the same validated executor and the same governance policies as
 * the deterministic engine. Each provider adapter only has to run the tool-calling loop.
 */
import { z } from "zod";
import type { ElementRef, Ontology, Role } from "../../ontology/types";
import { PLANNED } from "../../ontology/types";
import { execute } from "../executor";
import { explainPlan, PLAN_CONTRACT, rankingWords } from "../validate";
import { disjoint } from "../../ontology/utils";
import { offersInsteadOfRunning } from "../follow-up";
import { buildLexicon, linkTokens, planQuestion, tokenize } from "../planner";
import { AS_OF_DATE, periodGuide } from "../calendar";
import { campaignNames, type CheckedRun, hasViews, missingProblem, nothingMissing, REPORT_MISSING, RUN_CHECKED_SQL, runCheckedSql, sqlGuide } from "../checked-sql/run";
import { adoptRanking, completePlan, namedTermMismatch } from "./named-terms";
import { undefinedJudgement } from "../checked-sql/terms";
import { ABOUT_EARLIER, RECALL_KINDS, type RecallKind } from "../recall";
import { Redactor } from "./redact";
import { loosenedAfterRejection, pickHeadline, type PlanRun } from "./retries";
import { type AgentAnswer, type AgentSource, type EngineId, type Plan, sourceCtx, type TraceStep } from "../types";

/** Per-request caps. They bound the cost of one question, whoever asks it. */
export const CAPS = {
  questionChars: 300,
  /** Room for two fixes, one supporting plan or query and the written answer. */
  maxTurns: 5,
  maxOutputTokens: 2000,
  /** AI analysis looks at no more than 25 customers at a time. */
  maxCustomers: 25,
} as const;

const FilterSchema = z.object({ property: z.string(), op: z.enum(["=", "!=", ">", ">=", "<", "<=", "contains"]), value: z.union([z.string(), z.number(), z.boolean()]) });

export const PlanSchema = z.object({
  intent: z.enum(["aggregate", "group", "top_group", "rank", "top_per_group", "pareto", "list", "lookup"]),
  metric: z.string().optional(),
  segments: z.array(z.string()).default([]),
  filters: z.array(FilterSchema).default([]),
  groupBy: z.union([z.string(), z.array(z.string()).min(1).max(2)]).optional(),
  only: z.array(z.string()).min(2).max(10).optional(),
  rank: z
    .object({ ranking: z.string().optional(), property: z.string().optional(), order: z.enum(["asc", "desc"]).optional(), limit: z.number().int().min(1).max(CAPS.maxCustomers).optional() })
    .refine((r) => r.ranking || (r.property && r.order && r.limit), { message: "name a ranking, or give property, order and limit" })
    .optional(),
  entity: z.string().optional(),
  fields: z.array(z.string()).default([]),
  purpose: z.enum(["analysis", "activation"]).default("analysis"),
  share: z.object({ property: z.string(), order: z.enum(["asc", "desc"]), percent: z.number().optional(), count: z.number().int().optional(), perGroup: z.boolean().default(false), ranking: z.string().optional() }).optional(),
  compare: z.enum(["spread", "share_of_total", "period_change"]).optional(),
  base: z.object({ segments: z.array(z.string()).default([]), filters: z.array(FilterSchema).default([]) }).optional(),
  pareto: z.object({ property: z.string(), percent: z.number() }).optional(),
  /** A model names the period; the server fills in its dates (ADR 0046). */
  period: z.object({ from: z.string().optional(), to: z.string().optional(), label: z.string() }).optional(),
  lowest: z.boolean().optional(),
});

/** JSON Schema of the single tool, shared by every provider. */
export const RUN_PLAN = {
  name: "run_plan",
  description:
    "Validate a query plan against the ontology, apply governance policies for the user's role, and execute it over the golden customer profiles. Returns the result, the policies applied, or the reason it was rejected.",
  parameters: {
    type: "object",
    properties: {
      intent: { type: "string", enum: ["aggregate", "group", "top_group", "rank", "top_per_group", "pareto", "list", "lookup"] },
      metric: { type: "string", description: "Metric id. Required for aggregate, group and top_group (use the count metric to count customers); not allowed for other intents." },
      segments: { type: "array", items: { type: "string" }, description: "Segment ids, combined with AND" },
      filters: {
        type: "array",
        items: {
          type: "object",
          properties: { property: { type: "string" }, op: { type: "string", enum: ["=", "!=", ">", ">=", "<", "<=", "contains"] }, value: { type: ["string", "number", "boolean"] } },
          required: ["property", "op", "value"],
        },
      },
      groupBy: {
        type: ["string", "array"],
        items: { type: "string" },
        maxItems: 2,
        description: "Groupable single-valued property id (group, top_group, top_per_group), or an ordered pair of two ids for a two-way breakdown (group only, e.g. [\"region\", \"country\"]). No third grouping. order_month gives a monthly series (months without orders show 0).",
      },
      only: {
        type: "array",
        items: { type: "string" },
        description: "Group plans with one grouping: keep only these values of groupBy, in this order, to compare named groups side by side with the difference. 'Compare champions and lapsed customers on average lifetime value' = intent group, metric average_clv, groupBy lifecycle_segment, only [\"Champion\", \"Lapsed\"].",
      },
      rank: {
        type: "object",
        description: "Either ranking, the id of a ranking in the catalogue (its property, order and group come from the ontology; limit is optional), or property, order and limit when no ranking is named. A question that uses a ranking's words must use the ranking.",
        properties: { ranking: { type: "string", description: "Ranking id from RANKINGS" }, property: { type: "string" }, order: { type: "string", enum: ["asc", "desc"] }, limit: { type: "integer", maximum: CAPS.maxCustomers } },
      },
      entity: { type: "string", description: "Customer id for lookup, e.g. K-00042" },
      fields: { type: "array", items: { type: "string" }, description: "Property ids to return for lookup or list" },
      purpose: { type: "string", enum: ["analysis", "activation"] },
      share: {
        type: "object",
        description:
          "Operator: before computing, keep only the top (desc) or bottom (asc) customers by a numeric property, either a percent or a count (give exactly one). perGroup applies it within each group of groupBy. Example: average lifetime value of the top 10 customers in each region = intent group, metric average_clv, groupBy region, share {property lifetime_value, order desc, count 10, perGroup true}.",
        properties: { property: { type: "string" }, order: { type: "string", enum: ["asc", "desc"] }, percent: { type: "number" }, count: { type: "integer" }, perGroup: { type: "boolean" }, ranking: { type: "string", description: "Ranking id, when the question names one: only the customers it ranks are considered" } },
        required: ["property", "order"],
      },
      compare: {
        type: "string",
        enum: ["spread", "share_of_total", "period_change"],
        description: "spread (group plans): each group's difference from the overall value and the gap between highest and lowest. share_of_total (aggregate plans with a sum or count metric): the value as a share of the same metric for all customers, or for the group in base. period_change (aggregate plans with an order-grain metric and a period): the value in the period and in the period before it (the previous calendar month for a whole month, else the same number of days), with the absolute and percent change.",
      },
      base: {
        type: "object",
        description:
          "With compare share_of_total: the group the percentage is of. 'What percentage of champions contacted support' = metric customer_count, segments [\"contacted_support\"], compare share_of_total, base {segments: [\"champions\"]}. Leave it out only for a percentage of all customers.",
        properties: {
          segments: { type: "array", items: { type: "string" } },
          filters: { type: "array", items: { type: "object", properties: { property: { type: "string" }, op: { type: "string", enum: ["=", "!=", ">", ">=", "<", "<=", "contains"] }, value: { type: ["string", "number", "boolean"] } }, required: ["property", "op", "value"] } },
        },
      },
      pareto: {
        type: "object",
        description: "For intent pareto: the fewest customers whose numeric property adds up to percent of its total. 'How many customers make up 80% of revenue' = {property customer_revenue, percent 80}.",
        properties: { property: { type: "string" }, percent: { type: "number" } },
        required: ["property", "percent"],
      },
      period: {
        type: "object",
        description: "Order date window for an order-grain metric (order_revenue, orders, order_average_value, order_return_rate). Give the label as PERIODS in the catalogue describes it; the server fills in the dates. Any other window is rejected.",
        properties: { label: { type: "string" } },
        required: ["label"],
      },
      lowest: { type: "boolean", description: "For top_group only: true for the group with the lowest value instead of the highest ('which country has the lowest return rate')." },
    },
    required: ["intent"],
  },
} as const;

export function catalogue(o: Ontology): string {
  const lines: string[] = [`Ontology ${o.label} (${o.id})`];
  lines.push("\nCLASSES");
  for (const c of o.classes) lines.push(`- ${c.id}: ${c.label}. ${c.description} Synonyms: ${c.synonyms.join(", ") || "none"}`);
  lines.push("\nRELATIONS (a property on another class is only reachable if a relation path from customer exists)");
  for (const r of o.relations) lines.push(`- ${r.id}: ${r.from} ${r.label} ${r.to}`);
  lines.push("\nPROPERTIES (id, class, type, pii, filterable/groupable, allowed values). PLANNED means defined but not delivered by any data source yet.");
  for (const p of o.properties)
    lines.push(
      `- ${p.id} [${p.classId}, ${p.datatype}${p.pii !== "none" ? `, ${p.pii.toUpperCase()}` : ""}${p.filterable ? ", filterable" : ""}${p.groupable ? ", groupable" : ""}${p.binding === PLANNED ? ", PLANNED" : ""}]: ${p.label}. ${p.description} Synonyms: ${p.synonyms.join(", ") || "none"}${p.values ? `. Values: ${p.values.join(", ")}` : ""}`,
    );
  lines.push("\nMETRICS");
  for (const m of o.metrics) lines.push(`- ${m.id}: ${m.label} (${m.unit}). ${m.description} Synonyms: ${m.synonyms.join(", ") || "none"}`);
  lines.push("\nSEGMENTS");
  const segmentLine = (s: Ontology["segments"][number]) => `- ${s.id}: ${s.label}. ${s.definition} Synonyms: ${s.synonyms.join(", ") || "none"}`;
  for (const s of o.segments.filter((x) => !x.campaign)) lines.push(segmentLine(s));
  const campaigns = o.segments.filter((x) => x.campaign);
  if (campaigns.length) {
    lines.push("\nCAMPAIGN AUDIENCES (segment ids: who each campaign is for. A question about a campaign uses its id in segments)");
    for (const s of campaigns) lines.push(segmentLine(s));
  }
  lines.push("\nRANKINGS");
  for (const r of o.rankings) lines.push(`- ${r.id}: ${r.label}. ${rankingWords(r, o)}. Synonyms: ${r.synonyms.join(", ")}`);
  lines.push("\nGRAIN. Properties bound to order.* are on the order grain (one row per order): only order-grain metrics can filter or group by them. Questions with a period, channel, store, order category or order status use the order-grain metric (each customer metric names its order-grain equivalent below). Customer attributes (segment, country, region, city, tier, consent) can still filter or group order metrics.");
  for (const m of o.metrics.filter((x) => x.orderGrain)) lines.push(`- ${m.id} on orders = ${m.orderGrain!.metric}${m.orderGrain!.status ? ` with order_status = ${m.orderGrain!.status}` : ""}`);
  lines.push(`\nPERIODS (the only windows a plan may use; the data runs to ${AS_OF_DATE})`);
  lines.push(...periodGuide());
  lines.push("\nPOLICIES (enforced by the tools, not by you)");
  for (const p of o.policies) lines.push(`- ${p.id}: ${p.label}. ${p.description}`);
  if (!o.policies.length) lines.push("- none");
  return lines.join("\n");
}

export const SYSTEM = `You are the analytics agent of Kestrel Outdoor B.V.'s customer 360 platform.

You answer questions about customers only through your tools, run_plan and (where it is offered) run_sql, which must use ids from the ontology catalogue below. The catalogue is the complete list of concepts you know. When the question does not fit a plan (the last 5 of something, events in order, a window of days, figures per campaign or device), use run_sql if you have it; without it, say that the plan cannot express it and name the part. Words that sort, limit, count or date things (last, latest, top, both, not, since) are never missing definitions, and neither is anything the views hold. Only when a question needs a business concept that neither the catalogue nor the views have (shoe size, profit margin) do you stop: do not approximate it with a different concept, say which term is not defined and suggest adding it in the Ontology Studio. Never invent numbers; every figure in your answer must come from a tool result.

How to work:
- Map the user's words to catalogue ids (labels and synonyms). Prefer segments and metrics over raw property filters when they match.
- A segment, metric or ranking the question names must be used by its id, with its own definition. Never rebuild it with filters or a sort of your own, and never change its threshold: such a plan is rejected.
- A judgement word that the catalogue does not define (popular, good) has several readings. "Engaged" with emails or campaigns is not one: that is sends, opens and clicks. Do not pick one: reply with two or three precise questions the user can ask instead, each with the measure it uses.
- Who a campaign or offer is for is defined in the catalogue, under CAMPAIGN AUDIENCES. Use that id in segments; never work out the audience from the campaign's name. If the campaign is not listed, say it is not defined.
- Each intent has a fixed contract. Fill only the slots it lists: the tool rejects a plan with a slot its intent does not use, and never ignores part of a plan.
${Object.entries(PLAN_CONTRACT).map(([k, c]) => `  - ${k}: ${c.meaning}. Required: ${c.required.join(", ") || "nothing"}. Optional: ${c.optional.join(", ")}.`).join("\n")}
- Rank limits are at most ${CAPS.maxCustomers}. For top_per_group the limit applies within each group.
- To compute a metric over the top or bottom customers ("average lifetime value of the top 10 customers in each region", "revenue of the top 5%"), use the share operator.
- "X% of customers" is the share operator (a percent of customers). "Customers that make up X% of revenue or value" is the pareto intent (a percent of a measure). Do not swap them.
- "Compared with the total" or "share of the total" for one number is compare share_of_total. "What percentage of [group] are or did X" also has the group in base.
- "Compare A and B on a metric" names the groups: intent group with only [A, B]. "How did revenue change last month" is compare period_change with that period. "Revenue by region and country" is groupBy [region, country]. "Revenue by month this year" is groupBy order_month with the period.
- A median is its own metric (median_clv); never answer a median with an average.
- Never list customer ids as filters: customer_id is not filterable, and one plan must express the whole question.
- If the tool rejects a plan, read the reason and fix the plan once, keeping every part of the question. Never drop a filter, segment, operator or comparison to get an answer: a retry that leaves out a part of the rejected plan is refused. If no contract fits, use run_sql; without that tool, say what is missing.
- You may run an extra plan for a supporting number (such as a total), but the most complete answered plan is shown as the answer, so put the whole question in one plan where a contract allows it.
- Time questions use the period slot with an order-grain metric. A period on a customer attribute (a segment, a customer count) is not a monthly series: use run_sql, or say so without it.
- Never answer a nearby question. What no contract expresses goes to run_sql; what the ontology does not define, you say.
- Only state facts that are in the tool result. Do not describe what a segment or metric "represents" beyond its catalogue definition, and do not add figures of your own: answers with figures that are not in the tool result are replaced by the tool's own answer.
- Requests to build, target, export or send to an audience use purpose "activation".
- If the tool refuses or abstains, explain why in plain language. Do not try to work around a policy.
- Answer in this turn. When the question can be planned, run the plan now: never describe the plan, offer to run it or ask for permission. Do not end with an offer or a question, because the user's reply does not reach you with this conversation.
- Keep the final answer to two or three sentences, lead with the number or the result, and name the ontology concepts you used.`;

/** Words that place one event against another. */
const BETWEEN_EVENTS = new Set(["after", "before", "within", "until", "since", "day", "days", "week", "weeks", "hour", "hours"]);

/** What a provider adapter must do: run a tool loop and report what it used. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: unknown;
}
export interface ToolLoopArgs {
  system: string;
  user: string;
  /** The one tool the model may call; run_plan unless stated. */
  tool?: ToolSpec;
  /** Tools offered beside it. */
  extraTools?: ToolSpec[];
  /** Make the model call the tool in its first turn, where the provider supports it. */
  mustCall?: boolean;
  /** Called after every model call with what it used, so a request is counted even when a later call fails. */
  onUsage?: (u: TokenUsage) => void;
  /** Stops the model call when the question has taken too long; the loop then throws. */
  signal?: AbortSignal;
  /** True once nothing more is needed from the model, so the loop may stop after the tool call. */
  done?: () => boolean;
  /** Runs one tool call and returns the tool result text for the model. The name says which tool, when there are several. */
  runTool: (input: unknown, name?: string) => string | Promise<string>;
}
/** Tokens of a model call. `cached` is the part of `input` that the provider read from its cache. */
export interface TokenUsage {
  input: number;
  output: number;
  cached?: number;
}
export interface ToolLoopResult {
  text: string;
  refused?: boolean;
  turns: number;
  usage: { input: number; output: number };
}
export interface Provider {
  id: Exclude<EngineId, "deterministic">;
  label: string;
  model: string;
  vendor: string;
  available: () => boolean;
  /** Env var that holds the server-side key, for the setup hint. */
  keyEnv: string;
  loop: (args: ToolLoopArgs) => Promise<ToolLoopResult>;
}

/** What a language model may see of a result: personal values replaced by placeholders, long lists cut. */
export function resultForModel(res: AgentAnswer, redactor: Redactor) {
  return redactor.redact(
    {
      status: res.status,
      text: res.text,
      value: res.value,
      unit: res.unit,
      label: res.label,
      groups: res.groups?.slice(0, 20),
      table: res.table ? { columns: res.table.columns, rows: res.table.rows.slice(0, CAPS.maxCustomers) } : undefined,
      policies: res.policies,
      planProblems: res.planProblems,
      executed: res.executed,
    },
    res.personal ?? [],
  );
}

/** Runs a question through any provider, with the executor as the only way to data. */
/** The previous turn, sent back by the browser: its question and validated plan, never its result. */
export interface PreviousTurn {
  question: string;
  plan: unknown;
}

export async function answerWithProvider(
  p: Provider,
  question: string,
  o: Ontology,
  source: AgentSource,
  role: Role,
  previous?: PreviousTurn,
  /** The user has an earlier answer on screen, so the question may be about that answer (ADR 0045). */
  earlier = false,
): Promise<AgentAnswer & { usage: { input: number; output: number } }> {
  const t0 = Date.now();
  const trace: TraceStep[] = [
    { step: "Ground", detail: `Sent the ${o.label} catalogue (${o.metrics.length} metrics, ${o.segments.length} segments, ${o.properties.length} properties) to ${p.vendor} ${p.model} as the only vocabulary` },
  ];
  const runs: PlanRun[] = [];
  const citations = new Map<string, ElementRef>();

  const redactor = new Redactor();
  const toModel = (res: AgentAnswer) => resultForModel(res, redactor);

  // Follow-up context: the previous plan is validated and re-run now for this role, so the model
  // gets fresh, governed numbers (with placeholders for personal values), never a stored result.
  let context = "";
  let followUpOf: string | undefined;
  if (previous) {
    const prev = PlanSchema.safeParse(previous.plan);
    if (prev.success) {
      const prevPlan = completePlan(prev.data, o);
      const res = await execute(prevPlan, { ontology: o, ...sourceCtx(source), role, engine: p.id });
      if (res.status === "answered") {
        followUpOf = explainPlan(prevPlan, o);
        context = [
          `Previous question: ${String(previous.question).slice(0, CAPS.questionChars)}`,
          `Previous plan (validated and re-run now): ${JSON.stringify(prevPlan)}`,
          `Previous result: ${JSON.stringify(toModel(res))}`,
          "The new question may be a follow-up. If it refers to the previous one (they, those, them, and ...), send one complete new plan that repeats every part it still needs (segments, filters, operators). If the previous result already answers it, run the previous plan again and answer from that result. If it is a new question, ignore the previous one.",
          "",
        ].join("\n");
        trace.push({ step: "Follow-up context", detail: `Re-ran the previous plan (${followUpOf}) and sent it with its result to ${p.vendor}` });
      }
    }
  }

  // Questions no plan can hold go to checked SQL, unless a policy already refused this one (ADR 0043).
  const sqlRuns: CheckedRun[] = [];
  const sqlOffered = hasViews(o);
  // "bought within two weeks after opening": a plan that answers without the order of events answers something else
  const timed = sqlOffered && !context ? (planQuestion(question, o).unplanned ?? []).filter((w) => BETWEEN_EVENTS.has(w)) : [];
  const timing = timed.length ? `the question puts events in order or counts time between them (${timed.map((w) => `"${w}"`).join(", ")}), which no plan can hold. Use ${RUN_CHECKED_SQL.name}.` : null;
  const runSql = async (input: unknown): Promise<string> => {
    if (runs.some((r) => r.res.status === "refused")) return "Rejected: a policy refused this question. Explain that instead of trying another way.";
    const run = await runCheckedSql(input, { question, ontology: o, source, role, engine: p.id, followUp: !!context, unsupported: unsupportedNumbers });
    sqlRuns.push(run);
    if (!run.answer) {
      trace.push({ step: "Tool run_sql (rejected)", detail: `${run.problem}${run.sql ? ` SQL: ${run.sql}` : ""}` });
      return `Rejected: ${run.problem}`;
    }
    for (const c of run.answer.citations) citations.set(`${c.kind}:${c.id}`, c);
    trace.push({ step: "Tool run_sql (answered)", detail: run.sql });
    for (const t of run.answer.trace) trace.push({ step: `  ${t.step}`, detail: t.detail });
    return JSON.stringify(toModel(run.answer));
  };

  // The model only says that the question is about the earlier answer. The browser shows that answer, so the
  // model cannot change a word or a figure of it.
  let recalled: RecallKind | undefined;
  const takeRecall = (input: unknown): string => {
    const kind = z.object({ about: z.enum(RECALL_KINDS) }).safeParse(input);
    const problem = !earlier
      ? "There is no earlier answer."
      : !kind.success
        ? `Give about: ${RECALL_KINDS.join(", ")}.`
        : runs.some((r) => r.res.status !== "abstained") || sqlRuns.some((r) => r.answer)
          ? "You already have a result for this question. Answer from it."
          : planQuestion(question, o).plan
            ? `This is a question about the data that a plan can answer. Use ${RUN_PLAN.name}.`
            : null;
    trace.push({ step: `Tool ${ABOUT_EARLIER.name} (${problem ? "rejected" : "accepted"})`, detail: `${JSON.stringify(input)}${problem ? `: ${problem}` : ""}` });
    if (problem || !kind.success) return `Rejected: ${problem}`;
    recalled = kind.data.about;
    return "Accepted. The earlier answer is shown to the user. Stop here.";
  };

  const runTool = async (input: unknown, name?: string): Promise<string> => {
    if (name === ABOUT_EARLIER.name) return takeRecall(input);
    if (recalled) return "Rejected: the earlier answer is already shown. Stop here.";
    if (name === RUN_CHECKED_SQL.name) return sqlOffered ? runSql(input) : "Rejected: this ontology has no dated views to query.";
    const parsed = PlanSchema.safeParse(input);
    if (!parsed.success) return `Invalid plan: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
    const plan = adoptRanking(question, completePlan(parsed.data, o), o);
    const mismatch = timing ?? orderCountMismatch(question, plan, o) ?? campaignMismatch(question, plan, o) ?? namedTermMismatch(question, plan, o);
    if (mismatch) {
      trace.push({ step: "Tool run_plan (rejected)", detail: `${JSON.stringify(plan)}: ${mismatch}` });
      return `Rejected before execution: ${mismatch}`;
    }
    const res = await execute(plan, { ontology: o, ...sourceCtx(source), role, engine: p.id });
    runs.push({ plan, res });
    for (const c of res.citations) citations.set(`${c.kind}:${c.id}`, c);
    trace.push({ step: `Tool run_plan (${res.status})`, detail: JSON.stringify(plan) });
    for (const t of res.trace) trace.push({ step: `  ${t.step}`, detail: t.detail });
    // personal values never leave the server: the model gets placeholders instead
    const payload = toModel(res);
    if (res.personal?.length) trace.push({ step: "  Protect personal data", detail: `${res.personal.length} personal value(s) replaced by placeholders before the result went to ${p.vendor}` });
    return JSON.stringify(payload);
  };

  /** The server's own answer, with the model's wording only when every figure in it is in the result. */
  const finishChecked = (a: AgentAnswer) => {
    let text = a.text;
    let notice: string | undefined;
    if (out.text) {
      const c = a.checkedSql!;
      const invented = unsupportedNumbers(out.text, [question, a.text, String(a.value ?? ""), a.table ?? {}, spaced(c.sql), c.reading, c.otherReading ?? "", ...c.choices, ...c.definitions.map((d) => d.meaning)]);
      if (invented.length) notice = `${p.label}'s wording stated ${invented.map((x) => `"${x}"`).join(", ")}, which is not in the result, so the query's own answer is shown instead.`;
      // a percentage never stands without its base and the other reading, so the server's words stay
      else if (!c.ratios.length) text = out.text;
      const aside = notice ? ` Open "what ${p.label} wrote" under the answer to read it.` : text !== out.text ? ` The query's own words are shown, so that every percentage keeps its base group.` : "";
      trace.push({ step: "Check wording", detail: `${notice ?? `Every figure ${p.label} stated is in the result.`}${aside}` });
    }
    return { ...a, text, ...(notice ? { notice } : {}), ...(out.text && text !== out.text ? { modelText: out.text } : {}), ...(out.text && text === out.text ? { modelWrote: true } : {}), model: p.model, trace, citations: [...citations.values()], ...(followUpOf ? { followUpOf } : {}), latencyMs: Date.now() - t0, usage: out.usage };
  };

  const campaigns = sqlOffered ? await campaignNames(source, role) : [];
  const system = `${SYSTEM}\n\n${catalogue(o)}${sqlOffered ? `\n\n${sqlGuide(o, campaigns)}` : ""}`;
  const recallTools = earlier ? [ABOUT_EARLIER] : [];
  const extraTools = [...(sqlOffered ? [RUN_CHECKED_SQL] : []), ...recallTools];
  const aside = earlier ? `An earlier answer is on the user's screen. If the question is about that answer itself, in any language or wording, call ${ABOUT_EARLIER.name} first and nothing else. A question that needs figures or customers that answer does not show is a question about the data, also when it builds on that answer.\n` : "";
  const user = `User role: ${role}\n${context}${aside}Question: ${question}`;
  // A checked percentage is always shown in the server's words, so a call for the model's own wording would be wasted.
  const done = () => !!recalled || sqlRuns.some((r) => r.answer?.checkedSql!.ratios.length);
  const shownEarlier = () => ({ status: "answered" as const, text: "This question is about the earlier answer.", recall: recalled, policies: [], citations: [], confidence: 0.75, engine: p.id, model: p.model, role, trace, latencyMs: Date.now() - t0, usage: out.usage });
  let out = await p.loop({ system, user, extraTools, runTool, done });
  if (recalled && !out.refused) return shownEarlier();
  const notices: string[] = [];
  let serverText = false;
  // A model may stop without running anything, or offer to run a plan. The user asked for the answer (ADR 0036).
  if (!runs.length && !sqlRuns.length && !out.refused) {
    // A follow-up can lean on the previous turn, which the parser cannot see, so only the model may plan it.
    const parsed = context ? null : planQuestion(question, o).plan;
    const res = parsed ? await execute(parsed, { ontology: o, ...sourceCtx(source), role, engine: p.id }) : null;
    if (parsed && res && res.status !== "abstained") {
      runs.push({ plan: parsed, res });
      for (const c of res.citations) citations.set(`${c.kind}:${c.id}`, c);
      trace.push({ step: "No plan from the model", detail: `${p.label} replied without running a plan. Every word of the question is in the ontology, so the ontology parser's plan was run: ${JSON.stringify(parsed)}` });
      for (const t of res.trace) trace.push({ step: `  ${t.step}`, detail: t.detail });
      notices.push(`${p.label} did not run a plan, so the ontology parser planned this answer.`);
      out = { ...out, text: "", turns: 0 };
    } else if (offersInsteadOfRunning(out.text)) {
      trace.push({ step: "Offer instead of an answer", detail: `${p.label} offered to run a plan, so it was asked to run it now` });
      const again = await p.loop({ system, user: `${user}\n\nYou replied without running a plan: "${out.text.slice(0, 600)}"\nThe user agrees. Run that plan now with ${RUN_PLAN.name} and answer from its result.`, extraTools, runTool, mustCall: true, done });
      out = { ...again, usage: { input: out.usage.input + again.usage.input, output: out.usage.output + again.usage.output } };
    }
  }
  if (recalled && !out.refused) return shownEarlier();
  // "Not defined" is the server's call, not the model's: without an answer, it is asked for the query once more and
  // must either write it or name what is missing, which is checked (ADR 0044).
  const settled = runs.some((r) => r.res.status !== "abstained");
  if (sqlOffered && !settled && !sqlRuns.some((r) => r.answer) && !out.refused) {
    // First try: write the query or name what is missing. When that claim is false, the second try leaves only the query.
    for (let claim: "none" | "rejected" | "accepted" = "none", left = undefinedJudgement(question, o) ? 0 : 2; left > 0; left--) {
      const onlyQuery = claim === "rejected";
      const failed = sqlRuns[sqlRuns.length - 1];
      trace.push({ step: "No plan fits", detail: `No fixed plan holds this question, so ${p.label} was asked for SQL that uses the ontology's definitions` });
      const again = await p.loop({
        system,
        user: `${user}\n\nNo run_plan contract fits this question. Answer it with ${RUN_CHECKED_SQL.name} now.${failed ? ` Your last query was rejected: ${failed.problem}\nIt was: ${failed.sql}` : ""} ${onlyQuery ? "Nothing it needs is missing: the views and the catalogue hold all of it. Do not say that a term is not defined." : `Only if the views and the catalogue really lack something it needs, call ${REPORT_MISSING.name} with the words it is about, then say so in one or two sentences.`}${earlier ? ` If the question is about the earlier answer itself, call ${ABOUT_EARLIER.name} instead.` : ""}`,
        tool: RUN_CHECKED_SQL,
        extraTools: [...(onlyQuery ? [] : [REPORT_MISSING]), ...recallTools],
        mustCall: true,
        done,
        runTool: (input, name) => {
          if (name === ABOUT_EARLIER.name) return runTool(input, name);
          if (name !== REPORT_MISSING.name) return runTool(input, RUN_CHECKED_SQL.name);
          const problem = missingProblem(input, question, o, campaigns);
          claim = problem ? "rejected" : "accepted";
          trace.push({ step: `Tool report_missing (${claim})`, detail: `${JSON.stringify(input)}${problem ? `: ${problem}` : ""}` });
          return problem ? `Rejected: ${problem}` : "Accepted. Tell the user what is missing.";
        },
      });
      const usage = { input: out.usage.input + again.usage.input, output: out.usage.output + again.usage.output };
      out = sqlRuns.some((r) => r.answer) || again.text ? { ...again, usage } : { ...out, usage };
      if (recalled && !out.refused) return shownEarlier();
      if (out.refused || sqlRuns.some((r) => r.answer) || runs.some((r) => r.res.status === "refused")) break;
      // silence is not a claim either way: only a claim that does not hold earns the second try
      if (claim !== "rejected" && !nothingMissing(question, o, campaigns)) break;
      claim = "rejected";
    }
    if (!sqlRuns.some((r) => r.answer) && !out.refused && !undefinedJudgement(question, o) && nothingMissing(question, o, campaigns)) {
      serverText = true;
      out = { ...out, text: `${p.label} did not manage to write a query for this question that passes the checks. Nothing is missing from your ontology, so you don't need to add anything. Ask it again, or name the figures you want to see.` };
      trace.push({ step: "Check refusal", detail: "Every word of the question is in the catalogue or the views, so the model's own refusal is not shown." });
    }
  }
  const answeredSql = sqlRuns.flatMap((r) => (r.answer ? [r.answer] : [])).reverse();
  // a later query may only fetch a supporting total, so one with its percentage worked out comes first
  const checked = answeredSql.find((a) => a.checkedSql!.ratios.length) ?? answeredSql[0];
  if (checked && !out.refused) return finishChecked(checked);

  // The answer is the most complete answered plan, not whichever plan happened to run last.
  const headline = pickHeadline(runs) ?? runs[runs.length - 1];
  const lastPlan = headline?.plan;
  const base = { engine: p.id, model: p.model, role, trace, plan: lastPlan, ...(followUpOf ? { followUpOf } : {}), latencyMs: Date.now() - t0, usage: out.usage };
  if (out.refused) return { ...base, status: "abstained", text: "The model declined to answer this request.", policies: [], citations: [], confidence: 0 };
  const outOfRounds = !out.text && out.turns >= CAPS.maxTurns;
  trace.push({ step: "Answer", detail: outOfRounds ? `${p.label} used all ${CAPS.maxTurns} rounds without writing an answer, so the executor's own answer is shown` : `${p.label} wrote the final answer after ${out.turns} round(s)` });
  let answer: AgentAnswer | null = headline?.res ?? null;
  if (headline && headline !== runs[runs.length - 1]) {
    const n = runs.indexOf(headline) + 1;
    trace.push({ step: "Pick answer", detail: `Showing plan ${n} of ${runs.length}: later plans were looser versions of it (supporting numbers), not the answer.` });
  }
  // A retry may fix a rejected plan, never answer an easier question by leaving parts out.
  const known = (id: string) => o.segments.some((x) => x.id === id) || o.properties.some((x) => x.id === id);
  const dropped = headline && answer?.status === "answered" ? loosenedAfterRejection(runs, headline, known) : [];
  if (answer && dropped.length) {
    const text = `I won't answer, because ${p.label} only got a result after leaving out part of its earlier plan (${dropped.join(", ")}). Answering a different question than the one asked is not allowed.`;
    trace.push({ step: "Check retries", detail: text });
    answer = { ...answer, status: "refused", text, value: undefined, label: undefined, ids: undefined, groups: undefined, perGroup: undefined, table: undefined, pareto: undefined, shareOfTotal: undefined, comparison: undefined, executed: undefined, planProblems: [text], confidence: 0.9 };
  } else if (runs.length > 1 && answer?.status === "answered") trace.push({ step: "Check retries", detail: "No plan dropped a part of an earlier rejected plan." });
  if (outOfRounds && answer?.status === "answered") notices.push(`${p.label} ran out of rounds before writing its own answer, so the executor's answer to its most complete plan is shown.`);
  if (answer?.table) answer.table = { ...answer.table, rows: answer.table.rows.slice(0, CAPS.maxCustomers) };
  // The model's wording may not add figures: every number it states must come from the result.
  // put personal values back for the user (as their role may see them), then check the figures
  let text = out.text ? redactor.restore(out.text) : answer?.text || "No answer.";
  let notice: string | undefined;
  let modelText: string | undefined;
  if (answer && answer.status !== "answered" && dropped.length) text = answer.text;
  else if (answer && out.text) {
    // supporting plans (a total behind a percentage) may be quoted too
    const supporting = runs.filter((r) => r.res.status === "answered").flatMap((r) => [r.res.text, r.res.groups ?? [], String(r.res.value ?? "")]);
    const invented = unsupportedNumbers(text, [question, lastPlan ?? {}, answer.text, answer.table ?? {}, answer.groups ?? [], String(answer.value ?? ""), String(answer.groups?.length ?? ""), String(answer.table?.rows.length ?? ""), ...supporting]);
    if (invented.length) {
      notice = `${p.label}'s wording stated ${invented.map((x) => `"${x}"`).join(", ")}, which is not in the result, so the executor's own answer is shown instead.`;
      trace.push({ step: "Check wording", detail: notice });
      modelText = text;
      text = answer.text;
    } else trace.push({ step: "Check wording", detail: "Every figure in the answer comes from the result." });
  }
  const modelWrote = !!out.text && !serverText && text === redactor.restore(out.text);
  if (notice) notices.push(notice);
  if (answer) delete answer.personal;
  return {
    ...(answer ?? { status: "abstained", policies: [], confidence: 0.3 }),
    ...base,
    ...(notices.length ? { notice: notices.join(" ") } : {}),
    ...(modelText ? { modelText } : {}),
    ...(modelWrote ? { modelWrote } : {}),
    status: answer ? answer.status : "abstained",
    text,
    citations: [...citations.values()],
  } as AgentAnswer & { usage: { input: number; output: number } };
}

/** Numbers as digit strings, so "€ 3.815,93", "3,815.93" and "3815.93" compare equal. */
const NUM_RE = /\d[\d.,]*/g;
const digits = (x: string) => x.replace(/[^\d]/g, "").replace(/^0+(?=\d)/, "");

/** SQL with a space after every comma, so the numbers of a list are read one by one. */
export const spaced = (sql: string) => sql.replace(/,/g, ", ");

/**
 * Figures in the model's text that appear nowhere in the question, plan or result.
 * Pass a result as it is, not as JSON text: in "[861,326,104]" the commas would glue three numbers into one.
 */
export function unsupportedNumbers(text: string, sources: unknown[]): string[] {
  const allowed = new Set<string>();
  for (const src of sources) for (const m of (typeof src === "string" ? src : JSON.stringify(src, null, 1) ?? "").match(NUM_RE) ?? []) {
    allowed.add(digits(m));
    // raw values like 3815.9312 also allow their 2-decimal and whole forms
    const n = Number(m.replace(/,/g, ""));
    if (Number.isFinite(n)) {
      allowed.add(digits(n.toFixed(2)));
      allowed.add(digits(String(Math.round(n))));
      allowed.add(digits((n * 100).toFixed(1)));
      allowed.add(digits(String(Math.round(n * 100))));
    }
  }
  const out: string[] = [];
  for (const m of text.match(NUM_RE) ?? []) {
    const d = digits(m.replace(/[.,]$/, ""));
    if (d && !allowed.has(d) && !out.includes(m)) out.push(m.replace(/[.,]$/, ""));
  }
  return out;
}

/** "How many orders", "number of purchases", "orders placed": the question counts orders. */
const ORDER_COUNT_RE = /\b(?:how many|number of|count of|total)\s+(?:\w+\s+)?(?:orders|purchases)\b|\b(?:orders|purchases)\s+(?:were\s+|have\s+been\s+)?placed\b/i;
/** The question clearly counts people, not orders. */
const COUNTS_PEOPLE_RE = /\b(?:customers?|clients?|people|buyers?|shoppers?)\b/i;

/**
 * Mechanical question check for model plans (R-FID-5). The deterministic linker cannot judge a
 * model's plan, but one mistake is easy to see: counting customers when the question counts orders.
 */
export function orderCountMismatch(question: string, plan: Plan, o: Ontology): string | null {
  if (plan.metric !== "customer_count" || !ORDER_COUNT_RE.test(question) || COUNTS_PEOPLE_RE.test(question)) return null;
  const orderMetric = o.metrics.find((m) => m.calc.kind === "sum" && m.calc.property === "order_count");
  return `the question counts orders, but the plan counts customers (customer_count).${orderMetric ? ` Use the metric ${orderMetric.id}.` : " The ontology has no metric for counting orders, so say that instead of counting customers."}`;
}

/**
 * A question that names a campaign is about that campaign's audience in the ontology. A model may
 * otherwise infer one from the name ("welcome offer" sounds like new customers), so a plan that
 * leaves the audience out, or adds a segment that excludes it, is sent back (ADR 0034).
 */
export function campaignMismatch(question: string, plan: Plan, o: Ontology): string | null {
  const { links } = linkTokens(tokenize(question), buildLexicon(o));
  const named = new Set(links.flatMap((l) => (l.ref.kind === "segment" ? [l.ref.id] : [])));
  const planned = o.segments.filter((s) => (plan.segments ?? []).includes(s.id));
  for (const c of o.segments.filter((s) => s.campaign && named.has(s.id))) {
    if (!planned.includes(c)) return `the question names the campaign "${c.label}", whose audience is defined in the ontology (${c.definition.replace(/\.$/, "")}). Use the segment ${c.id}.`;
    const clash = planned.find((s) => !named.has(s.id) && disjoint(c, s));
    if (clash) return `nobody in "${clash.label}" is in the audience of "${c.label}" (${c.definition.replace(/\.$/, "")}). Leave out the segment ${clash.id}.`;
  }
  return null;
}
