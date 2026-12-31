import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentSource, DataRow } from "../src/lib/agent/types";
import { MAX_BODY_BYTES, mcpEndpoint } from "../src/lib/mcp/handler";
import { conceptsText, unknownKeys } from "../src/lib/mcp/server";
import { runPipeline } from "../src/lib/pipeline";
import { agentDbFor } from "../src/lib/warehouse/agent-db";
import { openAgentDb } from "../src/lib/warehouse/agent-layer";

const rows: DataRow[] = Array.from({ length: 8 }, (_, i) => ({
  id: `K-0000${i + 1}`,
  name: `Anna Jansen${i}`,
  email: `anna${i}@example.nl`,
  phone: `3161234567${i}`,
  postcode: "1011 AB",
  age: 30 + i,
  region: i < 6 ? "Utrecht" : "Zeeland",
  country: "Netherlands",
  segment: "Loyal",
  clv: 1000 + i * 100,
  revenue: 500,
  orders: 3,
  churnRisk: 0.2,
  city: "Utrecht",
}));

let source: AgentSource = rows;
const endpoint = mcpEndpoint(() => source);
const URL_ = "http://localhost/api/mcp";

async function connect(options?: ConstructorParameters<typeof Client>[1]) {
  const client = new Client({ name: "test", version: "1.0.0" }, options);
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_), { fetch: (url, init) => endpoint(new Request(url, init)) }));
  return client;
}
const runPlan = (plan: Record<string, unknown>) => call("run_plan", plan);
async function call(name: string, args: Record<string, unknown>) {
  const client = await connect();
  const r = await client.callTool({ name, arguments: args });
  await client.close();
  const text = (r.content as { text: string }[])[0].text;
  return { isError: Boolean(r.isError), text };
}

describe("MCP server", () => {
  it.each([
    ["older handshake clients", undefined],
    ["2026-07-28 clients", { versionNegotiation: { mode: { pin: "2026-07-28" } } }],
  ])("serves read-only tools to %s", async (_, options) => {
    const client = await connect(options as ConstructorParameters<typeof Client>[1]);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["design_test", "draft_options", "explain_change", "find_headroom", "list_concepts", "measure_campaign", "run_plan", "simulate_lever"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const r = await client.callTool({ name: "run_plan", arguments: { intent: "aggregate", metric: "customer_count" } });
    expect(JSON.parse((r.content as { text: string }[])[0].text)).toMatchObject({ status: "answered", value: 8, role: "analyst" });
    await client.close();
  });

  it("lists concepts and only the plan shapes run_plan accepts", () => {
    const text = conceptsText();
    expect(text).toContain("average_clv");
    expect(text).toContain("- pareto:");
    expect(text).not.toMatch(/^- (simulate|headroom|diagnose):/m);
  });

  it("never returns personal values, masked or not", async () => {
    const { text } = await runPlan({ intent: "rank", rank: { property: "lifetime_value", order: "desc", limit: 3 } });
    expect(text).toContain("[[personal_1]]");
    expect(text).not.toMatch(/Anna|Jansen|A•|@/);
    const lookup = await runPlan({ intent: "lookup", entity: "K-00001", fields: ["email_address"] });
    expect(JSON.parse(lookup.text).status).toBe("refused");
    expect(lookup.text).not.toMatch(/anna|example\.nl/);
  });

  it("hides groups under five customers", async () => {
    const { text } = await runPlan({ intent: "group", metric: "customer_count", groupBy: "region" });
    expect(text).toContain("Utrecht");
    expect(text).not.toContain("Zeeland");
  });

  it("does not let the caller choose a role or an ontology", async () => {
    for (const extra of [{ role: "steward" }, { ontology: { policies: [] } }]) {
      const r = await runPlan({ intent: "aggregate", metric: "customer_count", ...extra });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("Unknown plan field");
    }
  });

  it("explains a plan that breaks the contract", async () => {
    const r = await runPlan({ intent: "aggregate", metric: "made_up_metric" });
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.text).planProblems[0]).toContain("made_up_metric");
  });

  it("finds unknown fields at any depth", () => {
    expect(unknownKeys({ a: 1, rank: { x: 1, y: 2 }, f: [{ p: 1, q: 2 }] }, { a: 1, rank: { x: 1 }, f: [{ p: 1 }] })).toEqual(["rank.y", "f[0].q"]);
  });

  it("rejects oversized requests", async () => {
    const res = await endpoint(new Request(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(MAX_BODY_BYTES + 1) }));
    expect(res.status).toBe(413);
  });
});

