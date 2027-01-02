"use client";

/**
 * Scorecard (ADR 0055): the goal over its own period, the drivers behind it and what needs attention.
 * It reports what is measured. A forecast comes in a later slice and is not hinted at here.
 */
import clsx from "clsx";
import Link from "next/link";
import { useState } from "react";
import { eur, num, pct } from "@/lib/money";
import type { Incident } from "@/lib/quality/monitor";
import type { GoalScope, GoalView } from "@/lib/strategy/goal";
import type { LeverView, TreeArtifact, TreeBox } from "@/lib/strategy/tree";
import { goalPctLabel, type StrategyModel } from "@/lib/strategy/types";
import { IncidentNote, LINK, Loading, ModelBadges } from "./strategy-parts";
import { Badge, Card, Meter, PageHeader } from "./ui";
import { useStrategy } from "./use-strategy";

const WEEKS = 13;
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fmt = (unit: TreeBox["unit"], v: number) => (unit === "eur" ? (Math.abs(v) >= 10000 ? eur(v) : eur(v, 2)) : unit === "ratio" ? num(v, 2) : num(v, 0));
const signed = (v: number | null) => (v === null ? "–" : `${v >= 0 ? "+" : "−"}${pct(Math.abs(v), 0)}`);

export function goalHeadline(g: GoalView): string {
  const all = g.scopes[0];
  if (g.status === "no_period") return "The goal needs a start date";
  if (g.status === "no_baseline" || !all) return "No baseline for this goal yet";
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
  const proposed = s.log.decisions.filter((d) => d.status === "proposed").length;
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
          <GoalCard goal={g} at={g.scopes.find((x) => x.scope === scope)} recent={root.changePct} unit={root.unit} />
        </Card>
        <Card className="min-w-0 xl:col-span-3" title="What drives it" subtitle={`The last ${WEEKS} weeks against the same weeks last year. The signal says if they are outside the normal range of the 26 weeks before.`}>
          <Drivers boxes={snap.boxes.filter((b) => b.kind !== "outcome")} levers={s.tree.levers} scope={scope} />
        </Card>
      </div>
      <Card className="mt-6" title="Needs attention">
        <ul className="divide-y divide-line text-[14px] text-fg">
          {proposed > 0 && (
            <li className="py-2.5">
              {proposed === 1 ? "One decision waits" : `${proposed} decisions wait`} for approval. <Link href="/strategy/plan?view=decisions" className={LINK}>Decide</Link>
            </li>
          )}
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
          {proposed === 0 && incidents.length === 0 && paused.length === 0 && <li className="py-2.5 text-muted">Nothing needs a decision today.</li>}
        </ul>
      </Card>
    </div>
  );
}

function GoalCard({ goal, at, recent, unit }: { goal: GoalView; at: GoalScope | undefined; recent: number | null; unit: TreeBox["unit"] }) {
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
      <p className="border-t-2 border-line pt-3 text-[13.5px] text-muted">
        For scale: the last {WEEKS} weeks moved {signed(recent)} against last year.{recent !== null && recent > 2 * goal.targetPct ? " That is more than twice what the goal asks. Check that the goal is high enough." : ""}
      </p>
    </div>
  );
}

function Drivers({ boxes, levers, scope }: { boxes: TreeBox[]; levers: LeverView[]; scope: string }) {
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full text-left sm:min-w-[560px] text-[14px]">
        <thead className="border-b-2 border-fg text-[12.5px] text-muted">
          <tr>{["Driver", "Now", "Change", "Signal", "Levers"].map((h) => <th key={h} scope="col" className={clsx("py-2 pr-3 font-bold", h === "Levers" && "hidden sm:table-cell")}>{h}</th>)}</tr>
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
                    <td className="py-2.5 pr-3">{b.flag === "high" ? <Badge tone="good">Above</Badge> : b.flag === "low" ? <Badge tone="warn">Below</Badge> : <Badge>Normal</Badge>}</td>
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
