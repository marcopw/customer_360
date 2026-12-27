/**
 * Writes examples/alder: a second synthetic dataset for the importer (issue #30, slice 2.0b).
 * Alder Bikes is fictional. Its files use their own column names, semicolons, decimal commas
 * and DD/MM/YYYY dates, so the import has to go through the column mapping. One planted story:
 * a price rise in Austria from 1 June 2026 lifts average order value by about a fifth.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { Rng } from "../src/lib/data/random";

const OUT = path.join(process.cwd(), "examples", "alder");
const rng = new Rng(20261227);
const MARKETS = [
  { code: "FI", name: "Suomi", customers: 900, aov: 140 },
  { code: "IE", name: "Ireland", customers: 650, aov: 120 },
  { code: "AT", name: "Österreich", customers: 600, aov: 160 },
];
const START = Date.parse("2024-09-02T00:00:00Z");
const END = Date.parse("2026-11-30T00:00:00Z");
const PRICE_FROM = "2026-06-01";
const DAY = 86_400_000;
const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
};
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const money = (x: number) => x.toFixed(2).replace(".", ",");

const lines = ["OrderNo;ClientRef;Placed;Market;AmountExVat;State;Tier;Channel"];
let n = 0;
for (const m of MARKETS) {
  for (let c = 0; c < m.customers; c++) {
    const id = `${m.code}-${String(c + 1).padStart(5, "0")}`;
    const tier = rng.chance(0.2) ? "Gold" : rng.chance(0.5) ? "Silver" : "Bronze";
    const perYear = tier === "Gold" ? 6 : tier === "Silver" ? 3 : 1.5;
    const joined = rng.chance(0.6) ? START : START + rng.int(0, Math.floor((END - START) / DAY) - 30) * DAY;
    for (let t = joined; t <= END; ) {
      t += Math.max(1, Math.round((-Math.log(1 - rng.next()) * 365) / perYear)) * DAY;
      if (t > END) break;
      const lift = m.code === "AT" && iso(t) >= PRICE_FROM ? 1.2 : 1;
      const amount = Math.max(9, rng.normal(m.aov, m.aov * 0.35)) * lift;
      const state = rng.chance(0.05) ? "Peruttu" : rng.chance(0.04) ? "Palautettu" : "Toimitettu";
      lines.push([`A${String(++n).padStart(6, "0")}`, id, fmtDate(t), m.name, money(amount), state, tier, rng.chance(0.7) ? "web" : "app"].join(";"));
    }
  }
}
writeFileSync(path.join(OUT, "orders.csv"), lines.join("\n") + "\n");
writeFileSync(
  path.join(OUT, "events.csv"),
  ["Id;Title;Type;MarketCode;From;Until", "EV-AT-PRICE;Austria price rise;price_change;AT;01/06/2026;01/06/2026", "EV-SPRING-25;Spring newsletter;campaign;;14/04/2025;14/04/2025", "EV-FI-WINTER;Finland winter sale;campaign;FI;02/12/2024;15/12/2024"].join("\n") + "\n",
);
console.log(`orders.csv: ${n} orders`);
