"use client";

/** The driver tree and plan screens: the same model and decision log as the scorecard and setup. */
import clsx from "clsx";
import Link from "next/link";
import { useState } from "react";
import type { TreeArtifact, TreeScope } from "@/lib/strategy/tree";
import type { StrategyModel } from "@/lib/strategy/types";
import { CampaignsView } from "./campaigns-view";
import { DecisionLog } from "./decision-log";
import { DriverTree } from "./driver-tree";
import { OptionsMemo } from "./options-memo";
import { LINK, Loading, ModelBadges } from "./strategy-parts";
import { useStrategy } from "./use-strategy";

export function TreeView({ shipped, shippedModel, initial }: { shipped: TreeArtifact; shippedModel: StrategyModel; initial?: { scope?: TreeScope; node?: string; weeks?: number } }) {
  const s = useStrategy(shipped, shippedModel);
  if (!s.ready) return <Loading label="Reading your strategy model" />;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2 text-[14px]">
        <ModelBadges s={s} />
        <Link href="/strategy/setup" className={clsx(LINK, "ml-2")}>Edit the model</Link>
        <Link href="/strategy/plan?view=options" className={clsx(LINK, "ml-2")}>Weigh the levers</Link>
      </div>
      <DriverTree key={`${s.tree.modelId}-${s.tree.modelVersion}`} artifact={s.tree} initial={initial} />
    </div>
  );
}

export const PLAN_VIEWS = ["options", "decisions", "campaigns"] as const;
export type PlanView = (typeof PLAN_VIEWS)[number];
const LABEL: Record<PlanView, string> = { options: "Options", decisions: "Decisions", campaigns: "Campaigns" };

export function PlanBoard({ shipped, shippedModel, initial, country }: { shipped: TreeArtifact; shippedModel: StrategyModel; initial: PlanView; country?: string }) {
  const s = useStrategy(shipped, shippedModel);
  const [view, setView] = useState(initial);
  const waiting = s.log.decisions.filter((d) => d.status === "proposed").length;
  const open = (v: PlanView) => {
    setView(v);
    window.history.replaceState(null, "", `/strategy/plan?view=${v}`);
  };
  if (!s.ready) return <Loading label="Reading your strategy model" />;
  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Plan views" className="flex gap-1.5 border-b-2 border-fg/15">
        {PLAN_VIEWS.map((v) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => open(v)} className={clsx("-mb-[2px] min-h-11 border-b-[3px] px-3 text-[14px]", view === v ? "border-fg font-bold text-fg" : "border-transparent text-muted hover:text-fg")}>
            {LABEL[v]}{v === "decisions" && waiting ? ` (${waiting})` : ""}
          </button>
        ))}
      </div>
      {view === "options" && <OptionsMemo countries={s.tree.countries} model={s.model} asOf={s.tree.asOf} onLogged={s.setLog} initialCountry={country} />}
      {view === "decisions" && <DecisionLog log={s.log} model={s.model} onChange={s.setLog} />}
      {view === "campaigns" && <CampaignsView />}
    </div>
  );
}
