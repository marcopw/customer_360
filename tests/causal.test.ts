import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { checkCausalAnswerKey } from "@/lib/evals/causal";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { weekStart } from "@/lib/profile/weekly-facts";
import { buildWarehouse } from "@/lib/warehouse/build";
import { plain } from "@/lib/warehouse/guard";

let r: PipelineOutput;
beforeAll(() => {
  r = runPipeline();
}, 60_000);

describe("planted causal stories", () => {
  it("is deterministic for the seed", () => {
    expect(runPipeline().causal).toEqual(r.causal);
    expect(runPipeline().weeklyFacts).toEqual(r.weeklyFacts);
  });

  it("records a random NL holdout and keeps January free of causes", () => {
    expect(r.causal.holdout.length).toBeGreaterThan(20);
    const share = r.causal.holdout.filter((h) => h.holdout).length / r.causal.holdout.length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.3);
    expect(r.causal.stories.find((s) => s.id === "noise-control")?.cause).toBeNull();
  });

  it("passes every answer-key check", () => {
    const checks = checkCausalAnswerKey({ causal: r.causal, orders: r.orderFacts, profiles: r.profiles, recordToPerson: r.warehouse.recordToPerson });
    expect(checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
  });

  it("starts weeks on Monday, including the as-of date", () => {
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
    expect(weekStart("2026-06-10")).toBe("2026-06-08");
    expect(r.weeklyFacts.every((f) => weekStart(f.weekStart) === f.weekStart)).toBe(true);
  });
});

describe("weekly facts and event calendar in DuckDB", () => {
  let dir: string;
  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "causal-wh-"));
    await buildWarehouse(r, path.join(dir, "kestrel.duckdb"));
  }, 120_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("loads weekly facts, the event calendar, exposures and the answer key", async () => {
    const db = await DuckDBInstance.create(path.join(dir, "kestrel.duckdb"), { access_mode: "READ_ONLY" });
    const con = await db.connect();
    const rows = async (sql: string) => (await con.runAndReadAll(sql)).getRowObjectsJS().map((x) => plain(x) as Record<string, unknown>);
    const [{ n }] = await rows("SELECT count(*) AS n FROM marts.weekly_facts");
    expect(n).toBe(r.weeklyFacts.length);
    const events = await rows("SELECT event_id, kind FROM marts.event_calendar");
    expect(events.map((e) => e.event_id)).toEqual(expect.arrayContaining(["CMP-NL-SPRING-26", "EVT-BE-WINBACK-PAUSE", "EVT-DE-PRICE", "EVT-FEED-OUTAGE"]));
    const [{ h }] = await rows("SELECT count(*) AS h FROM marts.campaign_exposures WHERE holdout");
    expect(Number(h)).toBeGreaterThan(0);
    const stories = await rows("SELECT id FROM answer_key.causal_stories");
    expect(stories).toHaveLength(5);
    const cols = (await rows("SELECT column_name FROM duckdb_columns() WHERE schema_name = 'analyst' AND table_name = 'weekly_facts'")).map((c) => c.column_name);
    expect(cols).toContain("repeat_orders");
    for (const pii of ["name", "email", "phone"]) expect(cols).not.toContain(pii);
    con.closeSync();
    db.closeSync();
  });
});
