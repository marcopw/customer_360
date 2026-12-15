/**
 * Optional LLM engine. Claude never sees raw tables: it receives the ontology catalogue as
 * its grounding and can only act through two tools that run the same validated executor
 * (and the same governance policies) as the deterministic engine.
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { ElementRef, Ontology, Role } from "../ontology/types";
import { execute } from "./executor";
import type { AgentAnswer, DataRow, Plan, TraceStep } from "./types";

export const CLAUDE_MODEL = process.env.CLAUDE_MODEL ?? "claude-opus-5-5";
export const claudeAvailable = () => !!process.env.ANTHROPIC_API_KEY;

const PlanSchema = z.object({
  intent: z.enum(["aggregate", "group", "top_group", "rank", "list", "lookup"]),
  metric: z.string().optional(),
  segments: z.array(z.string()).default([]),
  filters: z.array(z.object({ property: z.string(), op: z.enum(["=", "!=", ">", ">=", "<", "<=", "contains"]), value: z.union([z.string(), z.number(), z.boolean()]) })).default([]),
  groupBy: z.string().optional(),
  rank: z.object({ property: z.string(), order: z.enum(["asc", "desc"]), limit: z.number().int().min(1).max(50) }).optional(),
  entity: z.string().optional(),
  fields: z.array(z.string()).default([]),
  purpose: z.enum(["analysis", "activation"]).default("analysis"),
});

function catalogue(o: Ontology): string {
  const lines: string[] = [`Ontology ${o.label} (${o.id})`];
  lines.push("\nCLASSES");
  for (const c of o.classes) lines.push(`- ${c.id}: ${c.label}. ${c.description} Synonyms: ${c.synonyms.join(", ") || "none"}`);
  lines.push("\nRELATIONS (a property on another class is only reachable if a relation path from customer exists)");
  for (const r of o.relations) lines.push(`- ${r.id}: ${r.from} ${r.label} ${r.to}`);
  lines.push("\nPROPERTIES (id, class, type, pii, filterable/groupable, allowed values)");
  for (const p of o.properties)
    lines.push(
      `- ${p.id} [${p.classId}, ${p.datatype}${p.pii !== "none" ? `, ${p.pii.toUpperCase()}` : ""}${p.filterable ? ", filterable" : ""}${p.groupable ? ", groupable" : ""}]: ${p.label}. ${p.description} Synonyms: ${p.synonyms.join(", ") || "none"}${p.values ? `. Values: ${p.values.join(", ")}` : ""}`,
    );
  lines.push("\nMETRICS");
  for (const m of o.metrics) lines.push(`- ${m.id}: ${m.label} (${m.unit}). ${m.description} Synonyms: ${m.synonyms.join(", ") || "none"}`);
  lines.push("\nSEGMENTS");
  for (const s of o.segments) lines.push(`- ${s.id}: ${s.label}. ${s.definition} Synonyms: ${s.synonyms.join(", ") || "none"}`);
  lines.push("\nRANKINGS");
  for (const r of o.rankings) lines.push(`- ${r.id}: ${r.label}, by ${r.property} ${r.order}. Synonyms: ${r.synonyms.join(", ")}`);
  lines.push("\nPOLICIES (enforced by the tools, not by you)");
  for (const p of o.policies) lines.push(`- ${p.id}: ${p.label}. ${p.description}`);
  if (!o.policies.length) lines.push("- none");
  return lines.join("\n");
}

const SYSTEM = `You are the analytics agent of Kestrel Outdoor's customer 360 platform.

You answer questions about customers only through the run_plan tool, whose plans must use ids from the ontology catalogue below. The catalogue is the complete list of concepts you know. If a question needs a concept that is not in the catalogue, do not approximate it with a different concept: say which term is not defined in the ontology and suggest adding it in the Ontology Studio. Never invent numbers; every figure in your answer must come from a tool result.

How to work:
- Map the user's words to catalogue ids (labels and synonyms). Prefer segments and metrics over raw property filters when they match.
- intent: aggregate (one number), group (metric by a groupable property), top_group (which group is highest), rank (top N customers by a numeric property), list (customers matching filters), lookup (one customer by id like K-00042).
- Requests to build, target, export or send to an audience use purpose "activation".
- If the tool refuses or abstains, explain why in plain language. Do not try to work around a policy.
- Keep the final answer to two or three sentences, lead with the number or the result, and name the ontology concepts you used.`;

export async function answerWithClaude(question: string, o: Ontology, rows: DataRow[], role: Role): Promise<AgentAnswer> {
  const t0 = Date.now();
  const client = new Anthropic();
  const trace: TraceStep[] = [{ step: "Ground", detail: `Sent the ${o.label} catalogue (${o.metrics.length} metrics, ${o.segments.length} segments, ${o.properties.length} properties) as the only vocabulary` }];
  const tools: Anthropic.Beta.BetaTool[] = [
    {
      name: "run_plan",
      description:
        "Validate a query plan against the ontology, apply governance policies for the user's role, and execute it over the golden customer profiles. Returns the result, the policies applied, or the reason it was rejected.",
      input_schema: {
        type: "object",
        properties: {
          intent: { type: "string", enum: ["aggregate", "group", "top_group", "rank", "list", "lookup"] },
          metric: { type: "string", description: "Metric id (aggregate, group, top_group). Omit to count customers." },
          segments: { type: "array", items: { type: "string" }, description: "Segment ids, combined with AND" },
          filters: {
            type: "array",
            items: {
              type: "object",
              properties: { property: { type: "string" }, op: { type: "string", enum: ["=", "!=", ">", ">=", "<", "<=", "contains"] }, value: { type: ["string", "number", "boolean"] } },
              required: ["property", "op", "value"],
            },
          },
          groupBy: { type: "string", description: "Groupable property id" },
          rank: { type: "object", properties: { property: { type: "string" }, order: { type: "string", enum: ["asc", "desc"] }, limit: { type: "integer" } }, required: ["property", "order", "limit"] },
          entity: { type: "string", description: "Customer id for lookup, e.g. K-00042" },
          fields: { type: "array", items: { type: "string" }, description: "Property ids to return for lookup or list" },
          purpose: { type: "string", enum: ["analysis", "activation"] },
        },
        required: ["intent"],
      },
    },
  ];

  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: `User role: ${role}\nQuestion: ${question}` }];
  let last: AgentAnswer | null = null;
  const citations = new Map<string, ElementRef>();
  let lastPlan: Plan | undefined;

  for (let turn = 0; turn < 5; turn++) {
    const response = await client.beta.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: `${SYSTEM}\n\n${catalogue(o)}`, cache_control: { type: "ephemeral" } }],
      tools,
      messages,
    });
    if (response.stop_reason === "refusal") {
      return { status: "abstained", text: "The model declined to answer this request.", policies: [], citations: [], trace, confidence: 0, engine: "claude", role, latencyMs: Date.now() - t0 };
    }
    messages.push({ role: "assistant", content: response.content });
    const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!toolUses.length || response.stop_reason === "end_turn") {
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      trace.push({ step: "Answer", detail: `Claude wrote the final answer after ${turn} tool call round(s)` });
      const base: AgentAnswer = last ?? { status: "abstained", text, policies: [], citations: [], trace, confidence: 0.3, engine: "claude", role };
      return {
        ...base,
        status: last ? last.status : "abstained",
        text: text || base.text,
        citations: [...citations.values()],
        trace,
        plan: lastPlan,
        engine: "claude",
        latencyMs: Date.now() - t0,
      };
    }
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      const parsed = PlanSchema.safeParse(tu.input);
      if (!parsed.success) {
        results.push({ type: "tool_result", tool_use_id: tu.id, is_error: true, content: `Invalid plan: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` });
        continue;
      }
      const plan = parsed.data as Plan;
      lastPlan = plan;
      const res = execute(plan, { ontology: o, rows, role, engine: "claude" });
      last = res;
      for (const c of res.citations) citations.set(`${c.kind}:${c.id}`, c);
      trace.push({ step: `Tool run_plan (${res.status})`, detail: JSON.stringify(plan) });
      for (const t of res.trace) trace.push({ step: `  ${t.step}`, detail: t.detail });
      results.push({
        type: "tool_result",
        tool_use_id: tu.id,
        content: JSON.stringify({
          status: res.status,
          text: res.text,
          value: res.value,
          unit: res.unit,
          label: res.label,
          groups: res.groups?.slice(0, 20),
          table: res.table ? { columns: res.table.columns, rows: res.table.rows.slice(0, 10) } : undefined,
          policies: res.policies,
        }),
      });
    }
    messages.push({ role: "user", content: results });
  }
  return { ...(last ?? { status: "abstained", text: "No answer within the tool-call budget.", policies: [], citations: [], confidence: 0 }), trace, engine: "claude", role, latencyMs: Date.now() - t0 } as AgentAnswer;
}
