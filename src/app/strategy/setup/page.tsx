import type { Metadata } from "next";
import { StrategySetup } from "@/components/strategy-studio";
import { PageHeader } from "@/components/ui";
import { getStrategyTree } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";

export const metadata: Metadata = { title: "Strategy setup" };

export default function SetupPage() {
  return (
    <div>
      <PageHeader eyebrow="Strategy" title="Set the goal and the levers" lead="The scorecard, the driver tree, the options and strategy questions on Ask all read from here. A data steward approves a change before it counts." />
      <StrategySetup shipped={getStrategyTree()} shippedModel={DEFAULT_STRATEGY} />
    </div>
  );
}
