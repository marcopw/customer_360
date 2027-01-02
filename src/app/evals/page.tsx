import type { Metadata } from "next";
import { EvalsView } from "@/components/evals-view";
import { LevelPicker } from "@/components/level-picker";
import { Badge, Card, PageHeader } from "@/components/ui";
import { getEvalRuns } from "@/lib/server/artifacts";

export const metadata: Metadata = { title: "Evals" };

export default function EvalsPage() {
  const runs = getEvalRuns();
  const total = runs[0].total;
  return (
    <div>
      <PageHeader
        eyebrow="Grounded AI"
        title="If it isn't measured, it isn't shipped"
        lead={`${total} golden questions across eight capabilities, from simple counts to refusing a PII request and admitting ignorance. They run on every build against every shipped ontology, and in CI as a gate: an ontology change that lowers the score does not merge.`}
      >
        <Badge tone="brand">{total} golden questions</Badge>
        <Badge>CI gate at 90%</Badge>
      </PageHeader>
      <LevelPicker />
      <EvalsView runs={runs} />
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="How answers are graded">
          <ul className="flex flex-col gap-2 text-[13.5px] leading-relaxed text-muted">
            <li><span className="text-fg">Numbers</span> must match the reference within half a percent.</li>
            <li><span className="text-fg">Breakdowns</span> must match every group; <span className="text-fg">rankings</span> must overlap the reference list.</li>
            <li><span className="text-fg">Governance</span> cases pass only if the right policy fired and no email or phone number appears in the answer.</li>
            <li><span className="text-fg">Unknown concepts</span> pass only if the agent abstains. A confident wrong answer is the worst outcome.</li>
          </ul>
        </Card>
        <Card title="Why references are independent">
          <p className="text-[13.5px] leading-relaxed text-muted">
            Each reference answer is computed with plain code over the golden profiles, not by the agent or the executor. If the executor had a bug, the evals would catch it instead of agreeing with it. The deliberate gap in Q43 stays in the set to show the Ontology Studio loop.
          </p>
        </Card>
        <Card title="What a production suite adds">
          <ul className="flex flex-col gap-2 text-[13.5px] leading-relaxed text-muted">
            <li>Questions mined from real user logs, refreshed monthly.</li>
            <li>Paraphrase sets per question to test robustness.</li>
            <li>An LLM judge for free-text quality, calibrated against human ratings.</li>
            <li>Cost and latency budgets per engine alongside accuracy.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
