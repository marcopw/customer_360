import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { execute } from "../src/lib/agent/executor";
import { answerWithProvider, campaignMismatch, type Provider } from "../src/lib/agent/llm/shared";
import { planQuestion } from "../src/lib/agent/planner";
import type { DataRow, Plan } from "../src/lib/agent/types";
import { baseSegments, disjoint, validateOntology } from "../src/lib/ontology/utils";
import { V1, V2, V3 } from "../src/lib/ontology/versions";
import { NBA_RULES } from "../src/lib/profile/nba-rules";
import type { ProfileLite } from "../src/lib/profile/types";

const lite = JSON.parse(readFileSync("data/artifacts/lite.json", "utf8")) as ProfileLite[] | { rows: ProfileLite[] };
const people = Array.isArray(lite) ? lite : lite.rows;
const rows = people as unknown as DataRow[];
const campaigns = V3.segments.filter((s) => s.campaign);
const byRule = (rule: string) => campaigns.find((s) => s.campaign === rule)!;
const plan = (p: Partial<Plan>): Plan => ({ intent: "list", segments: [], filters: [], fields: [], purpose: "activation", ...p });
const ASK = "whom to send the welcome offer";

describe("campaign audiences", () => {
  it("defines every campaign of the next best action catalogue once, in the governed ontology only", () => {
    expect(campaigns.map((s) => s.campaign)).toEqual(NBA_RULES.map((r) => r.id));
    for (const o of [V1, V2]) expect(o.segments.some((s) => s.campaign)).toBe(false);
    expect(validateOntology(V3).filter((i) => i.level === "error" || i.element.includes("campaign_"))).toEqual([]);
  });
  it("holds exactly the customers whose rule fired, so the lifecycle stage never disagrees with the rule", async () => {
    for (const s of campaigns) {
      const a = await execute(plan({ intent: "aggregate", metric: "customer_count", segments: [s.id], purpose: "analysis" }), { ontology: V3, rows, role: "steward", engine: "deterministic" });
      expect(a.value, s.label).toBe(people.filter((p) => p.nbaRule === s.campaign).length);
    }
  });
  it("ties the welcome offer to Prospects and not to New customers", () => {
    const welcome = byRule("R10");
    expect(baseSegments(welcome, V3).map((s) => s.id)).toEqual(["prospects"]);
    expect(disjoint(welcome, V3.segments.find((s) => s.id === "new")!)).toBe(true);
    expect(disjoint(welcome, V3.segments.find((s) => s.id === "emailable")!)).toBe(false);
  });
  it("answers 'whom to send the welcome offer' with consented prospects and names the segment", async () => {
    const p = planQuestion(ASK, V3).plan!;
    expect(p.segments).toEqual(["campaign_welcome_offer"]);
    const a = await execute(p, { ontology: V3, rows, role: "analyst", engine: "deterministic" });
    expect(a.status).toBe("answered");
    expect(a.value).toBe(people.filter((x) => x.segment === "Prospect" && x.nbaRule === "R10" && x.emailConsent).length);
    expect(a.citations.map((c) => c.label)).toEqual(expect.arrayContaining(["Welcome offer", "Prospects"]));
    expect(a.executed).toContain("Welcome offer (segment is prospect without basket adds)");
  });
  it("links every campaign by its own name", () => {
    for (const s of campaigns) expect(planQuestion(`How many customers are in ${s.label}?`, V3).plan?.segments, s.label).toEqual([s.id]);
  });
});

describe("a model may not guess a campaign's audience", () => {
  const welcome = "campaign_welcome_offer";
  it("sends back a plan without the audience, or with a segment that excludes it", () => {
    expect(campaignMismatch(ASK, plan({ segments: ["new", "emailable"] }), V3)).toMatch(/Use the segment campaign_welcome_offer/);
    expect(campaignMismatch(ASK, plan({ segments: [welcome, "new"] }), V3)).toMatch(/Leave out the segment new/);
    expect(campaignMismatch(ASK, plan({ segments: [welcome, "emailable"] }), V3)).toBeNull();
    expect(campaignMismatch(ASK, plan({ segments: [welcome, "prospects"] }), V3)).toBeNull();
    expect(campaignMismatch("How many new customers do we have?", plan({ segments: ["new"] }), V3)).toBeNull();
  });
  it("replays the reported Mistral answer: New customers is rejected, the retry answers with prospects", async () => {
    const provider: Provider = {
      id: "mistral", label: "Mistral", model: "fake", vendor: "Test", keyEnv: "X", available: () => true,
      async loop({ runTool }) {
        expect(await runTool(plan({ segments: ["new", "emailable"], fields: ["customer_id"] }))).toMatch(/^Rejected/);
        await runTool(plan({ segments: [welcome, "emailable"], fields: ["customer_id"] }));
        return { text: "", turns: 2, usage: { input: 0, output: 0 } };
      },
    };
    const a = await answerWithProvider(provider, ASK, V3, rows, "analyst");
    expect(a.status).toBe("answered");
    expect(a.value).toBe(people.filter((x) => x.nbaRule === "R10" && x.emailConsent).length);
  });
});