describe("MCP strategy tools", () => {
  let close = () => {};
  beforeAll(async () => {
    const r = runPipeline();
    const agent = await openAgentDb(r.lite, r.orderFacts, r.weeklyFacts, { calendar: r.eventCalendar, volume: r.sourceDailyVolume, exposures: r.campaignExposures });
    source = agentDbFor(agent.con);
    close = agent.close;
  });
  afterAll(() => {
    source = rows;
    close();
  });

  it("explains a planted change with its evidence grade", async () => {
    const r = JSON.parse((await call("explain_change", { node: "average_order_value", period: "september", country: "Germany" })).text);
    expect(r.status).toBe("answered");
    expect(["Observed", "Associated", "Supported", "Tested"]).toContain(r.evidence.grade);
    const spring = JSON.parse((await call("explain_change", { node: "repeat_orders", period: "april and may", country: "Netherlands" })).text);
    expect(spring.evidence).toMatchObject({ cause: "CMP-NL-SPRING-26" });
  });

  it("sizes headroom between two countries", async () => {
    const r = JSON.parse((await call("find_headroom", { country: "Germany", benchmark_country: "Netherlands", period: "January to June" })).text);
    expect(r).toMatchObject({ status: "answered", label: "Orders per customer", role: "analyst" });
    expect(r.value).toBeGreaterThan(0);
  });

  it("simulates within a country's limit and refuses beyond it", async () => {
    const ok = JSON.parse((await call("simulate_lever", { lever: "price_change", size: 5, country: "Germany" })).text);
    expect(ok).toMatchObject({ status: "answered", role: "analyst", evidence: { grade: "Associated" } });
    const over = JSON.parse((await call("simulate_lever", { lever: "price_change", size: 15, country: "Germany" })).text);
    expect(over).toMatchObject({ status: "refused", policies: ["lever-scope"] });
  });

  it("drafts options for a proposer and never recommends the decoy", async () => {
    const be = JSON.parse((await call("draft_options", { country: "Belgium", for_role: "marketer" })).text);
    expect(be).toMatchObject({ status: "answered", role: "analyst", for_role: "marketer", critic: { findings: [] } });
    expect(be.options[0]).toMatchObject({ leverId: "spring_email", verdict: "test_first" });
    expect(be.options.find((o: { leverId: string }) => o.leverId === "points_promo")?.verdict).not.toBe("roll_out");
    expect(be.options[0].leverId).not.toBe("points_promo");
    const de = JSON.parse((await call("draft_options", { country: "Germany", for_role: "steward" })).text);
    expect(de.options.every((o: { verdict: string }) => o.verdict === "dont")).toBe(true);
    expect(JSON.stringify([be, de])).not.toMatch(/@|\+31|K-\d{5}/);
  });

  it("designs a lever test for its proposer", async () => {
    const nl = JSON.parse((await call("design_test", { lever: "spring_email", country: "Netherlands" })).text);
    expect(nl).toMatchObject({ status: "answered", for_role: "marketer", testPlan: { feasible: true, countries: ["Netherlands"], months: 4, holdoutPct: 30 } });
    const notYours = JSON.parse((await call("design_test", { lever: "spring_email", country: "Netherlands", for_role: "steward" })).text);
    expect(notYours).toMatchObject({ status: "refused", policies: ["lever-scope"] });
  });

  it("measures campaigns against their holdout and claims nothing without one", async () => {
    const de = JSON.parse((await call("measure_campaign", { campaign: "CMP-DE-AUTUMN-26" })).text);
    expect(de).toMatchObject({ status: "answered", role: "analyst", measure: { campaignId: "CMP-DE-AUTUMN-26", verdict: "no_effect" } });
    expect(de.measure.low).toBeLessThanOrEqual(0);
    expect(de.measure.high).toBeGreaterThanOrEqual(0);
    const sint = JSON.parse((await call("measure_campaign", { campaign: "CMP-SINT-26" })).text);
    expect(sint.status).not.toBe("answered");
    expect(sint.measure).toBeUndefined();
    const list = JSON.parse((await call("measure_campaign", {})).text);
    expect(list.campaigns.find((c: { id: string }) => c.id === "CMP-NL-SPRING-26")).toMatchObject({ verdict: "inconclusive" });
    expect(list.campaigns.find((c: { id: string }) => c.id === "CMP-SINT-26").verdict).toBeUndefined();
    expect(JSON.stringify([de, list])).not.toMatch(/@|\+31|K-\d{5}/);
    for (const args of [{ campaign: "cmp; drop" }, { campaign: "CMP-DE-AUTUMN-26", role: "steward" }]) expect((await call("measure_campaign", args)).isError, JSON.stringify(args)).toBe(true);
  });

  it("rejects an analyst memo, an unknown lever and extra fields on the what-next tools", async () => {
    const bad: [string, Record<string, unknown>][] = [
      ["draft_options", { country: "Belgium", for_role: "analyst" }],
      ["draft_options", { country: "Belgium" }],
      ["draft_options", { country: "Belgium", for_role: "marketer", role: "steward" }],
      ["design_test", { lever: "made_up", country: "Belgium" }],
    ];
    for (const [name, args] of bad) expect((await call(name, args)).isError, JSON.stringify(args)).toBe(true);
  });

  it("rejects unknown periods, drivers without a benchmark, a country against itself and extra fields", async () => {
    const bad: [string, Record<string, unknown>][] = [
      ["explain_change", { node: "net_revenue", period: "last 45 days" }],
      ["explain_change", { node: "net_revenue", period: "last month", role: "steward" }],
      ["find_headroom", { country: "Germany", period: "last month", driver: "net_revenue" }],
      ["find_headroom", { country: "Germany", benchmark_country: "Germany", period: "last month" }],
    ];
    for (const [name, args] of bad) expect((await call(name, args)).isError, JSON.stringify(args)).toBe(true);
  });
});
