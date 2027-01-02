/** ADR 0057: a plan's customers, and who is held out. */
import { describe, expect, it } from "vitest";
import { runPipeline } from "@/lib/pipeline";
import { planAudience } from "@/lib/strategy/audience";
import type { CampaignPlan } from "@/lib/strategy/decisions";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

const { lite } = runPipeline();
const plan = (audience: CampaignPlan["audience"], leverId = "spring_email"): CampaignPlan => ({ leverId, label: "Seasonal email campaign", size: "1 contact a month", audience, holdoutPct: 25, metric: "repeat orders per customer", start: "2026-12-01", review: "2027-03-01", expected: { low: 0, point: 1, high: 2 } });
const reachable = (country: string) => lite.filter((p) => p.country === country && p.emailConsent);
const nl = reachable("Netherlands");
const be = reachable("Belgium");
const pooled = plan([
  { country: "Netherlands", reached: nl.length - 118, heldOut: 118 },
  { country: "Belgium", reached: be.length - 27, heldOut: 27 },
]);
const held = (m: Map<string, string>) => [...m].filter(([, g]) => g === "held_out").map(([id]) => id);

describe("the customers of a plan", () => {
  it("are everyone the lever may reach, split exactly as planned per country", () => {
    const m = planAudience(lite, { id: "D-1", plan: pooled }, DEFAULT_STRATEGY);
    expect([...m.keys()].sort()).toEqual([...nl, ...be].map((p) => p.id).sort());
    expect(held(m).filter((id) => nl.some((p) => p.id === id))).toHaveLength(118);
    expect(held(m).filter((id) => be.some((p) => p.id === id))).toHaveLength(27);
  });

  it("stay the same whatever the order of the list, and differ per decision", () => {
    const one = held(planAudience(lite, { id: "D-1", plan: pooled }, DEFAULT_STRATEGY)).sort();
    expect(held(planAudience([...lite].reverse(), { id: "D-1", plan: pooled }, DEFAULT_STRATEGY)).sort()).toEqual(one);
    const two = held(planAudience(lite, { id: "D-2", plan: pooled }, DEFAULT_STRATEGY));
    const overlap = two.filter((id) => one.includes(id)).length / two.length;
    expect(overlap).toBeGreaterThan(0.12);
    expect(overlap).toBeLessThan(0.4);
  });

  it("hold out people like the ones who get it, over many draws", () => {
    const clv = new Map(lite.map((p) => [p.id, p.clv]));
    const mean = (ids: string[]) => ids.reduce((s, id) => s + clv.get(id)!, 0) / ids.length;
    const every = mean([...nl, ...be].map((p) => p.id));
    const draws = Array.from({ length: 60 }, (_, i) => mean(held(planAudience(lite, { id: `D-2026120108${i}-spring_email`, plan: pooled }, DEFAULT_STRATEGY))));
    expect(Math.abs(draws.reduce((s, v) => s + v, 0) / draws.length / every - 1)).toBeLessThan(0.05);
  });

  it("keep the planned share when the customer list changed since", () => {
    const m = planAudience(lite, { id: "D-1", plan: plan([{ country: "Belgium", reached: 30, heldOut: 10 }]) }, DEFAULT_STRATEGY);
    expect(m.size).toBe(be.length);
    expect(held(m)).toHaveLength(Math.round(be.length / 4));
  });

  it("need consent for a contact, not for a price", () => {
    const m = planAudience(lite, { id: "D-1", plan: plan([{ country: "Belgium", reached: 1, heldOut: 1 }], "price_change") }, DEFAULT_STRATEGY);
    expect(m.size).toBe(lite.filter((p) => p.country === "Belgium").length);
    expect(planAudience(lite, { id: "D-1", plan: plan([{ country: "Belgium", reached: 1, heldOut: 1 }], "gone") }, DEFAULT_STRATEGY).size).toBe(be.length);
  });
});
