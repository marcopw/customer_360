"use client";

/**
 * Scorecard (ADR 0055): the goal over its own period, the drivers behind it and what needs attention.
 * The status comes from the forecast range (ADR 0056), and a goal at risk asks for a decision.
 */
import clsx from "clsx";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { eur, num, pct } from "@/lib/money";
import type { Incident } from "@/lib/quality/monitor";
import { APPROVER_ROLES } from "@/lib/strategy/drafts";
import type { ForecastStatus, GoalForecast } from "@/lib/strategy/forecast";
import { acceptGap, type GoalReview, loadReviews, reviewFor } from "@/lib/strategy/goal-review";
import type { GoalScope, GoalView } from "@/lib/strategy/goal";
import type { LeverView, TreeArtifact, TreeBox } from "@/lib/strategy/tree";
import { goalPctLabel, type StrategyModel } from "@/lib/strategy/types";
import { useApp } from "./providers";
import { IncidentNote, LINK, Loading, ModelBadges } from "./strategy-parts";
import { Badge, Card, Meter, PageHeader } from "./ui";
import { useStrategy } from "./use-strategy";

const GoalForecastChart = dynamic(() => import("./viz/goal-forecast").then((m) => m.GoalForecastChart), { ssr: false, loading: () => <div className="h-80" /> });

const STATUS: Record<ForecastStatus, { label: string; tone: "good" | "warn" | "bad"; why: string }> = {
  on_track: { label: "On track", tone: "good", why: "the whole range clears the goal" },
  at_risk: { label: "At risk", tone: "warn", why: "the goal falls inside the range" },
  off_track: { label: "Off track", tone: "bad", why: "the whole range falls short of the goal" },
};
const WEEKS = 13;
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fmt = (unit: TreeBox["unit"], v: number) => (unit === "eur" ? (Math.abs(v) >= 10000 ? eur(v) : eur(v, 2)) : unit === "ratio" ? num(v, 2) : num(v, 0));
const whole = (unit: TreeBox["unit"], v: number) => (unit === "eur" ? eur(v) : num(v, 0));
const signed = (v: number | null) => (v === null ? "–" : `${v >= 0 ? "+" : "−"}${pct(Math.abs(v), 0)}`);

