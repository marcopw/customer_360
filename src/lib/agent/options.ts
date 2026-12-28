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
import { activeDataset, countryCode, countryName } from "../dataset/config";
import type { Role } from "../ontology/types";
import {
  CONTACTS_PER_MONTH,
  DECISION_MONTHS,
  leverCostEur,
  PRICE_SIZE_PCT,
} from "../strategy/decision-key";
import type { Lever, StrategyModel } from "../strategy/types";
import { DEFAULT_STRATEGY } from "../strategy/versions";
import { resolvePeriod } from "./calendar";
import { compileCalendar } from "./refute-sql";
import { simulateLever, type Simulation } from "./simulate";
import type {
  AgentAnswer,
  AgentDb,
  OptionLine,
  Plan,
  TraceStep,
} from "./types";

/** z for 5% two-sided significance plus z for 80% power. */
const Z = 1.96 + 0.84;
/** Holdout shares tried, smallest first: 10% by default, raised until the test can tell. */
const HOLDOUT_STEPS = [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5];
/** Each arm needs at least this many customers (the minimum group size policy). */
export const MIN_ARM = 5;

const eur = (v: number) =>
  `${v < 0 ? "−" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("nl-NL")}`;

export interface TestDesign {
  feasible: boolean;
  holdoutPct: number;
  treated: number;
  holdout: number;
  countries: string[];
  /** Smallest change in net revenue per customer over the horizon that the test could tell from zero. */
  detectableEur: number;
  /** The central estimate per customer the test has to tell from zero. */
  expectedEur: number;
}

interface Population {
  country: string;
  n: number;
  mean: number;
  variance: number;
}

/** Customers a lever reaches in a country, with the spread of their net revenue over the base period. */
async function population(
  db: AgentDb,
  role: Role,
  lever: Lever,
  country: string,
  from: string,
  to: string,
  trace: TraceStep[],
): Promise<Population> {
  const code = countryCode(country, activeDataset()) ?? country;
  const consent =
    lever.sizing?.unit !== "pct" &&
    lever.scope.constraintsByCountry[code]?.consentRequired;
  const sql = `SELECT count(*) AS n, coalesce(avg(rev), 0) AS mean, coalesce(var_samp(rev), 0) AS variance FROM (SELECT c.id, coalesce(sum(o.net_eur) FILTER (WHERE o.is_fulfilled = 1), 0) AS rev FROM ${role}.customers c LEFT JOIN ${role}.order_facts o ON o.profile_id = c.id AND o.order_date >= $from AND o.order_date <= $to WHERE c.country = $country${consent ? " AND c.email_consent" : ""} GROUP BY c.id)`;
  trace.push({ step: "SQL", detail: sql });
  const r = (await db.query(sql, { from, to, country }, role))[0] ?? {};
  return {
    country,
    n: Number(r.n ?? 0),
    mean: Number(r.mean ?? 0),
    variance: Number(r.variance ?? 0),
  };
}

/** Smallest holdout share at which a test of this size tells the expected change from zero; null when none can. */
function sizeTest(
  pop: { n: number; variance: number },
  expectedEur: number,
): {
  share: number;
  treated: number;
  holdout: number;
  detectable: number;
} | null {
  let last = null;
  for (const share of HOLDOUT_STEPS) {
    const holdout = Math.round(pop.n * share);
    const treated = pop.n - holdout;
    if (holdout < MIN_ARM || treated < MIN_ARM) continue;
    const detectable =
      Z * Math.sqrt(pop.variance * (1 / treated + 1 / holdout));
    last = { share, treated, holdout, detectable };
    if (detectable <= expectedEur) return last;
  }
  return last && last.detectable <= expectedEur ? last : null;
}

/**
 * A randomised test of the lever: a holdout of customers who are left out, read on net revenue per
 * customer over the horizon. When the country is too small, the countries where the role may also
 * propose the lever are pooled in, largest first.
 */
