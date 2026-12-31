/**
 * The governed semantic layer as MCP tools, for AI assistants outside this app.
 *
 * An MCP client is a language model, so the rules for models apply (ADR 0008): personal
 * values are replaced by placeholders and never put back. Callers are anonymous, so every
 * call runs as the analyst role on the shipped ontology; neither can be chosen by the caller.
 * Plans go through the same validator, policies and role views as the Ask page (ADR 0028).
 * The what-next tools draft for a named proposer role, since an analyst may propose no lever;
 * their data is still read as the analyst, and they change and store nothing (ADR 0036).
 */
import type { McpServer, StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { z } from "zod";
import { periodWindows, resolvePeriod } from "../agent/calendar";
import { execute } from "../agent/executor";
import { listCampaigns } from "../agent/measure";
import { benchmarkFile } from "../agent/headroom";
import { Redactor } from "../agent/llm/redact";
import { completePlan } from "../agent/llm/named-terms";
import { catalogue, PlanSchema, resultForModel, RUN_PLAN } from "../agent/llm/shared";
import { type AgentSource, type Plan, sourceCtx } from "../agent/types";
import { type Intent, PLAN_CONTRACT } from "../agent/validate";
import { activeDataset, countryName } from "../dataset/config";
import type { Role } from "../ontology/types";
import { DEFAULT_ONTOLOGY } from "../ontology/versions";
import { DEFAULT_STRATEGY } from "../strategy/versions";

export const MCP_ROLE: Role = "analyst";
export const MCP_INFO = { name: "kestrel-customer-360", version: "1.0.0" };

export const MCP_INSTRUCTIONS = `Governed customer and order metrics of Kestrel Outdoor, a fictional retailer. All data is synthetic.
Call list_concepts first: it returns the only ids, periods and plan shapes that run_plan accepts. Then send run_plan one complete plan for the whole question.
Use explain_change for why a number moved and find_headroom for where a country could grow, and simulate_lever for what a price or campaign change would have done. Repeat the evidence grade with any cause, and call headroom and simulations estimates, not forecasts.
Use draft_options for what a country should do next and design_test for how to test one lever. Keep each option's verdict (roll out, test first, don't do it) and its reason; never turn "test first" into a recommendation to roll out. Nothing is decided or logged here: a person decides in the app.
If a plan is rejected, fix it using the reason given and keep every part of the question. If a concept is not in the catalogue, say so instead of using a similar one.
Personal values appear as placeholders such as [[personal_1]] and cannot be revealed. State only figures that are in a result.`;

/** Paths in the input that the plan schema does not know. They are refused, never dropped silently. */
export function unknownKeys(input: unknown, parsed: unknown, path = ""): string[] {
  if (Array.isArray(input)) return input.flatMap((x, i) => unknownKeys(x, Array.isArray(parsed) ? parsed[i] : undefined, `${path}[${i}]`));
  if (!input || typeof input !== "object") return [];
  const known = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  return Object.entries(input).flatMap(([k, v]) => {
    const at = path ? `${path}.${k}` : k;
    return k in known ? unknownKeys(v, known[k], at) : [at];
  });
}

/** The described JSON Schema the other engines use, validated by the same zod schema. */
const planInput: StandardSchemaWithJSON<unknown, Plan> = {
  "~standard": {
    version: 1,
    vendor: "customer-360",
    validate: (value) => {
      const r = PlanSchema.safeParse(value);
      if (!r.success) return { issues: r.error.issues.map((i) => ({ message: i.message, path: i.path })) };
      const extra = unknownKeys(value, r.data);
      if (extra.length) return { issues: extra.slice(0, 5).map((k) => ({ message: `Unknown plan field "${k.slice(0, 80)}". Nothing in a plan is ignored, so remove it.` })) };
      return { value: completePlan(r.data, DEFAULT_ONTOLOGY) };
    },
    jsonSchema: { input: () => ({ ...RUN_PLAN.parameters }), output: () => ({ ...RUN_PLAN.parameters }) },
  },
};

const countries = () => activeDataset().countries.map((c) => c.name) as [string, ...string[]];
const nodeIds = DEFAULT_STRATEGY.nodes.map((n) => n.id) as [string, ...string[]];
/** Only drivers with a benchmark can be sized; any other node would wrongly read as "no headroom". */
const headroomIds = [...new Set(benchmarkFile().benchmarks.flatMap((b) => (b.kind === "internal_best" ? b.nodes : [b.nodeId])))] as [string, ...string[]];

/** The caller names a period; its dates always come from the calendar module. */
const periodInput = z
  .string()
  .max(40)
  .describe('A period label from list_concepts, such as "last month", "september" or "january to june".')
  .transform((v, ctx) => {
    const found = periodWindows()[v.toLowerCase().trim()] ?? resolvePeriod(v);
    if (found) return found;
    ctx.addIssue({ code: "custom", message: `"${v}" is not an agreed period. Use a label from list_concepts.` });
    return z.NEVER;
  });

const explainInput = z.strictObject({
  node: z.enum(nodeIds).describe("The number that moved: a revenue tree id from list_concepts."),
  period: periodInput,
  country: z.enum(countries()).optional().describe("Leave out for all countries together."),
});

const headroomInput = z
  .strictObject({
    country: z.enum(countries()),
    period: periodInput,
    benchmark_country: z.enum(countries()).optional().describe("Compare the two countries both ways instead of using all benchmarks."),
    driver: z.enum(headroomIds).optional().describe("Size one driver only."),
  })
  .refine((v) => v.country !== v.benchmark_country, { message: "benchmark_country must differ from country.", path: ["benchmark_country"] });

const leverIds = DEFAULT_STRATEGY.levers.filter((l) => l.sizing).map((l) => l.id) as [string, ...string[]];
/** Roles that may propose at least one lever: the only ones a memo can be drafted for. */
const proposerRoles = [...new Set(DEFAULT_STRATEGY.levers.flatMap((l) => l.scope.roles.propose))] as [Role, ...Role[]];
const forRole = z.enum(proposerRoles).describe("Whose options these are: the role that would propose them. Data is still read as an analyst.");
const optionsInput = z.strictObject({ country: z.enum(countries()), for_role: forRole });
const allLeverIds = DEFAULT_STRATEGY.levers.map((l) => l.id) as [string, ...string[]];
const testInput = z.strictObject({
  lever: z.enum(allLeverIds),
  country: z.enum(countries()),
  for_role: forRole.optional().describe("The role that would propose the lever. Left out, the first role that may propose it."),
});

const measureInput = z.strictObject({
  campaign: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9-]{1,39}$/)
    .optional()
    .describe("A campaign's event id, such as CMP-NL-SPRING-26. Left out, lists the campaigns on the calendar with what each one's holdout showed."),
});