export function goalHeadline(g: GoalView): string {
  const all = g.scopes[0];
  if (g.status === "no_period") return "The goal needs a start date";
  if (g.status === "no_baseline" || !all) return "No baseline for this goal yet";
  const end = g.forecast && new Date(`${g.end}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  if (g.forecast) return g.forecast.status === "on_track" ? `On track for ${end}` : g.forecast.status === "off_track" ? `Off track for ${end}` : `Too close to call for ${end}`;
  if (g.status === "not_started") return `The goal starts on ${day(g.start!).replace(/ \d{4}$/, "")}`;
  if (g.status === "ended") return all.actual >= all.target ? "Goal reached" : "Goal missed";
  return all.actual >= all.targetToDate ? "Ahead of the goal so far" : "Behind the goal so far";
}

export function Scorecard({ shipped, shippedModel, incidents }: { shipped: TreeArtifact; shippedModel: StrategyModel; incidents: Incident[] }) {
  const s = useStrategy(shipped, shippedModel);
  const [scope, setScope] = useState("All");
  if (!s.ready) return <Loading label="Reading your strategy model" />;
  const g = s.tree.goal;
  const snap = s.tree.snapshots.find((x) => x.scope === scope && x.weeks === WEEKS && x.compare === "last_year")!;
  const root = snap.boxes.find((b) => b.kind === "outcome")!;
  const atRisk = g.forecast !== null && g.forecast !== undefined && g.forecast.status !== "on_track";
  const proposed = s.log.decisions.filter((d) => d.status === "proposed").length;
  const today = new Date().toISOString().slice(0, 10);
  const due = s.log.decisions.filter((d) => d.status === "approved" && d.plan.review <= today);
  const paused = s.tree.levers.flatMap((l) => l.countries.filter((c) => c.status === "paused" && (scope === "All" || c.country === scope)).map((c) => ({ lever: l, country: c.country })));
  const scopeName = (code: string) => (code === "All" ? "All countries" : (s.tree.countries.find((c) => c.code === code)?.name ?? code));
  return (
    <div>
      <PageHeader eyebrow="Strategy" title={goalHeadline(g)} lead={`${g.label}, ${goalPctLabel(g.targetPct)}${g.start ? `, from ${day(g.start)} to ${day(g.end)}` : ` by ${day(g.end)}`}. Owner: ${g.owner}.`}>
        <ModelBadges s={s} />
      </PageHeader>
      <IncidentNote incidents={incidents} />
      <div role="group" aria-label="Country" className="mb-5 flex w-fit overflow-hidden rounded-[10px] border-2 border-fg text-[14px] font-bold">
        {["All", ...s.tree.countries.map((c) => c.code)].map((c, i) => (
          <button key={c} type="button" aria-pressed={scope === c} aria-label={scopeName(c)} onClick={() => setScope(c)} className={clsx("h-11 px-4", i > 0 && "border-l-2 border-fg", scope === c ? "bg-fg text-paper" : "bg-panel text-fg")}>
            {c}
          </button>
        ))}
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-5">
        <Card className="min-w-0 xl:col-span-2" title={`Goal · ${scopeName(scope).toLowerCase().replace(/^./, (x) => x.toUpperCase())}`} action={<Link href="/strategy/setup" className={clsx(LINK, "text-[13.5px]")}>Change the goal</Link>}>
          <GoalCard goal={g} at={g.scopes.find((x) => x.scope === scope)} forecast={scope === "All" ? g.forecast : null} unit={root.unit} />
        </Card>
        <Card className="min-w-0 xl:col-span-3" title="What drives it" subtitle={`The last ${WEEKS} weeks, compared in two ways: with the same weeks last year, and with the normal range of the 26 weeks before. A driver can be up on last year and still below recent weeks.`}>
          <Drivers boxes={snap.boxes.filter((b) => b.kind !== "outcome")} levers={s.tree.levers} scope={scope} />
        </Card>
      </div>
      {g.forecast && scope === "All" && (
        <Card className="mt-6" title="Month by month" subtitle="Each coming month is last year's month plus half of the recent growth, and that growth fades by a tenth a month.">
          <GoalForecastChart forecast={g.forecast} fmt={(v) => whole(root.unit, v)} />
          <Replay forecast={g.forecast} />
        </Card>
      )}
      <Card className="mt-6" title="Needs attention">
        <ul className="divide-y divide-line text-[14px] text-fg">
          {atRisk && <GapRow key={`${s.model.id}-${s.tree.asOf}`} goal={g} forecast={g.forecast!} modelId={s.model.id} asOf={s.tree.asOf} unit={root.unit} />}
          {proposed > 0 && (
            <li className="py-2.5">
              {proposed === 1 ? "One decision waits" : `${proposed} decisions wait`} for approval. <Link href="/strategy/plan?view=decisions" className={LINK}>Decide</Link>
            </li>
          )}
          {due.map((d) => (
            <li key={d.id} className="py-2.5">
              {d.option.label} in {d.plan.audience.map((a) => a.country).join(" and ")} is due for review since {day(d.plan.review)}. <Link href="/strategy/plan" className={LINK}>Read the result</Link>
            </li>
          ))}
          {incidents.map((i) => (
            <li key={i.id} className="py-2.5">
              {i.title}. {i.resolution.replace(/^Open: (.)/, (_, c: string) => c.toUpperCase())} <Link href="/quality#incidents" className={LINK}>Open data quality</Link>
            </li>
          ))}
          {paused.map((p) => (
            <li key={`${p.lever.id}-${p.country}`} className="py-2.5">
              {p.lever.label} is paused in {scopeName(p.country)}. <Link href={`/strategy/plan?view=options&country=${encodeURIComponent(scopeName(p.country))}`} className={LINK}>Weigh the options there</Link>
            </li>
          ))}
          {!atRisk && proposed === 0 && due.length === 0 && incidents.length === 0 && paused.length === 0 && <li className="py-2.5 text-muted">Nothing needs a decision today.</li>}
        </ul>
      </Card>
    </div>
  );
}

/** How far off the same method was on earlier periods: the reason for the width of the range. */
function Replay({ forecast: f }: { forecast: GoalForecast }) {
  const low = Math.min(...f.replays.map((r) => r.miss));
  const high = Math.max(...f.replays.map((r) => r.miss));
  const side = (v: number) => (Math.abs(v) < 0.005 ? "on target" : `${pct(Math.abs(v), 0)} too ${v < 0 ? "low" : "high"}`);
  return (
    <p className="mt-4 border-t-2 border-line pt-3 text-[14px] leading-relaxed text-muted">
      <b className="text-fg">How good is this forecast?</b> The same method was replayed on {f.replays.length} earlier periods of this length, seeing only the data of that day. It ended between {side(low)} and {side(high)}, and the largest miss sets the range.
      On average it missed by {pct(f.averageMiss, 0)}, where repeating last year would have missed by {pct(f.lastYearMiss, 0)}. The periods overlap, so they count for less than {f.replays.length} separate tests. Campaigns you plan are not in the forecast.
    </p>
  );
}

/** At risk or off track asks for a decision: a lever, another goal, or accepting the gap with a reason. */
function GapRow({ goal, forecast: f, modelId, asOf, unit }: { goal: GoalView; forecast: GoalForecast; modelId: string; asOf: string; unit: TreeBox["unit"] }) {
  const { role } = useApp();
  const [reviews, setReviews] = useState<GoalReview[]>([]);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    try {
      setReviews(loadReviews(window.localStorage));
    } catch {
      // private mode: nothing was accepted
    }
  }, []);
  const target = goal.scopes[0].target;
  const gap = f.total - target;
  const accepted = reviewFor(reviews, { modelId, asOf, status: f.status });
  const accept = () => {
    const r = acceptGap(window.localStorage, { modelId, asOf, status: f.status, forecast: f.total, target, reason, by: role });
    setReviews(r.reviews);
    setError(r.error ?? null);
    if (!r.error) setOpen(false);
  };
  return (
    <li className="py-2.5">
      The goal is {STATUS[f.status].label.toLowerCase()}: the forecast ends {whole(unit, Math.abs(gap))} {gap < 0 ? "below" : "above"} it, and {STATUS[f.status].why}.{" "}
      {accepted ? (
        <span className="text-muted">Accepted by the {accepted.by} on {day(accepted.at.slice(0, 10))}: {accepted.reason}</span>
      ) : (
        <>
          <Link href="/strategy/plan?view=options" className={LINK}>Weigh the levers</Link>, <Link href="/strategy/setup" className={LINK}>change the goal</Link>
          {APPROVER_ROLES.includes(role) ? (
            <>
              {" "}or <button type="button" className={LINK} aria-expanded={open} onClick={() => setOpen((v) => !v)}>accept the gap</button>
            </>
          ) : (
            <span className="text-muted">. A {APPROVER_ROLES.join(" or ")} can also accept the gap with a reason</span>
          )}
          .
        </>
      )}
      {open && !accepted && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
            <span className="text-[13px] font-bold text-muted">Why is this acceptable?</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="h-11 rounded-xl border-2 border-fg/30 bg-panel px-3 text-[16px] outline-none focus:border-fg" />
          </label>
          <button type="button" onClick={accept} className="h-11 rounded-xl border-2 border-fg bg-yellow px-4 font-bold text-fg">Save the reason</button>
          {error && <p role="alert" className="w-full text-[13.5px] text-fg">{error}.</p>}
        </div>
      )}
    </li>
  );
}

function GoalCard({ goal, at, forecast, unit }: { goal: GoalView; at: GoalScope | undefined; forecast: GoalForecast | null | undefined; unit: TreeBox["unit"] }) {
  if (!at)
    return (
      <p className="text-[14px] leading-relaxed text-fg">
        {goal.status === "no_period" ? "This model was saved before goals had a start date. Add one in Setup to follow its progress." : "The goal is compared with the same dates one year earlier, and those dates are not all in the data. Choose other dates in Setup."}
      </p>
    );
  const running = goal.status !== "not_started";
  const gap = at.actual - at.targetToDate;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="font-display text-[36px] leading-none tabular-nums text-fg">{fmt(unit, at.target)}</p>
        <p className="mt-1.5 text-[14px] text-muted">
          target, {goalPctLabel(goal.targetPct)} on the {fmt(unit, at.baseline)} of the same dates last year
        </p>
      </div>
      {running ? (
        <div>
          <Meter value={at.target > 0 ? at.actual / at.target : 0} tone={gap >= 0 ? "good" : "bad"} />
          <p className="mt-2 text-[14px] text-fg">
            <b>{fmt(unit, at.actual)}</b> up to {day(goal.through!)}: {fmt(unit, Math.abs(gap))} {gap >= 0 ? "ahead of" : "behind"} the same days last year plus {pct(goal.targetPct, 0)}.
          </p>
        </div>
      ) : (
        <p className="text-[14px] text-fg">The data stops before the goal starts, so there is no progress to show yet.</p>
      )}
      <div className="border-t-2 border-line pt-3">
        {forecast ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-[24px] leading-none text-fg">{fmt(unit, forecast.total)}</span>
              <Badge tone={STATUS[forecast.status].tone}>{STATUS[forecast.status].label}</Badge>
            </div>
            <p className="mt-1.5 text-[14px] text-muted">
              forecast, between {fmt(unit, forecast.low)} and {fmt(unit, forecast.high)}. {STATUS[forecast.status].label}, because {STATUS[forecast.status].why}.
            </p>
            <p className="mt-1.5 text-[14px] text-muted">
              This looks ahead to the end of the goal. For the pace of the last weeks, see the <Link href="/strategy/tree" className={LINK}>driver tree</Link>.
            </p>
          </>
        ) : (
          <p className="text-[13.5px] text-muted">
            {goal.status === "ended" ? "The goal period is over, so there is nothing left to forecast." : goal.forecast ? "The forecast is for all countries together. One country has too few orders a month." : "No forecast: there is too little history to test one on earlier periods."}
          </p>
        )}
      </div>
    </div>
  );
}

function Drivers({ boxes, levers, scope }: { boxes: TreeBox[]; levers: LeverView[]; scope: string }) {
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full text-left sm:min-w-[560px] text-[14px]">
        <thead className="border-b-2 border-fg text-[12.5px] text-muted">
          <tr>{["Driver", "Now", "Against last year", "Against recent weeks", "Levers"].map((h) => <th key={h} scope="col" className={clsx("py-2 pr-3 font-bold", h === "Levers" && "hidden sm:table-cell")}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {boxes.map((b) => {
            const mine = levers.filter((l) => l.nodeId === b.id && l.countries.some((c) => c.status !== "not available" && (scope === "All" || c.country === scope)));
            return (
              <tr key={b.id} className="align-top text-fg">
                <th scope="row" className="py-2.5 pr-3">
                  <Link href={`/strategy/tree?node=${b.id}&scope=${scope}&weeks=${WEEKS}`} className={LINK}>{b.label}</Link>
                </th>
                {b.planned ? (
                  <td colSpan={3} className="py-2.5 pr-3 text-muted">Planned: no data yet</td>
                ) : (
                  <>
                    <td className="py-2.5 pr-3 tabular-nums">{fmt(b.unit, b.value)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{signed(b.compare ? b.value / b.compare - 1 : null)}</td>
                    <td className="py-2.5 pr-3">{b.flag === "high" ? <Badge tone="good">Above normal</Badge> : b.flag === "low" ? <Badge tone="warn">Below normal</Badge> : <Badge>Normal</Badge>}</td>
                  </>
                )}
                <td className="hidden py-2.5 text-[13.5px] text-muted sm:table-cell">{mine.map((l) => l.label).join(", ") || "None"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
