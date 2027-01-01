import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentDb, DataRow } from "@/lib/agent/types";
import { openAgentDb } from "@/lib/warehouse/agent-layer";
import { agentDbFor } from "@/lib/warehouse/agent-db";
import { answerDeterministic } from "@/lib/agent/planner";
import { buildGoldenSet } from "@/lib/evals/golden";
import { runEvals } from "@/lib/evals/runner";
import type { Ontology } from "@/lib/ontology/types";
import { V1, V2, V3 } from "@/lib/ontology/versions";
import { validateOntology } from "@/lib/ontology/utils";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { buildProfiles, toLite } from "@/lib/profile/build";
import { NBA_RULES } from "@/lib/profile/nba-rules";
import { buildIdentityRecords } from "@/lib/resolution/records";
import { profileTable } from "@/lib/models/profile-schema";

let r: PipelineOutput;
let rows: DataRow[];
let db: AgentDb;
let close = () => {};
beforeAll(async () => {
  r = runPipeline();
  rows = r.lite as unknown as DataRow[];
  const agent = await openAgentDb(r.lite, r.orderFacts);
  db = agentDbFor(agent.con);
  close = agent.close;
}, 60_000);
afterAll(() => close());

describe("end-to-end pipeline", () => {
  it("is deterministic for a seed", async () => {
    const again = runPipeline();
    expect(again.meta.tables).toEqual(r.meta.tables);
    expect(again.linkage.metrics.f1).toBe(r.linkage.metrics.f1);
  });

  it("quarantines critical failures and keeps the overall score high", async () => {
    expect(r.quality.quarantineTotal).toBeGreaterThan(0);
    expect(r.quality.overallScore).toBeGreaterThan(0.95);
    expect(r.quality.quarantine.every((q) => q.checkId && q.reason)).toBe(true);
  });

  it("detects every injected monitoring incident", async () => {
    for (const inc of r.monitor.incidents) expect(inc.detectedBy).not.toBe("contract check");
  });

  it("resolves identities with high precision", async () => {
    expect(r.linkage.metrics.precision).toBeGreaterThan(0.99);
    expect(r.linkage.metrics.f1).toBeGreaterThan(0.94);
    expect(r.linkage.metrics.overMerged).toBeLessThan(10);
  });

  it("keeps lineage and most-restrictive consent on golden profiles", async () => {
    for (const p of r.profiles.slice(0, 200)) {
      if (p.identity.email.value) expect(p.identity.email.sourceKey).toBeTruthy();
      if (p.consent.conflict) expect(p.consent.email).toBe(false);
    }
  });
});

describe("loyalty points on the customer summary", () => {
  it("adds up every card of a customer and stays empty without one", () => {
    // nobody in the generated data holds two cards, so give one member a second card
    const { clean } = r.warehouse;
    const identities = buildIdentityRecords(clean);
    const i = identities.findIndex((x) => x.source === "loyalty");
    const card = clean.loyalty_members.find((m) => m.member_no === identities[i].sourceId)!;
    const second = { ...card, member_no: "LY-SECOND", points: 250 };
    const tables = { ...clean, loyalty_members: [...clean.loyalty_members, second] };
    const all = [...identities, { ...identities[i], key: "loyalty:LY-SECOND", sourceId: "LY-SECOND" }];
    const people = buildProfiles(tables, all, Int32Array.from([...identities.map((_, n) => n), i]), {}).map(toLite);
    expect(people.filter((p) => p.records === 2).map((p) => p.loyaltyPoints)).toEqual([card.points + 250]);
    expect(people.filter((p) => !p.sources.includes("loyalty")).every((p) => p.loyaltyPoints === null)).toBe(true);
  });

  it("can be bound to a property of a new class and answered", async () => {
    const o: Ontology = JSON.parse(JSON.stringify(V3));
    o.classes.push({ id: "points_account", label: "Points account", synonyms: ["points accounts"], description: "", owner: "Retail Operations", sourceTables: [] });
    o.relations.push({ id: "customer_has_points_account", from: "customer", to: "points_account", label: "has", synonyms: [], cardinality: "1:1" });
    o.properties.push({ id: "points_balance", classId: "points_account", label: "Points balance", synonyms: ["points balance"], description: "", binding: "loyaltyPoints", datatype: "number", pii: "none", filterable: true, groupable: false });
    o.metrics.push({ id: "average_points_balance", label: "Average points balance", synonyms: ["average points balance"], description: "", calc: { kind: "avg", property: "points_balance" }, unit: "number" });
    expect(validateOntology(o).filter((i) => i.level === "error")).toEqual([]);
    const a = await answerDeterministic("What is the average points balance?", o, db, "analyst");
    const members = r.lite.flatMap((p) => (p.loyaltyPoints === null ? [] : [p.loyaltyPoints]));
    expect(a.status).toBe("answered");
    expect(a.value).toBeCloseTo(members.reduce((s, n) => s + n, 0) / members.length, 3);
  });
});

