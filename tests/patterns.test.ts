import { beforeAll, describe, expect, it } from "vitest";
import { CAMPAIGNS } from "@/lib/data/reference";
import { checkPatterns } from "@/lib/evals/patterns";
import { runPipeline, type PipelineOutput } from "@/lib/pipeline";

let r: PipelineOutput;
beforeAll(() => {
  r = runPipeline();
}, 60_000);

describe("behaviour in the data", () => {
  it("keeps every planted pattern big enough to find", () => {
    expect(checkPatterns(r).filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
  });

  it("notices when a pattern is gone", () => {
    const even = r.orderFacts.map((o, i) => ({ ...o, category: ["tents", "sleep", "cycling", "jackets", "climbing"][i % 5] }));
    const gone = checkPatterns({ ...r, orderFacts: even }).filter((c) => !c.ok).map((c) => c.id);
    expect(gone).toEqual(expect.arrayContaining(["cycling-cities", "climbing-bavaria", "tents-season", "taste", "tent-then-sleep"]));
  });

  it("sends a campaign only to the countries it is for", () => {
    const { clean, recordToPerson } = r.warehouse;
    const country = new Map(clean.shop_customers.map((c) => [recordToPerson[`shop:${c.shop_customer_id}`], c.ship_country]));
    for (const c of CAMPAIGNS.filter((x) => x.countries)) {
      const to = new Set(clean.email_events.filter((e) => e.campaign_id === c.id).map((e) => country.get(recordToPerson[`esp:${e.subscriber_id}`])).filter(Boolean));
      expect([...to].filter((x) => !c.countries!.includes(x as "NL")), c.id).toEqual([]);
    }
  });

  it("records opens for the two campaigns with a holdout, and none for people held out", () => {
    const { clean, recordToPerson, causal } = r.warehouse;
    for (const id of causal.campaigns.map((c) => c.id)) {
      const rows = clean.email_events.filter((e) => e.campaign_id === id);
      expect(rows.some((e) => e.type === "open"), id).toBe(true);
      const held = new Set(causal.holdout.filter((h) => h.campaignId === id && h.holdout).map((h) => h.personId));
      expect(rows.filter((e) => held.has(recordToPerson[`esp:${e.subscriber_id}`]))).toEqual([]);
    }
  });

  it("numbers orders in the order they came in", () => {
    const real = r.warehouse.raw.shop_orders.filter((o) => o.order_date < "2027").sort((a, b) => a.order_id.localeCompare(b.order_id));
    expect(real.every((o, i) => i === 0 || o.order_date >= real[i - 1].order_date)).toBe(true);
  });
});
