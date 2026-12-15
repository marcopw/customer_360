import type { Metadata } from "next";
import Link from "next/link";
import { QualityWorkbench } from "@/components/quality-workbench";
import { Badge, Card, PageHeader } from "@/components/ui";
import { QualityMonitor } from "@/components/viz/quality-monitor";
import { CONTRACTS } from "@/lib/quality/contracts";
import { getMonitor, getQuality } from "@/lib/server/artifacts";

export const metadata: Metadata = { title: "Data quality" };

export default function QualityPage() {
  const q = getQuality();
  const monitor = getMonitor();

  return (
    <div>
      <PageHeader
        eyebrow="Data foundation"
        title="Quality you can measure, monitor and own"
        lead="Every source has a data contract: an owner, a freshness SLA, typed fields with PII classes, and checks across six dimensions. Critical failures are quarantined with a reason before they can pollute identity or profiles. A month of daily loads is replayed with four realistic incidents to show detection, triage and resolution."
      >
        <Badge tone="brand">{q.results.length} checks</Badge>
        <Badge>{CONTRACTS.length} contracts</Badge>
      </PageHeader>

      <p className="mb-6 max-w-3xl rounded-2xl border-2 border-dashed border-fg/40 px-4 py-3 text-[13.5px] text-fg">
        These checks cover the source tables before matching. Looking for how records are matched into one customer, the threshold and the guardrails? They are on{" "}
        <Link href="/resolution" className="font-bold underline decoration-pink decoration-2 underline-offset-2">
          Entity resolution
        </Link>
        . Column types and the contract behind each table are on{" "}
        <Link href="/models" className="font-bold underline decoration-pink decoration-2 underline-offset-2">
          Data models
        </Link>
        .
      </p>

      <QualityWorkbench report={q} contracts={CONTRACTS} incidents={monitor.incidents} />

      <Card className="mt-6" title="Monitoring: November 2026, replayed day by day" subtitle="Each daily load runs the same contract checks. A robust z-score (median and MAD over the trailing week) with a materiality floor raises alerts, so a quiet small table does not page anyone at 3am.">
        <QualityMonitor monitor={monitor} />
      </Card>
    </div>
  );
}