describe("ontology-grounded agent", () => {
  it("ships valid ontologies", async () => {
    expect(validateOntology(V3).filter((i) => i.level === "error")).toEqual([]);
  });

  it("refuses PII for analysts and answers for stewards", async () => {
    expect((await answerDeterministic("What is the email address of K-00042?", V3, rows, "analyst")).status).toBe("refused");
    expect((await answerDeterministic("What is the email address of K-00042?", V3, rows, "steward")).status).toBe("answered");
  });

  it("abstains on concepts the ontology does not define", async () => {
    const a = await answerDeterministic("What is our Net Promoter Score?", V3, rows, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.value).toBeUndefined();
  });

  it("applies consent to activation audiences", async () => {
    const a = await answerDeterministic("Build an email audience of lapsed customers in Amsterdam", V3, rows, "marketer");
    expect(a.policies).toContain("consent_for_activation");
  });

  it("scores higher as the ontology matures (the eval gate)", async () => {
    const golden = buildGoldenSet(r.lite, r.orderFacts);
    const [s1, s2, s3] = await Promise.all([V1, V2, V3].map(async (o) => (await runEvals(golden, o, db, "analyst")).score));
    expect(s1).toBeLessThan(s2);
    expect(s2).toBeLessThan(s3);
    expect(s3).toBeGreaterThanOrEqual(0.9);
  });

  it("fixes the deliberate gap when a synonym is added", async () => {
    const q = "How many customers have shopped with us in the last year?";
    expect((await answerDeterministic(q, V3, rows, "analyst")).status).toBe("abstained");
    const o = structuredClone(V3);
    o.segments.find((s) => s.id === "active")!.synonyms.push("shopped with us in the last year");
    expect((await answerDeterministic(q, o, rows, "analyst")).status).toBe("answered");
  });
});

describe("phase 0: explainable actions and data models", () => {
  it("names the rule behind every next best action", async () => {
    const ids = new Set(NBA_RULES.map((x) => x.id));
    expect(r.profiles.every((p) => ids.has(p.nba.rule) && p.nba.inputs.length > 0)).toBe(true);
    expect(r.lite.every((p) => ids.has(p.nbaRule))).toBe(true);
    // service recovery wins over the segment rule
    const r1 = r.profiles.filter((p) => p.support.open > 0 && p.support.lowCsat);
    expect(r1.every((p) => p.nba.rule === "R1")).toBe(true);
  });

  it("profiles every physical table and flags contract drift", async () => {
    expect(r.meta.schema.map((s) => s.table)).toContain("profile_summary");
    const loyalty = r.meta.schema.find((s) => s.table === "loyalty_members")!;
    expect(loyalty.rows).toBe(r.meta.tables.loyalty_members);
    // loyalty exports dates as DD/MM/YYYY, so the column is observed as text, not as a date
    expect(loyalty.columns.find((c) => c.name === "dob")!.observed).toBe("string");
  });

  it("infers column types and empty shares", async () => {
    const t = profileTable("t", [
      { a: 1, b: "2026-01-02", c: null },
      { a: 2, b: "2026-01-03T10:00:00Z", c: "x" },
    ]);
    expect(t.columns.map((c) => c.observed)).toEqual(["number", "datetime", "string"]);
    expect(t.columns[2].nullPct).toBe(0.5);
  });
});
