/**
 * Options memo (issue #41, slice 3.2). For a country and a role, it sizes every lever the role may
 * propose there over the next three months, takes off its cost, and gives each one of three verdicts:
 *
 * - Roll out: even the low end of the net value range pays for itself, on evidence that is not confounded.
 * - Test first: the low end does not pay but the central estimate does, and the country has enough
 *   customers for a test that can tell (80% power, 5% significance). Countries are pooled when one is too small.
 * - Don't do it: the central estimate does not pay, the evidence is confounded or missing, or no test could tell.
 *
 * Roll-outs rank by the low end, tests by the central estimate (Marco, 2026-12-28). The memo recommends
 * the first roll-out, else the first test, else nothing. See ADR 0032.
 */
import { activeDataset, countryCode } from "../dataset/config";
import type { Role } from "../ontology/types";
import {
  CONTACTS_PER_MONTH,
  DECISION_MONTHS,
  leverCostEur,
  PRICE_SIZE_PCT,
} from "../strategy/decision-key";
import { DEFAULT_HOLDOUT_PCT } from "../strategy/decisions";
import type { StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { resolvePeriod } from "./calendar";
import { simulateLever, type Simulation } from "./simulate";
import { confounded, designLeverTest } from "./test-design";
import type {
  AgentAnswer,
  AgentDb,
  OptionLine,
  Plan,
  TraceStep,
} from "./types";


const eur = (v: number) =>
  `${v < 0 ? "−" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("nl-NL")}`;

/** Contribution (revenue less goods cost) of a simulated change: euro nodes are price, the rest volume. */
function contribution(
  sim: Simulation,
  marginPct: number,
  model: StrategyModel,
  pick: (n: Simulation["nodes"][number]) => number,
): number {
  const m = marginPct / 100;
  let a = 1;
  let v = 1;
  for (const n of sim.nodes) {
    const unit = model.nodes.find((x) => x.id === n.nodeId)?.unit;
    if (unit === "eur") a *= 1 + pick(n);
    else v *= 1 + pick(n);
  }
  const da = a - 1;
  const dv = v - 1;
  return sim.goal * ((1 + da) * (1 + dv) - 1) - (1 - m) * sim.goal * dv;
}

function contributionRange(
  sim: Simulation,
  marginPct: number,
  model: StrategyModel,
) {
  let lo = Infinity;
  let hi = -Infinity;
  const k = sim.nodes.length;
  for (let mask = 0; mask < 1 << k; mask++) {
    const c = contribution(sim, marginPct, model, (n) =>
      mask & (1 << sim.nodes.indexOf(n)) ? n.high : n.low,
    );
    lo = Math.min(lo, c);
    hi = Math.max(hi, c);
  }
  if (!k) lo = hi = 0;
  return {
    low: lo,
    high: hi,
    point: contribution(sim, marginPct, model, (n) => n.point),
  };
}

/** The memo's lines, ranked: roll-outs by low end, then tests by central estimate, then the rest. */
export async function optionsFor(
  db: AgentDb,
  role: Role,
  country: string,
  trace: TraceStep[],
  model: StrategyModel = DEFAULT_STRATEGY,
  /** Whose options these are: the role that may propose them. Left out, the role that reads the data. */
  proposer: Role = role,
): Promise<
  | { lines: OptionLine[]; notYours: string[] }
  | { status: "abstained"; text: string }
> {
  const margin = model.economics?.grossMarginPct;
  if (margin === undefined)
    return {
      status: "abstained",
      text: "The strategy model has no gross margin, so I can't tell whether an option pays for itself. Add economics.grossMarginPct.",
    };
  const code = countryCode(country, activeDataset()) ?? country;
  const inScope = model.levers.filter((l) => l.scope.countries.includes(code));
  const mine = inScope.filter((l) => l.scope.roles.propose.includes(proposer));
  const notYours = inScope
    .filter((l) => !l.scope.roles.propose.includes(proposer))
    .map((l) => l.label);
  const period = resolvePeriod("last 90 days")!;
  const lines: OptionLine[] = [];
  for (const lever of mine) {
    if (!lever.sizing || !lever.cost) {
      lines.push({
        leverId: lever.id,
        label: lever.label,
        verdict: "dont",
        reason: `${lever.label} has no ${lever.sizing ? "cost" : "sizing"} in the strategy model, so it can't be weighed.`,
      });
      continue;
    }
    const cap = lever.scope.constraintsByCountry[code];
    const size =
      lever.sizing.unit === "pct"
        ? Math.min(PRICE_SIZE_PCT, cap?.priceChangeCapPct ?? PRICE_SIZE_PCT)
        : Math.min(
            CONTACTS_PER_MONTH,
            cap?.maxContactsPerMonth ?? CONTACTS_PER_MONTH,
          );
    const bad = await confounded(db, role, lever, trace);
    const clean = (lever.eventIds ?? []).filter((id) => !bad.has(id));
    const plan: Plan = {
      intent: "simulate",
      segments: [],
      filters: [],
      fields: [],
      purpose: "analysis",
      lever: lever.id,
      size,
      country,
      period: { from: period.from, to: period.to, label: period.label },
    };
    const sizeText =
      lever.sizing.unit === "pct"
        ? `a ${size}% rise`
        : `${size} contact${size === 1 ? "" : "s"} a month`;
    if (!clean.length) {
      lines.push({
        leverId: lever.id,
        label: lever.label,
        size: sizeText,
        verdict: "dont",
        reason: `No evidence that is not confounded: ${[...bad.values()].join("; ") || "it has no past use"}. Its effect can't be told apart, so a test would be the first real evidence.`,
        confounded: [...bad.values()],
      });
      continue;
    }
    const sim = await simulateLever(db, role, plan, trace, {
      ...model,
      levers: model.levers.map((l) =>
        l.id === lever.id ? { ...l, eventIds: clean } : l,
      ),
    });
    // A measured campaign from the evidence library that this estimate now rests on (slice 4.4).
    const learned = "status" in sim ? undefined : sim.evidence.find((e) => e.fromLibrary && e.method === "holdout");
    if ("status" in sim) {
      lines.push({
        leverId: lever.id,
        label: lever.label,
        size: sizeText,
        verdict: "dont",
        reason: sim.text,
      });
      continue;
    }
    const c = contributionRange(sim, margin, model);
    const cost = leverCostEur(lever, sim.reach, DECISION_MONTHS);
    const net = {
      low: c.low - cost,
      point: c.point - cost,
      high: c.high - cost,
    };
    const base = {
      leverId: lever.id,
      label: lever.label,
      size: sizeText,
      sizeValue: size,
      grade: sim.grade,
      revenue: { low: sim.low, point: sim.point, high: sim.high },
      cost,
      net,
      reach: sim.reach,
      confounded: [...bad.values()],
    };
    if (net.low > 0) {
      // Below Tested, a roll-out keeps a random holdout so it is measured (critic rule, ADR 0034).
      const t = sim.grade === "Tested" ? null : await designLeverTest(db, role, lever, country, trace, model, proposer);
      // When no test can tell an effect this size, the roll-out still keeps the default holdout on its
      // reach, as its campaign plan does (ADR 0035): the low end pays, so the test is not needed to decide.
      const standing = (n: number) => Math.round((n * DEFAULT_HOLDOUT_PCT) / 100);
      const n = sim.reach || (t && t.status === "answered" ? t.treated + t.holdout : 0);
      const test =
        t && t.status === "answered"
          ? t.feasible
            ? { feasible: true, holdoutPct: t.holdoutPct, treated: t.treated, holdout: t.holdout, countries: t.countries, months: t.months, metric: t.metric, detectable: t.detectable, expected: t.expected, unit: t.unit }
            : { feasible: false, holdoutPct: DEFAULT_HOLDOUT_PCT, treated: n - standing(n), holdout: standing(n), countries: [country], months: DECISION_MONTHS, metric: t.metric, detectable: t.detectable, expected: t.expected, unit: t.unit }
          : undefined;
      lines.push({
        ...base,
        verdict: "roll_out",
        ...(test ? { test } : {}),
        reason: `Even the low end, ${eur(net.low)} after its cost of ${eur(cost)}, pays.${
          test?.feasible
            ? ` The evidence is ${sim.grade}, so keep ${test.holdoutPct}% of customers as a random holdout for ${test.months} month${test.months === 1 ? "" : "s"} to measure it.`
            : test
              ? ` The evidence is ${sim.grade} and no test can tell an effect this size, so keep a ${test.holdoutPct}% random holdout to go on measuring it.`
              : ""
        }`,
      });
      continue;
    }
    if (net.point <= 0) {
      lines.push({
        ...base,
        verdict: "dont",
        reason: `Even the central estimate, ${eur(net.point)} after its cost of ${eur(cost)}, does not pay.${learned ? ` It rests on its own test here: the ${learned.eventName} was measured against a random holdout and showed no effect worth its cost.` : ""}`,
      });
      continue;
    }
    const t = await designLeverTest(db, role, lever, country, trace, model, proposer);
    if (t.status !== "answered") {
      lines.push({ ...base, verdict: "dont", reason: `The central estimate pays (${eur(net.point)}), but there is no test to run: ${t.text}` });
      continue;
    }
    const test = { feasible: t.feasible, holdoutPct: t.holdoutPct, treated: t.treated, holdout: t.holdout, countries: t.countries, months: t.months, metric: t.metric, detectable: t.detectable, expected: t.expected, unit: t.unit, ...(t.alone ? { alone: t.alone } : {}) };
    if (!t.feasible) {
      lines.push({ ...base, verdict: "dont", test, reason: `The central estimate pays (${eur(net.point)}), but no test could tell its effect from zero. ${t.reason}` });
      continue;
    }
    const pooled = t.countries.length > 1 ? ` together with ${t.countries.slice(1).map((c) => activeDataset().countries.find((x) => x.name === c)?.inSentence ?? c).join(" and ")}` : "";
    lines.push({
      ...base,
      verdict: "test_first",
      test,
      reason: `The low end (${eur(net.low)}) does not pay but the central estimate (${eur(net.point)}) does. Test it${pooled} for ${t.months} month${t.months === 1 ? "" : "s"}, holding out ${t.holdoutPct}% of customers, on ${t.metric}.`,
    });
  }
  const order = { roll_out: 0, test_first: 1, dont: 2 } as const;
  lines.sort(
    (a, b) =>
      order[a.verdict] - order[b.verdict] ||
      (a.verdict === "roll_out"
        ? (b.net?.low ?? 0) - (a.net?.low ?? 0)
        : (b.net?.point ?? -Infinity) - (a.net?.point ?? -Infinity)),
  );
  return { lines, notYours };
}

const VERDICT_WORDS = {
  roll_out: "Roll out",
  test_first: "Test first",
  dont: "Don't do it",
} as const;

export async function runOptions(
  db: AgentDb,
  role: Role,
  plan: Plan,
  trace: TraceStep[],
  model: StrategyModel = DEFAULT_STRATEGY,
  proposer: Role = role,
): Promise<
  Pick<
    AgentAnswer,
    "status" | "text" | "label" | "value" | "unit" | "options" | "keyFindings"
  >
> {
  const country = plan.country!;
  const r = await optionsFor(db, role, country, trace, model, proposer);
  if ("status" in r) return r;
  const { lines, notYours } = r;
  const where = `in ${activeDataset().countries.find((c) => c.name === country)?.inSentence ?? country}`;
  if (!lines.length)
    return {
      status: "abstained",
      text: `As ${proposer} you may not propose any lever ${where}${notYours.length ? ` (${notYours.join(", ")} are for other roles)` : ""}, so there is nothing to weigh.`,
    };
  const top = lines[0];
  const pick = top.verdict === "dont" ? null : top;
  trace.push({
    step: "Options",
    detail: lines
      .map(
        (l) =>
          `${l.leverId}: ${l.verdict}${l.net ? ` net ${Math.round(l.net.low)} / ${Math.round(l.net.point)} / ${Math.round(l.net.high)}` : ""}`,
      )
      .join("; "),
  });
  const head = pick
    ? `Recommendation ${where} for the next ${DECISION_MONTHS} months: ${pick.verdict === "roll_out" ? "roll out" : "test"} ${pick.label.toLowerCase()} (${pick.size}).`
    : `Recommendation ${where} for the next ${DECISION_MONTHS} months: none of the levers you may propose pays on the evidence there is.`;
  const body = lines
    .slice(0, 3)
    .map(
      (l) =>
        `${VERDICT_WORDS[l.verdict]}: ${l.label}${l.net ? `, net ${eur(l.net.low)} to ${eur(l.net.high)} (central ${eur(l.net.point)}, ${l.grade})` : ""}. ${l.reason}`,
    );
  const more =
    lines.length > 3
      ? ` ${lines.length - 3} more option${lines.length - 3 === 1 ? "" : "s"} do not pay.`
      : "";
  const others = notYours.length
    ? ` Not yours to propose: ${notYours.join(", ")}.`
    : "";
  const text = `${head} ${body.join(" ")}${more}${others} Net value is contribution at the model's ${model.economics!.grossMarginPct}% gross margin less the lever's cost; ranges come from past uses and are estimates, not forecasts.`;
  return {
    status: "answered",
    label: pick?.label ?? "no option",
    value: pick?.net ? Math.round(pick.net.point) : undefined,
    unit: "eur",
    options: lines,
    text,
  };
}
