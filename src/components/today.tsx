"use client";

/** The app's start page (ADR 0059): where the goal stands, what needs a decision and what the last week brought. */
import Link from "next/link";
import { eur, num } from "@/lib/money";
import type { How } from "@/lib/how";
import type { Incident } from "@/lib/quality/monitor";
import type { WeeklyBrief } from "@/lib/strategy/brief";
import type { GoalForecast } from "@/lib/strategy/forecast";
import { day, goalHeadline, STATUS } from "@/lib/strategy/goal-words";
import type { StrategyModel } from "@/lib/strategy/types";
import { Attention, type GoalTree } from "./attention";
import { LINK, Loading } from "./strategy-parts";
import { Badge, PageHeader } from "./ui";
import { useStrategy } from "./use-strategy";
import { Learned, UnusualWeek } from "./weekly-brief";

export function Today({ shipped, model, brief, incidents, how }: { how: How; shipped: GoalTree; model: StrategyModel; brief: WeeklyBrief; incidents: Incident[] }) {
  const s = useStrategy(shipped, model);
  if (!s.ready) return <Loading label="Reading your goal" />;
  const g = s.tree.goal;
  const all = g.scopes[0];
  const f = g.forecast;
  const node = s.model.nodes.find((n) => n.id === g.nodeId);
  const unit = node?.unit;
  const fmt = (v: number) => (unit === "eur" ? eur(v) : num(v, unit === "ratio" ? 2 : 0));
  return (
    <div className="flex flex-col gap-10">
      <section>
        <div className="-mb-3">
          <PageHeader title={goalHeadline(g)} how={how} />
        </div>
        {s.active && !s.failed && <p className="mt-3"><Badge>Your model {s.active.version}</Badge></p>}
        {all && (
          <div className="mt-6 grid items-end gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div>
              <p className="text-[15px] text-muted">
                {f ? `Expected ${(node?.label ?? g.label).toLowerCase()}` : g.label}{g.start ? `, ${day(g.start)} to ${day(g.end)}` : ""}
              </p>
              <p className="mt-1 font-display text-[40px] leading-none tabular-nums text-fg">{fmt(f ? f.total : all.target)}</p>
              <p className="mt-2 text-[15px] text-fg">
                {f ? `${fmt(Math.abs(f.total - all.target))} ${f.total < all.target ? "short of" : "above"} the ${fmt(all.target)} goal.` : "This is the goal."}{" "}
                <Link href="/strategy" className={LINK}>Open the scorecard</Link>
              </p>
            </div>
            {f && <RangeBar f={f} target={all.target} fmt={fmt} />}
          </div>
        )}
      </section>
      <section aria-labelledby="decide-title">
        <h2 id="decide-title" className="mb-3 text-[19px] font-bold text-fg">Needs a decision</h2>
        <div className="border-y-2 border-fg">
          <Attention s={s} incidents={incidents} />
        </div>
      </section>
      <UnusualWeek brief={brief} />
      {brief.learned && brief.learned.length > 0 && <Learned items={brief.learned} />}
    </div>
  );
}

/** The expected range with the goal as a line in it. */
function RangeBar({ f, target, fmt }: { f: GoalForecast; target: number; fmt: (v: number) => string }) {
  const min = Math.min(f.low, target);
  const max = Math.max(f.high, target);
  const pad = (max - min) * 0.06 || 1;
  const at = (v: number) => ((v - min + pad) / (max - min + 2 * pad)) * 100;
  return (
    <figure>
      <div className="relative h-11 rounded-[10px] bg-panel-2" role="img" aria-label={`Expected between ${fmt(f.low)} and ${fmt(f.high)}, goal ${fmt(target)}`}>
        <div className="absolute inset-y-0 rounded-[10px] bg-teal" style={{ left: `${at(f.low)}%`, width: `${at(f.high) - at(f.low)}%` }} />
        <div className="absolute -inset-y-1.5 w-1 -translate-x-1/2 bg-fg" style={{ left: `${at(target)}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-[14px] font-bold tabular-nums text-fg" aria-hidden>
        <span>{fmt(f.low)}</span>
        <span>{fmt(f.high)}</span>
      </div>
      <figcaption className="mt-1 text-[14px] text-muted">The dark line is the goal. {STATUS[f.status].why.replace(/^./, (x) => x.toUpperCase())} we expect.</figcaption>
    </figure>
  );
}
