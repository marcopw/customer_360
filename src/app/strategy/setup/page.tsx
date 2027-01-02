import type { Metadata } from "next";
import { StrategySetup } from "@/components/strategy-studio";
import { PageHeader } from "@/components/ui";
import { getStrategyTree } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Strategy setup" };

export default function SetupPage() {
  return (
    <div>
      <PageHeader title="Goal setup" lead="A data steward approves a change before it counts." how={howFor("/strategy/setup")} />
      <StrategySetup shipped={getStrategyTree()} shippedModel={DEFAULT_STRATEGY} />
    </div>
  );
}
