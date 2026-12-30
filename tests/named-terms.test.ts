/** Defined terms are used as defined, on both engines (ADR 0041). */
import { beforeAll, describe, expect, it } from "vitest";
import { namedTermMismatch } from "@/lib/agent/llm/named-terms";
import { answerWithProvider, type Provider } from "@/lib/agent/llm/shared";
import { answerDeterministic, planQuestion } from "@/lib/agent/planner";
import type { DataRow, Plan } from "@/lib/agent/types";
import { validatePlan } from "@/lib/agent/validate";
import type { Ontology } from "@/lib/ontology/types";
import { validateOntology } from "@/lib/ontology/utils";
import { V3 } from "@/lib/ontology/versions";
import { runPipeline } from "@/lib/pipeline";
import type { ProfileLite } from "@/lib/profile/types";

let people: ProfileLite[];
let rows: DataRow[];
beforeAll(() => {
  people = runPipeline().lite;
  rows = people as unknown as DataRow[];
});

const plan = (p: Partial<Plan>): Plan => ({ intent: "aggregate", segments: [], filters: [], fields: [], purpose: "analysis", ...p });
const ask = (q: string, o: Ontology = V3) => answerDeterministic(q, o, rows, "analyst");
const model = (replies: unknown[], seen: string[] = []): Provider => ({
  id: "mistral", label: "Mistral", model: "fake", vendor: "Test", keyEnv: "X", available: () => true,
  async loop({ runTool }) {
    for (const r of replies) seen.push(await runTool(r));
    return { text: "", turns: replies.length, usage: { input: 0, output: 0 } };
  },
});
const lowest = (n: number) => people.filter((p) => p.orders >= 1).sort((a, b) => a.clv - b.clv || a.id.localeCompare(b.id)).slice(0, n).map((p) => p.id);

describe("a ranking from the ontology", () => {
  it.each(["Who are our least valuable customers?", "Which customers are least valuable?"])("is used and named by the parser: %s", async (q) => {
    const a = await ask(q);
    expect(a.ids).toEqual(lowest(10));
    expect(a.text).toMatch(/Ranking used: “Least valuable customers” \(lifetime value, lowest first, only customers where number of orders >= 1\)/);
    expect(a.citations).toContainEqual({ kind: "ranking", id: "least_valuable", label: "Least valuable customers" });
  });
  it("is used and named when a model names it by id only", async () => {
    const a = await answerWithProvider(model([{ intent: "rank", rank: { ranking: "least_valuable" } }]), "Who are our least valuable customers?", V3, rows, "analyst");
    expect(a.ids).toEqual(lowest(10));
    expect(a.plan?.rank).toEqual({ ranking: "least_valuable", property: "lifetime_value", order: "asc", limit: 10 });
    expect(a.text).toContain("Ranking used: “Least valuable customers”");
  });
  it("sends back a model's own sort, and accepts the retry with the ranking", async () => {
    const seen: string[] = [];
    const own = { intent: "rank", rank: { property: "customer_revenue", order: "asc", limit: 10 } };
    const a = await answerWithProvider(model([own, { intent: "rank", rank: { ranking: "least_valuable", limit: 7 } }], seen), "Top 7 least valuable customers", V3, rows, "analyst");
    expect(seen[0]).toMatch(/^Rejected.*least_valuable/);
    expect(a.ids).toEqual(lowest(7));
  });
  it("works for a ranking the user added, with their own words", async () => {
    const mine: Ontology = { ...V3, rankings: [...V3.rankings.filter((r) => r.id !== "least_valuable"), { id: "sleepers", label: "Quiet customers", synonyms: ["sleepy customers"], description: "", property: "recency_days", order: "desc", defaultLimit: 4 }] };
    const expected = people.filter((p) => p.recencyDays !== null).sort((a, b) => b.recencyDays! - a.recencyDays! || a.id.localeCompare(b.id)).slice(0, 4).map((p) => p.id);
    const a = await ask("Who are our sleepy customers?", mine);
    expect(a.ids).toEqual(expected);
    expect(a.text).toContain("Ranking used: “Quiet customers”");
    const m = await answerWithProvider(model([{ intent: "rank", rank: { ranking: "sleepers" } }]), "Who are our sleepy customers?", mine, rows, "analyst");
    expect(m.ids).toEqual(expected);
  });
  it("has no size, so counting it is refused as a limit of the plan", async () => {
    const a = await ask("How many least valuable customers are in Germany?");
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/no cut-off/);
    expect(a.unknownTerms).toEqual([]);
  });
  it("applies inside a top-share operator", () => {
    expect(planQuestion("What is the average lifetime value of the top 10 least valuable customers?", V3).plan?.share).toEqual({ ranking: "least_valuable", property: "lifetime_value", order: "asc", count: 10, perGroup: false });
  });
  it("must use properties the ontology has", () => {
    const broken = { ...V3, rankings: [{ ...V3.rankings[0], conditions: [{ property: "gone", op: "=" as const, value: 1 }] }] };
    expect(validateOntology(broken).some((i) => i.level === "error" && /missing property "gone"/.test(i.message))).toBe(true);
  });
});

