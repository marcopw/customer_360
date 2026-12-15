import type { Metadata } from "next";
import { Badge, Card, num, PageHeader, Stat, Table } from "@/components/ui";
import { ResolutionExplorer } from "@/components/viz/resolution-explorer";
import { SweepChart } from "@/components/viz/sweep-chart";
import { getLinkage } from "@/lib/server/artifacts";

export const metadata: Metadata = { title: "Entity resolution" };

export default function ResolutionPage() {
  const l = getLinkage();
  const priorBits = Math.log2(l.params.prior / (1 - l.params.prior));
  const off = l.sweepNoGuardrails.find((m) => m.threshold === l.threshold)!;
  return (
    <div>
      <PageHeader
        eyebrow="Data foundation"
        title="Who is who, without a single training label"
        lead="Probabilistic record linkage in the Fellegi-Sunter tradition, the method behind Splink and most national statistics offices. Blocking rules propose candidate pairs, six comparisons grade them, and expectation-maximisation learns how much each level of agreement is worth. Clustering then applies guardrails so that two people in one household are never fused."
      >
        <Badge tone="brand">Unsupervised</Badge>
        <Badge>Explainable per pair</Badge>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Identity records in" value={num(l.records.length)} sub="from five systems after quarantine" />
        <Stat label="Candidate pairs scored" value={num(l.params.candidatePairs)} sub={`blocking keeps ${(l.blockingRecall * 100).toFixed(0)}% of true pairs in view`} />
        <Stat label="F1 against the answer key" value={`${(l.metrics.f1 * 100).toFixed(1)}%`} sub={`precision ${(l.metrics.precision * 100).toFixed(1)}%, recall ${(l.metrics.recall * 100).toFixed(1)}%`} tone="brand" />
        <Stat label="People wrongly fused" value={l.metrics.overMerged} sub={`${off.overMerged} without guardrails`} tone="good" />
      </div>

      <Card className="mt-6" title="Live threshold explorer" subtitle="Clustering re-runs in your browser on every move of the slider. The guardrail keys arrive pseudonymised, so no birth date or name reaches the page unless you are a steward.">
        <ResolutionExplorer />
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Precision and recall across thresholds" subtitle="Guardrails buy precision at almost no cost in recall. That is the difference between a household getting one catalogue and a mother receiving her son's order history.">
          <SweepChart on={l.sweep} off={l.sweepNoGuardrails} threshold={l.threshold} />
        </Card>
        <Card title="What the model learned" subtitle={`Evidence each level adds, in bits (log2 of m/u). Prior odds start at ${priorBits.toFixed(1)} bits. Estimated by EM over ${num(l.params.candidatePairs)} pairs, with u from ${num(l.params.randomPairsForU)} random pairs.`}>
          <Table
            dense
            columns={["Comparison", "Level", "m", "u", "Weight"]}
            rows={l.comparisons.flatMap((c, ci) =>
              c.levels.map((lvl, li) => {
                const w = l.params.bayesFactors[ci][li];
                return [
                  li === 0 ? <span key="c" className="font-medium text-fg">{c.label}</span> : "",
                  lvl,
                  <span key="m" className="font-mono text-[12px] text-muted">{l.params.m[ci][li].toFixed(3)}</span>,
                  <span key="u" className="font-mono text-[12px] text-muted">{l.params.u[ci][li] < 0.001 ? l.params.u[ci][li].toExponential(1) : l.params.u[ci][li].toFixed(3)}</span>,
                  <span key="w" className={`font-mono text-[12px] ${w >= 0 ? "text-fg" : "text-s8"}`}>
                    {w >= 0 ? "+" : ""}
                    {w.toFixed(1)}
                  </span>,
                ];
              }),
            )}
          />
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Blocking rules" subtitle="Comparing every record with every other would mean 12 million pairs. Blocking proposes only plausible ones. A pair can be proposed by several rules.">
          <Table columns={["Rule", "Pairs proposed"]} rows={l.blockingRules.map((r) => [r.label, <span key="p" className="tabular-nums">{num(r.pairs)}</span>])} />
          <p className="mt-3 text-[13px] text-muted">
            Blocking recall is {(l.blockingRecall * 100).toFixed(1)}%: the remaining true pairs share no email, phone, surname-and-district or name-and-birthday, typically a loyalty card with only a name and a postcode. A production system would add a looser rule and accept the extra compute.
          </p>
        </Card>
        <Card title="Design decisions" subtitle="The trade-offs a reviewer should ask about.">
          <ul className="flex flex-col gap-3 text-[13.5px] leading-relaxed text-muted">
            <li>
              <span className="text-fg">Weights in bits, not probabilities.</span> Probabilities saturate at 99.99% and hide the difference between strong and overwhelming evidence. Bits add up and stay readable.
            </li>
            <li>
              <span className="text-fg">EM in sessions, as Splink does.</span> Training once with every comparison let the model collapse onto email. Each session fixes a blocking key and learns the other comparisons from it.
            </li>
            <li>
              <span className="text-fg">Address as one comparison.</span> Street and postcode are correlated; scoring them separately double counts the evidence and fuses households.
            </li>
            <li>
              <span className="text-fg">Precision over recall.</span> A wrongly merged profile leaks one person&apos;s data to another and breaks consent. A missed merge costs a duplicate catalogue. The threshold is set for that asymmetry.
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
