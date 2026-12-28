/**
 * The governed semantic layer as MCP tools, for AI assistants outside this app.
 *
 * An MCP client is a language model, so the rules for models apply (ADR 0008): personal
 * values are replaced by placeholders and never put back. Callers are anonymous, so every
 * call runs as the analyst role on the shipped ontology; neither can be chosen by the caller.
 * Plans go through the same validator, policies and role views as the Ask page (ADR 0028).
 */
import type { McpServer, StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { z } from "zod";
import { execute } from "../agent/executor";
import { Redactor } from "../agent/llm/redact";
import { catalogue, PlanSchema, resultForModel, RUN_PLAN } from "../agent/llm/shared";
import { type AgentSource, type Plan, sourceCtx } from "../agent/types";
import { type Intent, PLAN_CONTRACT } from "../agent/validate";
import type { Role } from "../ontology/types";
import { DEFAULT_ONTOLOGY } from "../ontology/versions";

export const MCP_ROLE: Role = "analyst";
export const MCP_INFO = { name: "kestrel-customer-360", version: "1.0.0" };

export const MCP_INSTRUCTIONS = `Governed customer and order metrics of Kestrel Outdoor, a fictional retailer. All data is synthetic.
Call list_concepts first: it returns the only ids, periods and plan shapes that run_plan accepts. Then send run_plan one complete plan for the whole question.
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
      return { value: r.data as Plan };
    },
    jsonSchema: { input: () => ({ ...RUN_PLAN.parameters }), output: () => ({ ...RUN_PLAN.parameters }) },
  },
};

/** The ontology catalogue plus the plan shapes run_plan accepts. */
export function conceptsText(): string {
  const intents = PlanSchema.shape.intent.options as Intent[];
  const shapes = intents.map((k) => {
    const c = PLAN_CONTRACT[k];
    return `- ${k}: ${c.meaning}. Required: ${c.required.join(", ") || "nothing"}. Optional: ${c.optional.join(", ") || "nothing"}.`;
  });
  return `${catalogue(DEFAULT_ONTOLOGY)}\n\nPLAN SHAPES (run_plan rejects a plan with a slot its intent does not list)\n${shapes.join("\n")}`;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export function registerTools(server: McpServer, source: () => AgentSource) {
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
    async (plan) => {
      try {
        const res = await execute(plan, { ontology: DEFAULT_ONTOLOGY, ...sourceCtx(source()), role: MCP_ROLE, engine: "deterministic" });
        const payload = { ...resultForModel(res, new Redactor()), role: MCP_ROLE, ontology: DEFAULT_ONTOLOGY.id };
        // a plan that breaks the contract is the caller's to fix; a policy refusal is an answer
        const isError = res.status === "abstained" && Boolean(res.planProblems?.length);
        return { content: [{ type: "text", text: JSON.stringify(payload) }], isError };
      } catch (e) {
        console.error("[mcp] run_plan failed", e instanceof Error ? e.message : e);
        return { content: [{ type: "text", text: "The plan could not be run. Try again, or try a simpler plan." }], isError: true };
      }
    },
  );
}