describe("a model may not redefine a defined term", () => {
  it.each<[string, Partial<Plan>, RegExp]>([
    ["How many high value customers do we have?", { metric: "customer_count", filters: [{ property: "lifetime_value", op: ">=", value: 1000 }] }, /segment "High value" \(lifetime value >= 1500\)/],
    ["How many high value customers do we have?", { metric: "customer_count" }, /Use the segment id high_value/],
    ["What is our average order value?", { metric: "average_clv" }, /metric "Average order value"/],
    ["Who are our best customers?", { intent: "rank", rank: { property: "order_count", order: "desc", limit: 10 } }, /ranking "Most valuable customers"/],
    ["Customers with lifetime value above the average", { metric: "average_clv" }, /no plan can express/],
    ["What percentage of champions contacted support?", { metric: "customer_count", segments: ["champions", "contacted_support"], compare: "share_of_total" }, /in base/],
  ])("%s", (q, p, why) => expect(namedTermMismatch(q, plan(p), V3)).toMatch(why));

  it.each<[string, Partial<Plan>]>([
    ["How many high value customers do we have?", { metric: "customer_count", segments: ["high_value"] }],
    ["How many customers are not champions?", { metric: "customer_count", filters: [{ property: "lifecycle_segment", op: "!=", value: "Champion" }] }],
    ["Compare champions and lapsed customers on revenue", { intent: "group", metric: "total_revenue", groupBy: "lifecycle_segment", only: ["Champion", "Lapsed"] }],
    ["How many customers placed more than 5 orders?", { metric: "customer_count", filters: [{ property: "order_count", op: ">", value: 5 }] }],
    ["Revenue last month", { metric: "order_revenue" }],
    ["What percentage of champions contacted support?", { metric: "customer_count", segments: ["contacted_support"], compare: "share_of_total", base: { segments: ["champions"], filters: [] } }],
  ])("accepts %s", (q, p) => expect(namedTermMismatch(q, plan(p), V3)).toBeNull());
});

describe("a percentage is of the group the question names", () => {
  const share = (base: (p: ProfileLite) => boolean, hit: (p: ProfileLite) => boolean) => people.filter((p) => base(p) && hit(p)).length / people.filter(base).length;
  it.each<[string, (p: ProfileLite) => boolean, (p: ProfileLite) => boolean]>([
    ["What percentage of champions contacted support?", (p) => p.segment === "Champion", (p) => p.tickets >= 1],
    ["What percentage of loyal customers are emailable?", (p) => p.segment === "Loyal", (p) => p.emailConsent],
    ["What percentage of customers in Germany are emailable?", (p) => p.country === "Germany", (p) => p.emailConsent],
    ["What percentage of champions in Germany have contacted support?", (p) => p.segment === "Champion" && p.country === "Germany", (p) => p.tickets >= 1],
  ])("%s", async (q, base, hit) => {
    const a = await ask(q);
    expect(a.status).toBe("answered");
    expect(a.unit).toBe("pct");
    expect(a.value).toBeCloseTo(share(base, hit), 3);
    expect(a.executed).toMatch(/as a share of the same metric for/);
  });
  it("stays a share of all customers when no group is named", async () => {
    const a = await ask("What percentage of customers are champions?");
    expect(a.shareOfTotal).toMatchObject({ total: people.length });
    expect((await ask("What percentage of customers bought tents?")).shareOfTotal?.value).toBe(people.filter((p) => p.categories.includes("tents")).length);
  });
  it.each(["What percentage of champions in Germany contacted support?", "What percentage of customers with a returned order are lapsed?"])("refuses when the fixed plan would divide the wrong things: %s", async (q) => {
    expect((await ask(q)).status).toBe("abstained");
  });
  it("needs a comparison and a condition of its own", () => {
    const base = { segments: ["champions"], filters: [] };
    expect(validatePlan(plan({ metric: "customer_count", segments: ["emailable"], base }), V3)[0].slot).toBe("base");
    expect(validatePlan(plan({ metric: "customer_count", compare: "share_of_total", base }), V3)[0].message).toMatch(/always be 100%|always 100%/);
  });
});

describe("answers that were wrong", () => {
  it("averages orders per customer instead of adding them up", async () => {
    const a = await ask("What is the average number of orders per customer?");
    expect(a.value).toBeCloseTo(people.reduce((s, p) => s + p.orders, 0) / people.length, 3);
  });
  it("does not show a total when an average is asked and none is defined", async () => {
    const a = await ask("What is the average revenue per country?");
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/no metric for its average|no metric for the average/);
  });
  it("does not answer 'above the average' with the average", async () => {
    const a = await ask("Customers with lifetime value above the average");
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/limit of the plan, not of your ontology/);
  });
  it("names event order, not a missing synonym, as the reason", async () => {
    const a = await ask("How many customers raised a ticket after a return?");
    expect(a.unplannedTerms).toEqual(["after"]);
    expect(a.unknownTerms).toEqual([]);
    expect(a.text).not.toMatch(/synonym/);
  });
});