const simulateInput = z.strictObject({
  lever: z.enum(leverIds),
  size: z.number().min(-100).max(100).describe("In the lever's unit from list_concepts: percent for a price change (negative for a cut), or contacts per customer per month."),
  country: z.enum(countries()),
  period: periodInput.optional().describe('The base period, a label from list_concepts. "last 90 days" when left out.'),
});

/** The ontology catalogue plus the plan shapes run_plan accepts. */
export function conceptsText(): string {
  const intents = PlanSchema.shape.intent.options as Intent[];
  const shapes = intents.map((k) => {
    const c = PLAN_CONTRACT[k];
    return `- ${k}: ${c.meaning}. Required: ${c.required.join(", ") || "nothing"}. Optional: ${c.optional.join(", ") || "nothing"}.`;
  });
  return `${catalogue(DEFAULT_ONTOLOGY)}\n\nPLAN SHAPES (run_plan rejects a plan with a slot its intent does not list)\n${shapes.join("\n")}\n\n${strategyText()}`;
}

function strategyText(): string {
  const nodes = DEFAULT_STRATEGY.nodes.map((n) => `- ${n.id}: ${n.label} (${n.unit}). ${n.description}${headroomIds.includes(n.id) ? " Has a benchmark for find_headroom." : ""}`);
  const levers = DEFAULT_STRATEGY.levers.filter((l) => l.sizing).map((l) => {
    const pct = l.sizing!.unit === "pct";
    const limits = l.scope.countries.map((c) => `${countryName(c)} ${pct ? `${l.scope.constraintsByCountry[c]?.priceChangeCapPct}%` : l.scope.constraintsByCountry[c]?.maxContactsPerMonth}`);
    return `- ${l.id}: ${l.label}. Size in ${pct ? "percent, up or down" : "contacts per customer per month"}. Limits: ${limits.join(", ")}. Proposed by: ${l.scope.roles.propose.join(", ")}.`;
  });
  return `REVENUE TREE (for explain_change and find_headroom, not for run_plan)\n${nodes.join("\n")}\nCountries: ${countries().join(", ")}\n\nLEVERS (for simulate_lever)\n${levers.join("\n")}`;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** Runs one plan as the fixed role and shapes the result for a model. */
async function answer(plan: Plan, source: () => AgentSource, proposer?: Role) {
  try {
    const res = await execute(plan, { ontology: DEFAULT_ONTOLOGY, ...sourceCtx(source()), role: MCP_ROLE, engine: "deterministic", proposer });
    // option lines and test plans hold lever labels, countries and figures only, never a customer
    const whatNext = proposer ? { options: res.options, testPlan: res.testPlan, critic: res.critic, for_role: proposer } : {};
    // a campaign measure holds counts, means and euros for whole groups, never a customer
    const payload = { ...resultForModel(res, new Redactor()), evidence: res.evidence, ...(res.measure ? { measure: res.measure } : {}), ...whatNext, role: MCP_ROLE, ontology: DEFAULT_ONTOLOGY.id };
    // a plan that breaks the contract is the caller's to fix; a policy refusal is an answer
    const isError = res.status === "abstained" && Boolean(res.planProblems?.length);
    return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], isError };
  } catch (e) {
    console.error(`[mcp] ${plan.intent} failed`, e instanceof Error ? e.message : e);
    return { content: [{ type: "text" as const, text: "This could not be run. Try again, or try a simpler request." }], isError: true };
  }
}

