/**
 * From a plan to its customers (ADR 0057). A campaign plan says how many people per country get the lever and
 * how many are held out at random. This picks exactly those people: everyone the lever may reach, put in an
 * order that only depends on the decision and the customer, with the first ones held out. The same decision
 * therefore gives the same groups on every screen and in every browser, and nobody can choose who is held out.
 */
import { activeDataset, countryCode, type DatasetConfig } from "../dataset/config";
import type { ProfileLite } from "../profile/types";
import type { Decision } from "./decisions";
import type { StrategyModel } from "./types";

export type Group = "reached" | "held_out";
type Person = Pick<ProfileLite, "id" | "country" | "emailConsent">;

/** FNV-1a with a final mix: spreads near-identical ids evenly. Not for security. */
function draw(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Does the lever need consent in this country? The same rule the options and the test design size with. */
function needsConsent(model: StrategyModel, leverId: string, country: string, ds: DatasetConfig): boolean {
  const lever = model.levers.find((l) => l.id === leverId);
  if (!lever) return true;
  return lever.sizing?.unit !== "pct" && !!lever.scope.constraintsByCountry[countryCode(country, ds) ?? country]?.consentRequired;
}

/** Customer id to group, for everyone in the plan. */
export function planAudience(rows: Person[], d: Pick<Decision, "id" | "plan">, model: StrategyModel, ds: DatasetConfig = activeDataset()): Map<string, Group> {
  const out = new Map<string, Group>();
  for (const a of d.plan.audience) {
    const consent = needsConsent(model, d.plan.leverId, a.country, ds);
    const order = rows
      .filter((r) => r.country === a.country && (!consent || r.emailConsent))
      .map((r) => ({ id: r.id, at: draw(`${d.id}|${r.id}`) }))
      .sort((x, y) => x.at - y.at || x.id.localeCompare(y.id));
    // The list can have changed since the plan was made: the share held out stays as planned.
    const size = a.reached + a.heldOut;
    const heldOut = order.length === size ? a.heldOut : Math.round(size ? (order.length * a.heldOut) / size : 0);
    order.forEach((r, i) => out.set(r.id, i < heldOut ? "held_out" : "reached"));
  }
  return out;
}
