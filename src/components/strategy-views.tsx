"use client";

/** The driver tree screen: the same model as the scorecard, plan and setup. */
import clsx from "clsx";
import Link from "next/link";
import type { TreeArtifact, TreeScope } from "@/lib/strategy/tree";
import type { StrategyModel } from "@/lib/strategy/types";
import { DriverTree } from "./driver-tree";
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
        <Link href="/strategy/plan" className={clsx(LINK, "ml-2")}>Weigh the levers</Link>
      </div>
      <DriverTree key={`${s.tree.modelId}-${s.tree.modelVersion}`} artifact={s.tree} model={s.failed ? shippedModel : s.model} initial={initial} />
    </div>
  );
}
