import { beforeAll, describe, expect, it } from "vitest";
import type { DataRow } from "@/lib/agent/types";
import { answerDeterministic } from "@/lib/agent/planner";
import { buildGoldenSet } from "@/lib/evals/golden";
import { runEvals } from "@/lib/evals/runner";
import { V1, V2, V3 } from "@/lib/ontology/versions";
import { validateOntology } from "@/lib/ontology/utils";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { NBA_RULES } from "@/lib/profile/nba-rules";
import { profileTable } from "@/lib/models/profile-schema";

let r: PipelineOutput;
let rows: DataRow[];
beforeAll(() => {
  r = runPipeline();
  rows = r.lite as unknown as DataRow[];
}, 60_000);

describe("end-to-end pipeline", () => {
  it("is deterministic for a seed", () => {
    const again = runPipeline();
    expect(again.meta.tables).toEqual(r.meta.tables);
    expect(again.linkage.metrics.f1).toBe(r.linkage.metrics.f1);
  });

  it("quarantines critical failures and keeps the overall score high", () => {
    expect(r.quality.quarantineTotal).toBeGreaterThan(0);
    expect(r.quality.overallScore).toBeGreaterThan(0.95);
    expect(r.quality.quarantine.every((q) => q.checkId && q.reason)).toBe(true);
  });

  it("detects every injected monitoring incident", () => {
    for (const inc of r.monitor.incidents) expect(inc.detectedBy).not.toBe("contract check");
  });

  it("resolves identities with high precision", () => {
    expect(r.linkage.metrics.precision).toBeGreaterThan(0.99);
    expect(r.linkage.metrics.f1).toBeGreaterThan(0.94);
    expect(r.linkage.metrics.overMerged).toBeLessThan(10);
  });

  it("keeps lineage and most-restrictive consent on golden profiles", () => {
    for (const p of r.profiles.slice(0, 200)) {
      if (p.identity.email.value) expect(p.identity.email.sourceKey).toBeTruthy();
      if (p.consent.conflict) expect(p.consent.email).toBe(false);
    }
  });
});

describe("ontology-grounded agent", () => {
  it("ships valid ontologies", () => {
    expect(validateOntology(V3).filter((i) => i.level === "error")).toEqual([]);
  });

  it("refuses PII for analysts and answers for stewards", () => {
    expect(answerDeterministic("What is the email address of K-00042?", V3, rows, "analyst").status).toBe("refused");
    expect(answerDeterministic("What is the email address of K-00042?", V3, rows, "steward").status).toBe("answered");
  });

  it("abstains on concepts the ontology does not define", () => {
    const a = answerDeterministic("What is our Net Promoter Score?", V3, rows, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.value).toBeUndefined();
  });

  it("applies consent to activation audiences", () => {
    const a = answerDeterministic("Build an email audience of lapsed customers in Amsterdam", V3, rows, "marketer");
    expect(a.policies).toContain("consent_for_activation");
  });

  it("scores higher as the ontology matures (the eval gate)", () => {
    const golden = buildGoldenSet(r.lite);
    const [s1, s2, s3] = [V1, V2, V3].map((o) => runEvals(golden, o, rows).score);
    expect(s1).toBeLessThan(s2);
    expect(s2).toBeLessThan(s3);
    expect(s3).toBeGreaterThanOrEqual(0.9);
  });

  it("fixes the deliberate gap when a synonym is added", () => {
    const q = "How many customers have shopped with us in the last year?";
    expect(answerDeterministic(q, V3, rows, "analyst").status).toBe("abstained");
    const o = structuredClone(V3);
    o.segments.find((s) => s.id === "active")!.synonyms.push("shopped with us in the last year");
    expect(answerDeterministic(q, o, rows, "analyst").status).toBe("answered");
  });
});

describe("phase 0: explainable actions and data models", () => {
  it("names the rule behind every next best action", () => {
    const ids = new Set(NBA_RULES.map((x) => x.id));
    expect(r.profiles.every((p) => ids.has(p.nba.rule) && p.nba.inputs.length > 0)).toBe(true);
    expect(r.lite.every((p) => ids.has(p.nbaRule))).toBe(true);
    // service recovery wins over the segment rule
    const r1 = r.profiles.filter((p) => p.support.open > 0 && p.support.lowCsat);
    expect(r1.every((p) => p.nba.rule === "R1")).toBe(true);
  });

  it("profiles every physical table and flags contract drift", () => {
    expect(r.meta.schema.map((s) => s.table)).toContain("profile_summary");
    const loyalty = r.meta.schema.find((s) => s.table === "loyalty_members")!;
    expect(loyalty.rows).toBe(r.meta.tables.loyalty_members);
    // loyalty exports dates as DD/MM/YYYY, so the column is observed as text, not as a date
    expect(loyalty.columns.find((c) => c.name === "dob")!.observed).toBe("string");
  });

  it("infers column types and empty shares", () => {
    const t = profileTable("t", [
      { a: 1, b: "2026-01-02", c: null },
      { a: 2, b: "2026-01-03T10:00:00Z", c: "x" },
    ]);
    expect(t.columns.map((c) => c.observed)).toEqual(["number", "datetime", "string"]);
    expect(t.columns[2].nullPct).toBe(0.5);
  });
});
