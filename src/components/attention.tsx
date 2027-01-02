"use client";

/** What needs a decision: the same list on Today and on the scorecard. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { eur, num } from "@/lib/money";
import type { Incident } from "@/lib/quality/monitor";
import { APPROVER_ROLES } from "@/lib/strategy/drafts";
import type { GoalForecast } from "@/lib/strategy/forecast";
import type { GoalView } from "@/lib/strategy/goal";
import { acceptGap, type GoalReview, loadReviews, reviewFor } from "@/lib/strategy/goal-review";
import { day, STATUS } from "@/lib/strategy/goal-words";
import type { TreeArtifact, TreeBox } from "@/lib/strategy/tree";
import { useApp } from "./providers";
import { LINK } from "./strategy-parts";
import type { StrategyState } from "./use-strategy";

/** The part of the strategy tree that the goal and its open decisions need. */
export type GoalTree = Pick<TreeArtifact, "goal" | "asOf" | "levers" | "countries">;

const whole = (unit: TreeBox["unit"], v: number) => (unit === "eur" ? eur(v) : num(v, 0));

export function Attention({ s, scope = "All", incidents }: { s: Pick<StrategyState, "model" | "log"> & { tree: GoalTree }; scope?: string; incidents: Incident[] }) {
  const g = s.tree.goal;
  const unit = s.model.nodes.find((n) => n.id === g.nodeId)?.unit ?? "eur";
  const atRisk = !!g.forecast && g.forecast.status !== "on_track";
  const proposed = s.log.decisions.filter((d) => d.status === "proposed").length;
  const today = new Date().toISOString().slice(0, 10);
  const due = s.log.decisions.filter((d) => d.status === "approved" && d.plan.review <= today);
  const paused = s.tree.levers.flatMap((l) => l.countries.filter((c) => c.status === "paused" && (scope === "All" || c.country === scope)).map((c) => ({ lever: l, country: c.country })));
  const scopeName = (code: string) => s.tree.countries.find((c) => c.code === code)?.name ?? code;
  return (
    <ul className="divide-y divide-line text-[14px] text-fg">
      {atRisk && <GapRow key={`${s.model.id}-${s.tree.asOf}`} goal={g} forecast={g.forecast!} modelId={s.model.id} asOf={s.tree.asOf} unit={unit} />}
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
