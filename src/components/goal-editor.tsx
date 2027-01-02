"use client";

/** The goal part of the setup screen: name, growth, period and owner, with what that means in figures. */
import { useEffect, useState } from "react";
import { eur } from "@/lib/money";
import type { GoalView } from "@/lib/strategy/goal";
import type { Goal } from "@/lib/strategy/types";
import { Card } from "./ui";

const INPUT = "h-11 w-full min-w-0 rounded-xl border-2 border-fg/30 bg-panel px-3 text-[16px] text-fg outline-none focus:border-fg";
const LABEL = "text-[13px] font-bold text-muted";

/** Typing keeps its own text, so a half-typed number ("7,") is not rewritten; anything that is not a number blocks saving. */
function PercentInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const shown = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 1000) / 10).replace(".", ",") : "");
  const parse = (t: string) => (/^\d+([.,]\d+)?$/.test(t.trim()) ? Number(t.trim().replace(",", ".")) / 100 : NaN);
  const [text, setText] = useState(shown(value));
  useEffect(() => {
    setText((t) => (Object.is(parse(t), value) || (Number.isNaN(parse(t)) && Number.isNaN(value)) || Math.abs(parse(t) - value) < 1e-9 ? t : shown(value)));
  }, [value]);
  return <input id="goal-growth" inputMode="decimal" className={INPUT} value={text} onChange={(e) => (setText(e.target.value), onChange(parse(e.target.value)))} />;
}

export function GoalEditor({ goal, rootLabel, view, onChange }: { goal: Goal; rootLabel: string; view: GoalView | null; onChange: (patch: Partial<Goal>) => void }) {
  const all = view?.scopes[0];
  return (
    <Card title="Goal" subtitle={`Measured on ${rootLabel.toLowerCase()}, the top box of the driver tree, against the same dates one year earlier.`}>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1.6fr_0.8fr_1fr_1fr_1.3fr]">
        <label className="flex flex-col gap-1"><span className={LABEL}>Name</span>
          <input className={INPUT} value={goal.label} onChange={(e) => onChange({ label: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1" htmlFor="goal-growth"><span className={LABEL}>Growth in %</span>
          <PercentInput value={goal.target.value} onChange={(value) => onChange({ target: { ...goal.target, value } })} />
        </label>
        <label className="flex flex-col gap-1"><span className={LABEL}>From</span>
          <input type="date" className={INPUT} value={goal.startDate ?? ""} onChange={(e) => onChange({ startDate: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1"><span className={LABEL}>Until</span>
          <input type="date" className={INPUT} value={goal.date} onChange={(e) => onChange({ date: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1"><span className={LABEL}>Owner</span>
          <input className={INPUT} value={goal.owner} onChange={(e) => onChange({ owner: e.target.value })} />
        </label>
      </div>
      <p className="mt-4 min-h-[22px] text-[14px] text-fg" aria-live="polite">
        {all ? (
          <>Last year these dates brought in {eur(all.baseline)}, so the target is <b>{eur(all.target)}</b>.</>
        ) : view?.status === "no_baseline" ? (
          "There is no target yet: the same dates last year are not all in the data. Choose other dates."
        ) : view?.status === "no_period" ? (
          "Add a start date to see the target."
        ) : null}
      </p>
    </Card>
  );
}
