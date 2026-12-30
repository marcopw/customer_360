import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { checkCausalAnswerKey } from "@/lib/evals/causal";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { buildWeeklyFacts, weekStart } from "@/lib/profile/weekly-facts";
import type { OrderFact } from "@/lib/profile/order-facts";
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
    const checks = checkCausalAnswerKey({
      causal: r.causal,
      orders: r.orderFacts,
      profiles: r.profiles,
      recordToPerson: r.warehouse.recordToPerson,
      emailEvents: r.warehouse.raw.email_events,
      volume: r.sourceDailyVolume,
      calendarIds: r.eventCalendar.map((e) => e.event_id),
    });
    expect(checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
  });

  it("starts weeks on Monday, including the as-of date", () => {
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
    expect(weekStart("2026-06-10")).toBe("2026-06-08");
    expect(r.weeklyFacts.every((f) => weekStart(f.weekStart) === f.weekStart)).toBe(true);
  });

  it("counts a second order on the same day as a repeat", () => {
    const base = { profileId: "K-1", orderMonth: "2026-04", channel: "web" as const, storeId: null, storeName: "Online", category: "tents", items: 1, totalEur: 10, discountEur: 0, status: "fulfilled" as const, netEur: 10, isFulfilled: 1, isReturned: 0, isPlaced: 1, country: "Netherlands", region: null, city: null, segment: "Loyal", loyaltyTier: null, emailConsent: true };
    const facts = buildWeeklyFacts([
      { ...base, orderId: "ORD-1", orderDate: "2026-04-06" },
      { ...base, orderId: "ORD-2", orderDate: "2026-04-06" },
    ] as OrderFact[]);
    expect(facts).toHaveLength(1);
    expect(facts[0].orders).toBe(2);
    expect(facts[0].repeatOrders).toBe(1);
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
    expect(events.map((e) => e.event_id)).toEqual(expect.arrayContaining(["CMP-NL-SPRING-26", "EVT-BE-WINBACK-PAUSE", "EVT-DE-PRICE"]));
    expect(events.map((e) => e.event_id)).not.toContain("EVT-FEED-OUTAGE");
    const details = (await rows("SELECT detail FROM marts.event_calendar")).map((e) => String(e.detail).toLowerCase()).join(" ");
    expect(details).not.toMatch(/lift|falls|data-quality|order value/);
    const [{ v }] = await rows("SELECT count(*) AS v FROM marts.source_daily_volume");
    expect(Number(v)).toBeGreaterThan(0);
    const zeros = await rows("SELECT load_date, rows FROM marts.source_daily_volume WHERE load_date BETWEEN '2026-06-08' AND '2026-06-10' ORDER BY load_date");
    expect(zeros.map((z) => Number(z.rows))).toEqual([0, 0, 0]);
    const [{ d }] = await rows("SELECT drop_share AS d FROM answer_key.causal_stories WHERE id = 'de-price-rise'");
    expect(Number(d)).toBe(0.18);
    const [{ h }] = await rows("SELECT count(*) AS h FROM marts.campaign_exposures WHERE holdout");
    expect(Number(h)).toBeGreaterThan(0);
    const [{ de }] = await rows("SELECT count(*) AS de FROM marts.campaign_exposures WHERE campaign_id = 'CMP-DE-AUTUMN-26' AND holdout");
    expect(Number(de)).toBeGreaterThan(10);
    const stories = await rows("SELECT id FROM answer_key.causal_stories");
    expect(stories).toHaveLength(7);
    const [{ w }] = await rows("SELECT count(*) AS w FROM answer_key.withheld_repeats");
    expect(Number(w)).toBeGreaterThan(0);
    const cols = (await rows("SELECT column_name FROM duckdb_columns() WHERE schema_name = 'analyst' AND table_name = 'weekly_facts'")).map((c) => c.column_name);
    expect(cols).toContain("repeat_orders");
    for (const pii of ["name", "email", "phone"]) expect(cols).not.toContain(pii);
    con.closeSync();
    db.closeSync();
  });
});
