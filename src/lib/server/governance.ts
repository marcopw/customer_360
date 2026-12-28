import "server-only";
import { maskValue } from "../agent/executor";
import type { Ontology, Role } from "../ontology/types";
import { DEFAULT_ONTOLOGY } from "../ontology/versions";
import type { Profile, ProfileLite } from "../profile/types";
import { modelIssues } from "../strategy/drafts";
import type { StrategyModel } from "../strategy/types";

const ROLES: Role[] = ["analyst", "marketer", "steward"];
export const parseRole = (r: unknown): Role => (ROLES.includes(r as Role) ? (r as Role) : "analyst");

/** Accepts an ontology posted by the browser (edited in the studio). Shape-checked and size-limited. */
export function parseOntology(raw: unknown): Ontology {
  if (!raw || typeof raw !== "object") return DEFAULT_ONTOLOGY;
  const o = raw as Ontology;
  const arrays = ["classes", "properties", "relations", "metrics", "segments", "rankings", "policies"] as const;
  if (!arrays.every((k) => Array.isArray(o[k]))) throw new Error("Invalid ontology: missing element lists");
  if (JSON.stringify(o).length > 300_000) throw new Error("Ontology too large");
  return o;
}

/**
 * Accepts a strategy model posted by the browser: the visitor's Studio-approved version (ADR 0029).
 * Nothing sent is stored. It must pass the same checks as a Studio save, which allow only known
 * columns and flags in measures, so a posted model cannot change the SQL beyond the shipped grammar.
 * Absent, the shipped model is used.
 */
export function parseStrategy(raw: unknown): StrategyModel | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (JSON.stringify(raw).length > 200_000) throw new Error("Strategy model too large");
  const issues = modelIssues(raw as StrategyModel);
  if (issues.length) throw new Error(`Invalid strategy model: ${issues.slice(0, 3).join("; ")}`);
  return raw as StrategyModel;
}

export const masksFor = (o: Ontology, role: Role) => o.policies.some((p) => p.kind === "mask_pii" && p.roles.includes(role));

export function maskProfile(p: Profile, o: Ontology, role: Role): Profile & { masked: boolean } {
  if (!masksFor(o, role)) return { ...p, masked: false };
  const id = structuredClone(p.identity);
  id.firstName.value = id.firstName.value ? `${id.firstName.value[0]}.` : null;
  id.lastName.value = id.lastName.value ? `${id.lastName.value[0]}•••` : null;
  id.email.value = id.email.value ? maskValue("email", id.email.value) : null;
  id.phone.value = id.phone.value ? maskValue("phone", id.phone.value) : null;
  id.street.value = id.street.value ? "•• ••••••" : null;
  id.postcode.value = id.postcode.value ? maskValue("postcode", id.postcode.value) : null;
  id.dob.value = id.dob.value ? "••••-••-••" : null;
  return { ...p, name: maskValue("name", p.name), identity: id, age: null, masked: true };
}

export function maskLite(p: ProfileLite, masked: boolean): ProfileLite {
  if (!masked) return p;
  return { ...p, name: maskValue("name", p.name), email: p.email ? maskValue("email", p.email) : null, phone: p.phone ? maskValue("phone", p.phone) : null, postcode: p.postcode ? maskValue("postcode", p.postcode) : null, age: null };
}
