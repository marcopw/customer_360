"use client";

/** The goal in the weekly brief: the scorecard's verdict in one line, for this browser's approved model when there is one (ADR 0058). */
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { eur, num } from "@/lib/money";
import type { GoalView } from "@/lib/strategy/goal";
import { day, goalHeadline, STATUS } from "@/lib/strategy/goal-words";
import { goalPctLabel, type StrategyModel } from "@/lib/strategy/types";
import { Badge } from "./ui";
import { useStrategy } from "./use-strategy";

export function GoalLine({ goal, model }: { goal: GoalView; model: StrategyModel }) {
  const s = useStrategy({ goal }, model);
  if (!s.ready) return <div className="mt-6 h-32 animate-pulse rounded-[16px] bg-panel-2/60" role="status" aria-label="Reading your goal" />;
  const g = s.tree.goal;
  const unit = s.model.nodes.find((n) => n.id === g.nodeId)?.unit;
  const fmt = (v: number) => (unit === "eur" ? eur(v) : num(v, unit === "ratio" ? 2 : 0));
  const all = g.scopes[0];
  const f = g.forecast;
  return (
    <div className="mt-6 flex flex-col gap-3 rounded-[16px] border-2 border-fg bg-paper p-5 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">The goal</span>
          {f && <Badge tone={STATUS[f.status].tone}>{STATUS[f.status].label}</Badge>}
          {s.active && !s.failed && <Badge>Your model {s.active.version}</Badge>}
        </p>
        <p className="mt-2 font-display text-[24px] leading-tight text-fg">{goalHeadline(g)}</p>
        <p className="mt-2 max-w-[760px] text-[15px] leading-snug text-fg">
          {g.label}, {goalPctLabel(g.targetPct)}{g.start ? `, ${day(g.start)} to ${day(g.end)}` : ""}.{" "}
          {f && all ? `We expect ${fmt(f.total)} against a goal of ${fmt(all.target)}, with a range of ${fmt(f.low)} to ${fmt(f.high)}.` : all ? `The goal is ${fmt(all.target)}.` : ""}
        </p>
      </div>
      <Link href="/strategy" className="inline-flex shrink-0 items-center gap-1.5 text-[14px] font-bold text-fg underline decoration-2 underline-offset-4 hover:text-pink">
        Open the scorecard <ArrowRight size={14} aria-hidden />
      </Link>
    </div>
  );
}