export async function designTest(
  db: AgentDb,
  role: Role,
  lever: Lever,
  country: string,
  centralEur: number,
  reach: number,
  trace: TraceStep[],
): Promise<TestDesign> {
  const period = resolvePeriod("last 90 days")!;
  const own = await population(
    db,
    role,
    lever,
    country,
    period.from,
    period.to,
    trace,
  );
  const perCustomer = centralEur / Math.max(1, reach || own.n);
  const others = lever.scope.countries
    .map((c) => countryName(c))
    .filter(
      (c): c is string =>
        Boolean(c) && c !== country && lever.scope.roles.propose.includes(role),
    );
  const extra: Population[] = [];
  for (const c of others)
    extra.push(
      await population(db, role, lever, c, period.from, period.to, trace),
    );
  extra.sort((a, b) => b.n - a.n);
  for (let i = 0; i <= extra.length; i++) {
    const pool = [own, ...extra.slice(0, i)];
    const n = pool.reduce((s, p) => s + p.n, 0);
    // Pooled variance: within-country spread plus the spread of the country means.
    const mean = pool.reduce((s, p) => s + p.n * p.mean, 0) / Math.max(1, n);
    const variance =
      pool.reduce(
        (s, p) => s + (p.n - 1) * p.variance + p.n * (p.mean - mean) ** 2,
        0,
      ) / Math.max(1, n - 1);
    const sized = sizeTest({ n, variance }, perCustomer);
    if (sized)
      return {
        feasible: true,
        holdoutPct: Math.round(sized.share * 100),
        treated: sized.treated,
        holdout: sized.holdout,
        countries: pool.map((p) => p.country),
        detectableEur: sized.detectable,
        expectedEur: perCustomer,
      };
    if (i === extra.length) {
      // Half held out is the most a test can do: say what it could have seen.
      const holdout = Math.round(n / 2);
      const detectable =
        Z * Math.sqrt(variance * (1 / (n - holdout) + 1 / holdout));
      return {
        feasible: false,
        holdoutPct: 50,
        treated: n - holdout,
        holdout,
        countries: pool.map((p) => p.country),
        detectableEur: detectable,
        expectedEur: perCustomer,
      };
    }
  }
  throw new Error("unreachable");
}

/** Past uses of a lever whose read window overlaps another event in the same country: their effect can't be told apart. */
async function confounded(
  db: AgentDb,
  role: Role,
  lever: Lever,
  trace: TraceStep[],
): Promise<Map<string, string>> {
  const cal = compileCalendar(role);
  trace.push({ step: "SQL", detail: cal.sql });
  const events = (await db.query(cal.sql, cal.params, role)).map((e) => ({
    id: String(e.event_id),
    name: String(e.name),
    country: e.country ? String(e.country) : null,
    start: String(e.start_date).slice(0, 10),
    end: String(e.end_date).slice(0, 10),
  }));
  const own = new Set(lever.eventIds ?? []);
  const out = new Map<string, string>();
  for (const id of lever.eventIds ?? []) {
    const e = events.find((x) => x.id === id);
    if (!e?.country) continue;
    const clash = events.find(
      (x) =>
        !own.has(x.id) &&
        x.country === e.country &&
        x.start <= e.end &&
        x.end >= e.start,
    );
    if (clash)
      out.set(
        id,
        `${e.name} (${e.start} to ${e.end}) overlapped ${clash.name} (${clash.start} to ${clash.end}) in the same country`,
      );
  }
  return out;
}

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
  const mine = inScope.filter((l) => l.scope.roles.propose.includes(role));
  const notYours = inScope
    .filter((l) => !l.scope.roles.propose.includes(role))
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
      grade: sim.grade,
      revenue: { low: sim.low, point: sim.point, high: sim.high },
      cost,
      net,
      reach: sim.reach,
      confounded: [...bad.values()],
    };
    if (net.low > 0) {
      lines.push({
        ...base,
        verdict: "roll_out",
        reason: `Even the low end, ${eur(net.low)} after its cost of ${eur(cost)}, pays.`,
      });
      continue;
    }
    if (net.point <= 0) {
      lines.push({
        ...base,
        verdict: "dont",
        reason: `Even the central estimate, ${eur(net.point)} after its cost of ${eur(cost)}, does not pay.`,
      });
      continue;
    }
    const test = await designTest(
      db,
      role,
      lever,
      country,
      c.point / (margin / 100),
      sim.reach,
      trace,
    );
    if (!test.feasible) {
      lines.push({
        ...base,
        verdict: "dont",
        test,
        reason: `The central estimate pays (${eur(net.point)}), but no test could tell: even pooling ${test.countries.join(", ")} and holding out half the customers, it would only see a change of ${eur(test.detectableEur)} per customer, against ${eur(test.expectedEur)} expected.`,
      });
      continue;
    }
    const pooled =
      test.countries.length > 1
        ? ` together with ${test.countries.slice(1).join(" and ")}`
        : "";
    lines.push({
      ...base,
      verdict: "test_first",
      test,
      reason: `The low end (${eur(net.low)}) does not pay but the central estimate (${eur(net.point)}) does. Test it${pooled}: hold out ${test.holdoutPct}% (${test.holdout.toLocaleString("nl-NL")} customers held out, ${test.treated.toLocaleString("nl-NL")} reached${pooled ? " across the pooled countries" : ""}) for ${DECISION_MONTHS} months and read net revenue per customer.`,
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
): Promise<
  Pick<
    AgentAnswer,
    "status" | "text" | "label" | "value" | "unit" | "options" | "keyFindings"
  >
> {
  const country = plan.country!;
  const r = await optionsFor(db, role, country, trace, model);
  if ("status" in r) return r;
  const { lines, notYours } = r;
  const where = `in ${activeDataset().countries.find((c) => c.name === country)?.inSentence ?? country}`;
  if (!lines.length)
    return {
      status: "abstained",
      text: `As ${role} you may not propose any lever ${where}${notYours.length ? ` (${notYours.join(", ")} are for other roles)` : ""}, so there is nothing to weigh.`,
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
