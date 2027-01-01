/**
 * Writes the pipeline's layers into one DuckDB file. Runs at build time only, so the
 * deployed app opens the file read-only and never writes.
 */
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import type { PipelineOutput } from "../pipeline";
import { CONTRACTS } from "../quality/contracts";
import { createAgentLayer } from "./agent-layer";
import { describeWarehouse } from "./descriptions";
import { LAYERS, toSnake } from "./layers";

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function loadRows(con: DuckDBConnection, dir: string, table: string, rows: Record<string, unknown>[]) {
  const file = path.join(dir, `${table.replace(".", "__")}.ndjson`);
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n"));
  await con.run(`CREATE TABLE ${table} AS SELECT * FROM read_json(${q(file)}, format = 'newline_delimited', sample_size = -1, dateformat = '%Y-%m-%d')`);
}

const snakeRow = (r: object) => Object.fromEntries(Object.entries(r).map(([k, v]) => [toSnake(k), v]));

export async function buildWarehouse(r: PipelineOutput, file: string) {
  for (const f of [file, `${file}.wal`]) if (existsSync(f)) rmSync(f);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "kestrel-"));
  const db = await DuckDBInstance.create(file);
  const con = await db.connect();
  const w = r.warehouse;
  try {
    for (const l of LAYERS) {
      await con.run(`CREATE SCHEMA ${l.schema}`);
      await con.run(`COMMENT ON SCHEMA ${l.schema} IS ${q(l.description)}`).catch(() => undefined);
    }

    // raw: every extract as delivered
    for (const [table, rows] of Object.entries(w.raw)) {
      await loadRows(con, tmp, `raw.${table}`, rows as unknown as Record<string, unknown>[]);
      const contract = CONTRACTS.find((c) => c.table === table);
      if (contract) {
        await con.run(`COMMENT ON TABLE raw.${table} IS ${q(`${contract.system}: ${contract.description}`)}`);
      } else {
        await con.run(`COMMENT ON TABLE raw.${table} IS 'Email sends, opens, clicks, bounces and unsubscribes per subscriber. No data contract.'`);
      }
    }

    // staging: rows that passed the contracts, standardised identity records and the quarantine
    for (const [table, rows] of Object.entries(w.clean)) {
      await loadRows(con, tmp, `staging.${table}`, rows as unknown as Record<string, unknown>[]);
      await con.run(`COMMENT ON TABLE staging.${table} IS ${q(CONTRACTS.some((c) => c.table === table) ? `raw.${table} without the rows quarantined by a critical contract check.` : `Same rows as raw.${table}: it has no data contract, so nothing is quarantined.`)}`);
    }
    await loadRows(con, tmp, "staging.identity_records", w.records.map(snakeRow));
    await con.run(`COMMENT ON TABLE staging.identity_records IS 'One row per customer record in any source system, after standardisation (E.164 phones, NL/BE/DE postcodes, surname particles, call names).'`);
    await loadRows(con, tmp, "staging.quarantine", w.quarantine.map(snakeRow));
    await con.run(`COMMENT ON TABLE staging.quarantine IS 'Rows rejected by a critical contract check, with the check and the reason.'`);
    await loadRows(con, tmp, "staging.check_failures", w.failures.map(snakeRow));
    await con.run(`COMMENT ON TABLE staging.check_failures IS 'Every row that failed a contract check (critical or warning), for review. Joins to raw.<table> on its primary key.'`);

    // core: match pairs, lineage, golden profiles, orders linked to profiles
    const keys = w.records.map((x) => x.key);
    await loadRows(
      con,
      tmp,
      "core.match_pairs",
      w.pairs.map((p) => ({ record_a: keys[p.a], record_b: keys[p.b], match_weight: Math.round(p.weight * 100) / 100, blocking_rules: p.rules })),
    );
    await con.run(`COMMENT ON TABLE core.match_pairs IS 'Candidate pairs proposed by blocking, with the Fellegi-Sunter match weight. Pairs above the threshold are linked.'`);
    await loadRows(con, tmp, "core.record_lineage", r.profiles.flatMap((p) => p.records.map((x) => ({ record_key: x.key, source: x.source, profile_id: p.id }))));
    await con.run(`COMMENT ON TABLE core.record_lineage IS 'Which golden profile every source record was merged into.'`);
    await loadRows(
      con,
      tmp,
      "core.golden_profiles",
      r.profiles.map((p) => ({ id: p.id, name: p.name, segment: p.segment, country: p.country, city: p.city, household_id: p.householdId, doc: JSON.stringify(p) })),
    );
    await con.run(`ALTER TABLE core.golden_profiles ALTER doc TYPE JSON`);
    await con.run(`COMMENT ON TABLE core.golden_profiles IS 'Survived golden record per real person, with the full 360 profile as a JSON document.'`);
    await con.run(`
      CREATE TABLE core.orders AS
      SELECT o.*, l.profile_id
      FROM staging.shop_orders o
      LEFT JOIN core.record_lineage l ON l.record_key = 'shop:' || o.shop_customer_id`);
    await con.run(`COMMENT ON TABLE core.orders IS 'Orders that passed the contract checks, linked to the golden profile of the buyer.'`);

    // marts
    // the agent layer: profile summary, order facts and the role views over them
    await createAgentLayer(con, r.lite, r.orderFacts, r.weeklyFacts, { events: r.eventFacts });
    await con.run(`
      CREATE VIEW marts.segment_summary AS
      SELECT segment, count(*) AS customers, round(sum(revenue)) AS revenue_eur, round(avg(clv)) AS avg_clv_eur, round(avg(churn_risk), 3) AS avg_churn_risk
      FROM marts.profile_summary GROUP BY segment ORDER BY revenue_eur DESC`);
    await con.run(`
      CREATE VIEW marts.country_summary AS
      SELECT coalesce(country, 'Unknown') AS country, count(*) AS customers, round(sum(revenue)) AS revenue_eur, round(sum(revenue) / nullif(sum(fulfilled_orders), 0), 2) AS avg_order_value_eur, count(*) FILTER (WHERE email_consent) AS emailable
      FROM marts.profile_summary GROUP BY country ORDER BY revenue_eur DESC`);
    await con.run(`COMMENT ON TABLE marts.weekly_facts IS 'One row per Monday-start week, country and segment: placed orders, revenue, repeat orders, reactivation and average order value.'`);
    await loadRows(con, tmp, "marts.event_calendar", w.eventCalendar);
    await con.run(`COMMENT ON TABLE marts.event_calendar IS 'Known business events: campaigns, price changes and programme pauses. Describes what happened, not what it caused.'`);
    await loadRows(con, tmp, "marts.campaign_exposures", w.campaignExposures.map(snakeRow));
    await con.run(`COMMENT ON TABLE marts.campaign_exposures IS 'Who was sent the NL spring or DE autumn email campaign and who was held out at random, per golden profile. No personal data.'`);
    await loadRows(con, tmp, "marts.source_daily_volume", w.sourceDailyVolume.map(snakeRow));
    await con.run(`COMMENT ON TABLE marts.source_daily_volume IS 'Rows delivered per source table and day, including days with zero rows. A feed gap shows up here as a volume drop.'`);

    // answer key
    await loadRows(con, tmp, "answer_key.record_person", Object.entries(w.recordToPerson).map(([record_key, person_id]) => ({ record_key, person_id })));
    await con.run(`COMMENT ON TABLE answer_key.record_person IS 'Synthetic ground truth: the real person behind each source record.'`);
    await loadRows(con, tmp, "answer_key.causal_stories", w.causal.stories.map(snakeRow));
    await con.run(`COMMENT ON TABLE answer_key.causal_stories IS 'Planted causal stories and the noise-only control period. Used to score diagnosis, never by the agent.'`);
    await loadRows(con, tmp, "answer_key.campaign_holdout", w.causal.holdout.map(snakeRow));
    await con.run(`COMMENT ON TABLE answer_key.campaign_holdout IS 'Holdout assignment of the NL spring and DE autumn email campaigns, per true person.'`);
    await loadRows(con, tmp, "answer_key.withheld_orders", w.causal.withheldOrders as unknown as Record<string, unknown>[]);
    await con.run(`COMMENT ON TABLE answer_key.withheld_orders IS 'Shop orders that happened during the feed outage and never arrived in the extract.'`);
    if (w.causal.withheldRepeats.length) {
      await loadRows(con, tmp, "answer_key.withheld_repeats", w.causal.withheldRepeats as unknown as Record<string, unknown>[]);
      await con.run(`COMMENT ON TABLE answer_key.withheld_repeats IS 'Headroom story: German repeat orders that were never placed. Used to score headroom answers, never by the agent.'`);
    }

    // role views
    for (const role of ["analyst", "marketer", "steward"] as const) {
      await con.run(`CREATE VIEW ${role}.orders AS SELECT order_id, profile_id, order_date, channel, store_id, category, items, total_eur, discount_eur, status FROM core.orders`);
      await con.run(`CREATE VIEW ${role}.segment_summary AS SELECT * FROM marts.segment_summary`);
      await con.run(`CREATE VIEW ${role}.country_summary AS SELECT * FROM marts.country_summary`);
      await con.run(`CREATE VIEW ${role}.event_calendar AS SELECT * FROM marts.event_calendar`);
      await con.run(`CREATE VIEW ${role}.campaign_exposures AS SELECT * FROM marts.campaign_exposures`);
      await con.run(`CREATE VIEW ${role}.source_daily_volume AS SELECT * FROM marts.source_daily_volume`);
    }
    await con.run(`CREATE VIEW marketer.email_audience AS SELECT id, name, email, segment, city, country, nba_rule, nba FROM marketer.customers WHERE email_consent`);
    await con.run(`COMMENT ON VIEW marketer.email_audience IS 'consent_for_activation policy: only customers with provable email consent.'`);

    await describeWarehouse(con);

    await con.run("CHECKPOINT");
    const tables = (
      await con.runAndReadAll(`SELECT schema_name, table_name, estimated_size FROM duckdb_tables() WHERE database_name = current_database() ORDER BY 1, 2`)
    ).getRowObjectsJS();
    return tables.map((t) => ({ table: `${t.schema_name}.${t.table_name}`, rows: Number(t.estimated_size) }));
  } finally {
    con.closeSync();
    db.closeSync();
    rmSync(tmp, { recursive: true, force: true });
  }
}