/** Every campaign on the calendar, read against its random holdout when it has one (slice 4.6). */
async function campaignList(source: () => AgentSource) {
  const db = sourceCtx(source()).db;
  if (!db) return { content: [{ type: "text" as const, text: "Campaigns need the warehouse, which this server was started without." }], isError: true };
  try {
    const rows = await listCampaigns(db, MCP_ROLE, DEFAULT_STRATEGY);
    const campaigns = rows.map((r) => ({
      id: r.id,
      name: r.name,
      country: r.country,
      start: r.start,
      ...(r.measured
        ? { verdict: r.measured.verdict, running: r.measured.running, review: r.measured.review, uplift: { point: r.measured.diff, low: r.measured.low, high: r.measured.high, metric: r.measured.metric }, roi: r.measured.roi, grade: r.measured.grade }
        : { note: r.note }),
    }));
    return { content: [{ type: "text" as const, text: JSON.stringify({ campaigns, role: MCP_ROLE }) }], isError: false };
  } catch (e) {
    console.error("[mcp] measure_campaign list failed", e instanceof Error ? e.message : e);
    return { content: [{ type: "text" as const, text: "This could not be run. Try again, or try a simpler request." }], isError: true };
  }
}

export function registerTools(server: McpServer, source: () => AgentSource) {
  server.registerTool(
    "measure_campaign",
    {
      title: "Measure a campaign against its holdout",
      description:
        "Did a campaign work? Reads repeat orders per customer for the customers it reached against a random holdout, from the send for 61 days, and gives the uplift range, the extra margin after cost and the return on margin, with a verdict: worked, no effect, inconclusive or hurt. A campaign without a random holdout gets no uplift claim. Without a campaign, lists the campaigns on the calendar. Decides and stores nothing.",
      inputSchema: measureInput,
      annotations: READ_ONLY,
    },
    ({ campaign }) => (campaign ? answer({ segments: [], filters: [], fields: [], purpose: "analysis", intent: "measure", cause: campaign }, source) : campaignList(source)),
  );

  server.registerTool(
    "list_concepts",
    {
      title: "List business concepts",
      description:
        "Lists everything run_plan can use: metrics, segments, properties with their allowed values, rankings, relations, the fixed periods, the policies in force and the plan shape of each intent. Call this before the first run_plan.",
      inputSchema: z.strictObject({}),
      annotations: READ_ONLY,
    },
    async () => ({ content: [{ type: "text", text: conceptsText() }] }),
  );

  server.registerTool(
    RUN_PLAN.name,
    {
      title: "Run a checked query plan",
      description:
        "Checks a query plan against the ontology, applies the privacy policies for an analyst and runs it read-only. Returns the result with the policies applied, or the reason the plan was rejected. Use only ids from list_concepts.",
      inputSchema: planInput,
      annotations: READ_ONLY,
    },
    (plan) => answer(plan, source),
  );

  server.registerTool(
    "explain_change",
    {
      title: "Explain why a number moved",
      description:
        "Tests whether a known event (a campaign, a price change, a pause) explains a move in one number of the revenue tree, after checking data quality, a placebo period and the other countries. Returns the cause, if one holds up, with an evidence grade: Observed, Associated, Supported or Tested. Names no cause when the checks fail.",
      inputSchema: explainInput,
      annotations: READ_ONLY,
    },
    ({ node, period, country }) => answer({ segments: [], filters: [], fields: [], purpose: "analysis", intent: "diagnose", node, period, country }, source),
  );

  server.registerTool(
    "find_headroom",
    {
      title: "Find a country's growth headroom",
      description:
        "Estimates the revenue a country could gain on each driver if it reached a benchmark, with the other drivers held fixed. Returns the biggest opportunity in euros and the source of each benchmark. An estimate, not a forecast.",
      inputSchema: headroomInput,
      annotations: READ_ONLY,
    },
    ({ country, period, benchmark_country, driver }) => answer({ segments: [], filters: [], fields: [], purpose: "analysis", intent: "headroom", country, period, benchmarkCountry: benchmark_country, node: driver }, source),
  );

  server.registerTool(
    "simulate_lever",
    {
      title: "Estimate a price or campaign change",
      description:
        "Estimates what a lever of a given size would have done to a country's net revenue, as a range with its side effects and evidence, scaled from the lever's past use. Refused beyond the country's limit. Changes nothing, and is not a forecast.",
      inputSchema: simulateInput,
      annotations: READ_ONLY,
    },
    ({ lever, size, country, period }) => answer({ segments: [], filters: [], fields: [], purpose: "analysis", intent: "simulate", lever, size, country, period: period ?? resolvePeriod("last 90 days")! }, source),
  );

  server.registerTool(
    "draft_options",
    {
      title: "Draft a country's options",
      description:
        "Sizes every lever the named role may propose in a country over the next three months, takes off its cost and gives each one verdict: roll out (the low end pays), test first (the central estimate pays and a test can tell), or don't do it (with what evidence is missing). Ranked by the low end of net value. Passes the same what-next check as the app; an answer that fails it is withheld. Decides and stores nothing.",
      inputSchema: optionsInput,
      annotations: READ_ONLY,
    },
    ({ country, for_role }) => answer({ segments: [], filters: [], fields: [], purpose: "analysis", intent: "options", country }, source, for_role),
  );

  server.registerTool(
    "design_test",
    {
      title: "Design a test of one lever",
      description:
        "Designs a randomised holdout test of a lever in a country: the metric, holdout share, customers per group, duration and review date, pooling countries when one is too small. Says so when no test could tell the expected effect from zero. Decides and stores nothing.",
      inputSchema: testInput,
      annotations: READ_ONLY,
    },
    ({ lever, country, for_role }) =>
      answer({ segments: [], filters: [], fields: [], purpose: "analysis", intent: "test_design", lever, country }, source, for_role ?? DEFAULT_STRATEGY.levers.find((l) => l.id === lever)!.scope.roles.propose[0]),
  );
}
