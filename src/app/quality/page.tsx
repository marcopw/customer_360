import type { Metadata } from "next";
import Link from "next/link";
import { QualityWorkbench } from "@/components/quality-workbench";
import { Card, PageHeader } from "@/components/ui";
import { QualityMonitor } from "@/components/viz/quality-monitor";
import { CONTRACTS } from "@/lib/quality/contracts";
import { getMonitor, getQuality } from "@/lib/server/artifacts";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Data quality" };

export default function QualityPage() {
  const q = getQuality();
  const monitor = getMonitor();
  const open = monitor.incidents.filter((i) => i.status === "open").length;

  return (
    <div>
      <PageHeader title={`Data quality: ${open === 0 ? "no open incidents" : `${open} open incident${open === 1 ? "" : "s"}`}`} how={howFor("/quality")} />

      <p className="mb-6 max-w-3xl rounded-2xl border-2 border-dashed border-fg/40 px-4 py-3 text-[13.5px] text-fg">
        These checks cover the source tables before matching. Looking for how records are matched into one customer, the threshold and the guardrails? They are on{" "}
        <Link href="/resolution" className="font-bold underline decoration-pink decoration-2 underline-offset-2">
          Matching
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
