import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";
import { buildWarehouse } from "@/lib/warehouse/build";
import { checkQuery, plain, QueryRejected } from "@/lib/warehouse/guard";
import { toCamel, toSnake } from "@/lib/warehouse/layers";

let r: PipelineOutput;
let dir: string;
let db: DuckDBInstance;
let con: DuckDBConnection;

beforeAll(async () => {
  r = runPipeline();
  dir = mkdtempSync(path.join(os.tmpdir(), "wh-test-"));
  const file = path.join(dir, "kestrel.duckdb");
  await buildWarehouse(r, file);
  db = await DuckDBInstance.create(file, { access_mode: "READ_ONLY", enable_external_access: "false" });
  con = await db.connect();
}, 120_000);

afterAll(() => {
  con?.closeSync();
  db?.closeSync();
  rmSync(dir, { recursive: true, force: true });
});

const rows = async (sql: string) => (await con.runAndReadAll(sql)).getRowObjectsJS().map((x) => plain(x) as Record<string, unknown>);

describe("DuckDB warehouse", () => {
  it("round-trips the profile summary exactly", async () => {
    const back = (await rows("SELECT * FROM marts.profile_summary")).map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [toCamel(k), v])));
    expect(back).toEqual(r.lite);
    expect(toCamel(toSnake("sessions30d"))).toBe("sessions30d");
  });

  it("has one schema per layer with row counts that match the pipeline", async () => {
    const [{ n }] = await rows("SELECT count(*) AS n FROM raw.crm_contacts");
    expect(n).toBe(r.meta.tables.crm_contacts);
    const [{ q }] = await rows("SELECT count(*) AS q FROM staging.quarantine");
    expect(q).toBe(r.quality.quarantineTotal);
    const [{ p }] = await rows("SELECT count(*) AS p FROM core.golden_profiles");
    expect(p).toBe(r.profiles.length);
  });

  it("describes every table, view and column", async () => {
    const objects = await rows(`
      SELECT schema_name || '.' || table_name AS name, comment FROM duckdb_tables()
      UNION ALL SELECT schema_name || '.' || view_name, comment FROM duckdb_views() WHERE NOT internal`);
    const columns = await rows("SELECT schema_name || '.' || table_name || '.' || column_name AS name, comment FROM duckdb_columns() WHERE NOT internal");
    expect(columns.length).toBeGreaterThan(400);
    expect([...objects, ...columns].filter((x) => !x.comment).map((x) => x.name)).toEqual([]);
    const of = (name: string) => columns.find((x) => x.name === name)?.comment;
    expect(of("staging.crm_contacts.phone")).toBe(of("raw.crm_contacts.phone"));
    expect(of("analyst.customers.email")).toContain("Masked");
    expect(of("steward.customers.email")).not.toContain("Masked");
  });

  it("computes the country order value per fulfilled order, not per customer", async () => {
    const back = await rows("SELECT country, avg_order_value_eur AS aov FROM marts.country_summary");
    expect(back.length).toBeGreaterThan(3);
    for (const { country, aov } of back) {
      const fulfilled = r.orderFacts.filter((o) => (o.country ?? "Unknown") === country && o.isFulfilled === 1);
      if (!fulfilled.length) expect(aov).toBeNull();
      else expect(aov as number).toBeCloseTo(fulfilled.reduce((s, o) => s + o.netEur, 0) / fulfilled.length, 1);
    }
  });

  it("masks personal data in the analyst views", async () => {
    const [x] = await rows("SELECT email, phone, age FROM analyst.customers WHERE email IS NOT NULL AND phone IS NOT NULL LIMIT 1");
    expect(String(x.email)).toContain("•••@");
    expect(String(x.phone)).toMatch(/^\+\d\d ••• •••\d{3}$/);
    expect(x.age).toBeNull();
    const [s] = await rows("SELECT count(*) AS n FROM marketer.email_audience WHERE email IS NOT NULL");
    expect(s.n).toBe(r.lite.filter((p) => p.emailConsent && p.email).length);
  });

  it("only lets roles read their own schemas", async () => {
    await expect(checkQuery(con, "SELECT * FROM raw.crm_contacts", "analyst")).rejects.toBeInstanceOf(QueryRejected);
    await expect(checkQuery(con, "SELECT * FROM customers", "analyst")).resolves.toBeUndefined();
    await expect(checkQuery(con, "WITH t AS (SELECT 1 AS x) SELECT * FROM t", "analyst")).resolves.toBeUndefined();
    await expect(checkQuery(con, "SELECT * FROM raw.crm_contacts", "steward")).resolves.toBeUndefined();
    await expect(checkQuery(con, "SELECT * FROM (SELECT * FROM core.orders) o", "marketer")).rejects.toThrow(/cannot read the core schema/);
  });

  it("refuses writes, multiple statements, file reads and query functions", async () => {
    await expect(checkQuery(con, "DELETE FROM analyst.customers", "steward")).rejects.toThrow(/Only SELECT/);
    await expect(checkQuery(con, "SELECT 1; SELECT 2", "steward")).rejects.toThrow(/one statement/);
    await expect(checkQuery(con, "SELECT * FROM read_csv('/etc/passwd')", "steward")).rejects.toThrow(/not allowed/);
    await expect(checkQuery(con, "SELECT * FROM query('SELECT * FROM raw.crm_contacts')", "analyst")).rejects.toThrow(/not allowed/);
    await expect(checkQuery(con, "SELECT * FROM '/etc/passwd'", "steward")).rejects.toThrow(/files/);
  });
});
