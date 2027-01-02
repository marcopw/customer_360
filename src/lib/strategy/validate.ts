/** Structural checks for a strategy model. The eval gate fails if the shipped default is invalid. */
import type { Role } from "../ontology/types";
import { validateMeasures } from "./measures";
import { activeDataset, countryCodes, type DatasetConfig } from "../dataset/config";
import type { StrategyModel } from "./types";

const ROLES: Role[] = ["analyst", "marketer", "steward"];

export function validateStrategy(model: StrategyModel, dataset: DatasetConfig = activeDataset()): string[] {
  const issues: string[] = [];
  const ids = new Set(model.nodes.map((n) => n.id));
  if (ids.size !== model.nodes.length) issues.push("duplicate tree node id");
  if (!ids.has(model.goal.nodeId)) issues.push(`goal ${model.goal.id} points at missing node ${model.goal.nodeId}`);
  if (model.goal.target.kind !== "relative" || !(model.goal.target.value > 0) || model.goal.target.baseline !== "same_weeks_prior_year") issues.push(`goal ${model.goal.id} target is not structured`);
  if (model.goal.target.value > 5) issues.push("the goal target is above 500%");
  if (!model.goal.label?.trim()) issues.push("the goal needs a name");
  if (!model.goal.owner?.trim()) issues.push("the goal needs an owner");
  if (!isDate(model.goal.date)) issues.push("the goal needs an end date");
  // Models saved before the goal had a start date stay valid; the screen asks for one.
  if (model.goal.startDate !== undefined) {
    if (!isDate(model.goal.startDate)) issues.push("the goal needs a start date");
    else if (isDate(model.goal.date) && model.goal.startDate >= model.goal.date) issues.push("the goal must end after it starts");
    else if (isDate(model.goal.date) && Date.parse(model.goal.date) - Date.parse(model.goal.startDate) > 366 * 86_400_000) issues.push("a goal runs for at most one year, so it never overlaps its own baseline");
  }

  issues.push(...validateMeasures(model.measures ?? []));
  const measureIds = new Set((model.measures ?? []).map((m) => m.id));
  const childOf = new Map<string, string>();
  for (const node of model.nodes) {
    if (node.binding && !measureIds.has(node.binding)) issues.push(`${node.id} binds unknown measure ${node.binding}`);
    if (node.driverOf && !ids.has(node.driverOf)) issues.push(`${node.id} drives missing node ${node.driverOf}`);
    if (node.driverOf && node.formula) issues.push(`${node.id} cannot be both a formula node and a driver`);
    if (!node.formula) continue;
    if (node.formula.op === "ratio") {
      if (node.binding) issues.push(`${node.id} ratio must be computed, not read from a rounded column`);
      if (node.formula.children.length !== 2) issues.push(`${node.id} ratio needs a numerator and a denominator`);
      for (const child of node.formula.children) if (!ids.has(child)) issues.push(`${node.id} ratio names missing node ${child}`);
      continue;
    }
    if (node.formula.children.length < 2) issues.push(`${node.id} formula needs at least two children`);
    for (const child of node.formula.children) {
      if (!ids.has(child)) issues.push(`${node.id} formula names missing child ${child}`);
      if (childOf.has(child)) issues.push(`${child} is a child of more than one formula`);
      childOf.set(child, node.id);
    }
  }

  const roots = model.nodes.filter((n) => !childOf.has(n.id) && !n.driverOf);
  if (roots.length !== 1) issues.push(`expected one root node, found ${roots.length}`);

  const visiting = new Set<string>();
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (visiting.has(id)) {
      issues.push(`cycle at ${id}`);
      return;
    }
    if (seen.has(id)) return;
    visiting.add(id);
    const node = model.nodes.find((n) => n.id === id);
    if (node?.formula?.op !== "ratio") for (const child of node?.formula?.children ?? []) walk(child);
    visiting.delete(id);
    seen.add(id);
  };
  for (const node of model.nodes) walk(node.id);

  for (const lever of model.levers) {
    if (!ids.has(lever.nodeId)) issues.push(`lever ${lever.id} points at missing node ${lever.nodeId}`);
    for (const side of lever.sideEffects ?? []) if (!ids.has(side.nodeId)) issues.push(`lever ${lever.id} side effect names missing node ${side.nodeId}`);
    if (lever.scope.countries.length === 0) issues.push(`lever ${lever.id} has no country in scope`);
    if (lever.cost) {
      const c = lever.cost;
      if (!sourced(c.source)) issues.push(`lever ${lever.id} cost needs a source and a date`);
      if (!(c.perContactEur >= 0) || !(c.fixedEurPerMonth >= 0)) issues.push(`lever ${lever.id} cost cannot be negative`);
      if (lever.sizing?.unit === "pct" && c.perContactEur > 0) issues.push(`lever ${lever.id} is a price lever: it has no cost per contact`);
    }
    for (const country of lever.scope.countries) {
      if (!countryCodes(dataset).includes(country)) issues.push(`lever ${lever.id} names unknown country ${country}`);
      if (!lever.scope.constraintsByCountry[country]) issues.push(`lever ${lever.id} has no constraints for ${country}`);
    }
    for (const role of [...lever.scope.roles.propose, ...lever.scope.roles.approve, ...(lever.scope.roles.simulate ?? [])]) {
      if (!ROLES.includes(role)) issues.push(`lever ${lever.id} names unknown role ${role}`);
    }
    if (lever.sizing) {
      if (!(lever.sizing.testedSize > 0)) issues.push(`lever ${lever.id} needs a positive tested size`);
      for (const country of lever.scope.countries) {
        const c = lever.scope.constraintsByCountry[country];
        if (c && lever.sizing.unit === "pct" && c.priceChangeCapPct <= 0) issues.push(`lever ${lever.id} is sized in percent but ${country} allows no price change`);
        if (c && lever.sizing.unit === "contacts_per_month" && c.maxContactsPerMonth <= 0) issues.push(`lever ${lever.id} is sized in contacts but ${country} allows none`);
      }
    }
    if (lever.scope.roles.propose.length === 0 || lever.scope.roles.approve.length === 0) issues.push(`lever ${lever.id} needs propose and approve roles`);
  }
  if (model.economics) {
    if (!sourced(model.economics.source)) issues.push("gross margin needs a source and a date");
    if (!(model.economics.grossMarginPct > 0 && model.economics.grossMarginPct <= 100)) issues.push("gross margin must be between 0% and 100%");
  }
  return issues;
}

/** A real calendar date in ISO form ("2027-02-30" is not one). */
const isDate = (d: string | undefined) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

/** A figure's source: a name and an ISO date, like benchmarks. */
const sourced = (s: { name?: string; date?: string } | undefined) => !!s?.name?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(s?.date ?? "");
