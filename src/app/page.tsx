import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Card, eur, num, pct } from "@/components/ui";
import { EvalClimb } from "@/components/viz/eval-climb";
import { MaturityTiles } from "@/components/maturity";
import { MATURITY_LEAD, levelName } from "@/lib/ontology/maturity";
import { QUESTIONS, SCREENS, type QuestionId } from "@/lib/architecture";

const INKS = ["bg-pink", "bg-teal", "bg-yellow"];
import { getEvalRuns, getImpact, getLinkage, getMeta, getWeeklyBrief } from "@/lib/server/artifacts";
import { WeeklyBriefCard } from "@/components/weekly-brief";
import { fixed } from "@/lib/money";

export default function StoryPage() {
  const meta = getMeta();
  const impact = getImpact();
  const linkage = getLinkage();
  const evals = getEvalRuns();
  const sourceRows = Object.values(meta.tables).reduce((s, n) => s + n, 0);
  const defects = Object.values(meta.plantedDefects).reduce((s, n) => s + n, 0);
  const totalMs = meta.stages.reduce((s, x) => s + x.ms, 0);
  const v3 = evals[evals.length - 1];
  const v1 = evals[0];
  const today: Record<QuestionId, string> = {
    Q1: `${num(defects)} defects across ${num(sourceRows)} source rows: placeholder phones, test accounts, dates in three formats.`,
    Q2: `${num(impact.identityRecords)} customer records for ${num(impact.truePersons)} real people, with no shared key between systems.`,
    Q3: `${eur(impact.fragmentedRevenue)} of revenue is split over several accounts; ${impact.hiddenHighValue} top-10% customers were invisible.`,
    Q4: `Counting opt-ins per system gives ${num(impact.emailableBefore)} contactable people; the real number is ${num(impact.emailableAfter)}. ${num(impact.consentConflicts)} people opted in on one system and out on another.`,
    Q5: `Duplicate catalogues cost ${eur(impact.annualMailWaste)} a year, and each channel picks actions without the full picture.`,
    Q6: `Every question is a ticket for the data team, and teams define "active customer" differently. With only the warehouse schema, the agent gets ${pct(v1.score, 0)} right.`,
    Q7: "Logic sits in spreadsheets and scripts nobody can trace back to a source.",
    Q8: "The target sits in a slide deck and the results in reports, so a gap shows when it is too late to act.",
  };

  return (
    <div className="flex flex-col gap-14">
      {/* Hero */}
      <section className="relative">
        <svg viewBox="0 0 900 560" className="pointer-events-none absolute -right-4 -top-10 hidden h-[600px] max-w-[60%] lg:block" aria-hidden>
          <circle cx={420} cy={280} r={250} fill="#ff48b0" opacity={0.85} style={{ mixBlendMode: "multiply" }} />
          <circle cx={600} cy={240} r={210} fill="#00a7b5" opacity={0.85} style={{ mixBlendMode: "multiply" }} />
          <circle cx={520} cy={420} r={150} fill="#ffd23f" style={{ mixBlendMode: "multiply" }} />
          {Array.from({ length: 220 }).map((_, i) => (
            <circle key={i} cx={260 + (i % 22) * 22} cy={80 + Math.floor(i / 22) * 44} r={2.4} fill="#1d1b4b" opacity={0.18} />
          ))}
        </svg>
        <div className="relative max-w-[760px] pt-4">
          <p className="inline-block -rotate-2 rounded-full bg-fg px-3 py-1 text-[12px] font-bold uppercase tracking-[0.16em] text-paper">Open source · end to end · synthetic data</p>
          <h1 className="mt-6 font-display text-[56px] leading-[0.9] tracking-[-0.03em] text-fg md:text-[104px]">
            {num(impact.identityRecords)} records.
            <br />
            <span className="text-pink">{num(impact.goldenProfiles)}</span> humans.
          </h1>
          <p className="mt-8 max-w-[560px] text-[20px] font-medium leading-snug text-fg">
            Kestrel Outdoor B.V. is a fictional outdoor retailer with 12 shops and a webshop in the Netherlands, Belgium and Germany. Each channel bought its own system, and each system keeps its own version of the same customer.
          </p>
          <p className="mt-4 max-w-[560px] text-[17px] font-medium leading-snug text-muted">
            So marketing sends catalogues twice, emails people who opted out elsewhere and misses its best customers, and nobody can say where a number comes from. This app shows what it takes to answer the business&apos;s questions in a way it can trust.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#questions" className="inline-flex items-center gap-2 rounded-full border-2 border-fg bg-fg px-5 py-2.5 text-[15px] font-bold text-paper transition hover:bg-pink hover:text-fg">
              Start with the questions <ArrowRight size={16} aria-hidden />
            </a>
            <Link href="/architecture" className="inline-flex items-center gap-2 rounded-full border-2 border-fg bg-panel px-5 py-2.5 text-[15px] font-bold text-fg transition hover:bg-yellow">
              See how it&apos;s built
            </Link>
            <Link href="/ask" className="inline-flex items-center gap-2 rounded-full border-2 border-fg bg-panel px-5 py-2.5 text-[15px] font-bold text-fg transition hover:bg-teal">
              Ask the agent
            </Link>
          </div>
        </div>

      </section>

      <WeeklyBriefCard brief={getWeeklyBrief()} />

      {/* Business questions */}
      <section id="questions" className="scroll-mt-24">
        <SectionTitle
          eyebrow="The problem"
          title="Eight questions Kestrel cannot answer today"
          lead="Every part of this app exists to answer one of these questions. They run in the order the work has to happen: data you can trust, then one customer, then decisions, then self-service with AI, and a goal to steer by."
        />
        <ol className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {QUESTIONS.map((q, i) => (
            <li key={q.id} id={q.id.toLowerCase()} className="riso-card flex scroll-mt-24 flex-col rounded-[24px] p-5">
              <p className="flex items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 font-display text-[15px] text-fg ${INKS[i % INKS.length]}`}>{q.id}</span>
                <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">{q.asker}</span>
              </p>
              <p className="mt-3 font-display text-[19px] leading-tight text-fg">{q.question}</p>
              <p className="mt-3 text-[13.5px] leading-snug text-fg">
                <span className="font-bold">Today: </span>
                {today[q.id]}
              </p>
              <p className="mt-2 text-[13.5px] leading-snug text-muted">
                <span className="font-bold text-fg">In this app: </span>
                {q.answer}
              </p>
              <p className="mt-auto flex flex-wrap gap-x-3 gap-y-1 pt-4 text-[13px] font-bold">
                {SCREENS.filter((s) => s.answers.includes(q.id)).map((s) => (
                  <Link key={s.href} href={s.href} className="inline-flex items-center gap-1 text-brand hover:underline">
                    {s.label} <ArrowRight size={13} aria-hidden />
                  </Link>
                ))}
              </p>
            </li>
          ))}
        </ol>
      </section>

      {/* Impact */}
      <section>
        <SectionTitle
          eyebrow="What it costs"
          title="What the fragmented view was costing"
          lead="The business case is computed from the same pipeline output. The numbers are small because the company is small; the ratios are what a real retailer would recognise."
        />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <ImpactCard
            title="Wasted catalogue mail"
            value={eur(impact.annualMailWaste)}
            unit="a year"
            body={`${num(impact.duplicateMailRecipients)} people received more than one catalogue because they existed in several systems. At ${eur(impact.mailCostPerPiece, 2)} a piece, ${impact.mailingsPerYear} drops a year.`}
          />
          <ImpactCard
            title="Overstated email reach"
            value={`${num(impact.emailableBefore)} → ${num(impact.emailableAfter)}`}
            unit="contactable people"
            body="Counting opt-ins system by system double counts people and ignores unsubscribes held elsewhere. One person, one consent decision, most restrictive wins."
          />
          <ImpactCard
            title="Consent conflicts resolved"
            value={num(impact.consentConflicts)}
            unit="profiles"
            body="People who are opted in on one system and unsubscribed or bounced on another. Marketing them would breach GDPR and ePrivacy rules. The golden profile blocks it."
          />
          <ImpactCard
            title="Value hidden by fragmentation"
            value={eur(impact.fragmentedRevenue)}
            unit="revenue across split accounts"
            body={`Spend spread over guest and registered checkouts. ${impact.hiddenHighValue} top-decile customers were invisible until their accounts were merged.`}
          />
        </div>
      </section>


      {/* How it works */}
      <section>
        <SectionTitle
          eyebrow="How it works"
          title="From six systems to one trusted answer"
          lead="The technical view. The same parts, grouped by capability and layer, are on the architecture page."
        />
        <Link href="/architecture" className="mb-8 inline-flex items-center gap-1.5 rounded-full border-2 border-fg px-4 py-2 text-[14px] font-bold text-fg hover:bg-yellow">
          See how it&apos;s built <ArrowRight size={15} aria-hidden />
        </Link>
        <dl className="grid grid-cols-2 gap-6 md:grid-cols-4">
          {[
            { k: "raw source rows", v: num(sourceRows), s: `${num(defects)} realistic defects planted`, c: "bg-pink" },
            { k: "golden profiles", v: num(impact.goldenProfiles), s: `from ${num(impact.identityRecords)} identity records of ${num(impact.truePersons)} real people`, c: "bg-teal" },
            { k: "matching accuracy", v: pct(linkage.metrics.f1), s: `F1 against ground truth · precision ${pct(linkage.metrics.precision)}`, c: "bg-yellow" },
            { k: "agent eval score", v: pct(v3.score, 0), s: `${v3.passed} of ${v3.total} golden questions at level 3`, c: "bg-pink" },
          ].map((x, i) => (
            <div key={x.k}>
              <div className={`mb-4 h-6 w-16 rounded-full ${x.c}`} style={{ transform: `rotate(${(i % 2 ? 1 : -1) * 6}deg)` }} aria-hidden />
              <dd className="font-display text-[44px] leading-none tabular-nums text-fg">{x.v}</dd>
              <dt className="mt-2 text-[16px] font-bold text-fg">{x.k}</dt>
              <dd className="mt-1 text-[13px] font-medium leading-snug text-muted">{x.s}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Pipeline */}
      <section>
        <SectionTitle eyebrow="The pipeline" title="Every stage is code, every number is reproducible" lead={`The whole system rebuilds from a fixed seed in about ${fixed(totalMs / 1000, 1)} seconds at build time. Nothing on screen is hand-typed.`} />
        <ol className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          {meta.stages.map((s, i) => (
            <li key={s.id} className="riso-card relative rounded-[22px] p-4">
              <p className="inline-block rounded-full bg-yellow px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-fg">Stage {i + 1}</p>
              <p className="mt-2 text-[14px] font-bold leading-snug text-fg">{s.label}</p>
              <p className="mt-3 font-display text-2xl tabular-nums text-fg">{num(s.output)}</p>
              <p className="text-[12px] text-muted">
                {i === 0 ? "rows generated" : s.id === "match" ? "candidate pairs scored" : s.id === "quality" ? "rows passed contracts" : s.id === "standardise" ? "identity records" : s.id === "cluster" ? "identity clusters" : "golden profiles"}
              </p>
              <p className="mt-2 font-mono text-[11px] text-faint">{s.ms} ms</p>
              {i < meta.stages.length - 1 && (
                <svg className="absolute -right-3 top-1/2 hidden h-4 w-6 -translate-y-1/2 xl:block" viewBox="0 0 24 16" aria-hidden>
                  <line x1="0" y1="8" x2="24" y2="8" stroke="#e5218f" strokeWidth="2" className="flow-line" />
                </svg>
              )}
            </li>
          ))}
        </ol>
      </section>

      {/* Ontology maturity */}
      <section>
        <SectionTitle eyebrow="Grounded AI" title="AI is only as good as the data it stands on" lead={MATURITY_LEAD} />
        <MaturityTiles runs={evals} />
        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3" title="Golden questions answered correctly, by maturity level" subtitle="Same agent, same data, same golden questions. Deterministic engine; reference answers are computed independently of the agent.">
            <EvalClimb data={evals.map((r) => ({ label: levelName(r.ontologyId, r.ontologyLabel), value: r.score }))} />
          </Card>
          <Card className="lg:col-span-2" title="Why a glossary and an ontology">
            <ul className="space-y-3 text-[14px] leading-snug text-muted">
              <li><span className="font-bold text-fg">A glossary gives words meaning.</span> “Churned”, “VIP” and “active” become agreed definitions instead of guesses, so two teams get the same number.</li>
              <li><span className="font-bold text-fg">An ontology connects and governs them.</span> It says how customers, orders and categories relate, and which data a role may see, so the agent can follow a question across tables and refuse what it must.</li>
              <li><span className="font-bold text-fg">The agent can only answer through it.</span> If a concept is not in the ontology, the agent says it does not know rather than inventing an answer.</li>
            </ul>
            <Link href="/evals" className="mt-5 inline-flex items-center gap-1.5 rounded-full border-2 border-fg px-4 py-2 text-[14px] font-bold text-fg hover:bg-yellow">
              Inspect every eval case <ArrowRight size={15} aria-hidden />
            </Link>
          </Card>
        </div>
      </section>

      {/* Production mapping */}
      <section>
        <SectionTitle
          eyebrow="From demo to production"
          title="Same architecture, enterprise components"
          lead="Everything here runs in TypeScript at build time so it can be hosted for free. Each piece maps one-to-one to the tooling a real programme would use."
        />
        <Card>
          <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
            {[
              ["Seeded synthetic extracts", "Fivetran or Airbyte into Snowflake, BigQuery or Databricks"],
              ["Data contracts and checks", "dbt tests, Soda or Great Expectations, contracts in the producer's repo"],
              ["Monitoring with robust z-scores", "Monte Carlo, Elementary or Bigeye with alerting to the owning team"],
              ["Fellegi-Sunter matching and clustering", "Splink on Spark or DuckDB, or a CDP identity graph"],
              ["Survivorship and golden profiles", "dbt models feeding a CDP or a composable customer table"],
              ["Ontology versions", "A semantic layer (dbt Semantic Layer, Cube) plus a graph store such as Neo4j"],
              ["Ontology-grounded agent", "Claude with tool use over the semantic layer, policies enforced in the tool"],
              ["Golden-question evals", "An eval suite run in CI on every ontology or prompt change"],
            ].map(([a, b]) => (
              <div key={a} className="flex items-start gap-3 border-b border-line pb-3 last:border-0">
                <span className="mt-1 h-3 w-3 shrink-0 rounded-full bg-pink" aria-hidden />
                <p className="text-[14px]">
                  <span className="font-bold text-fg">{a}</span>
                  <span className="text-muted"> · {b}</span>
                </p>
              </div>
            ))}
          </div>
        </Card>
      </section>
    </div>
  );
}

function SectionTitle({ eyebrow, title, lead }: { eyebrow: string; title: string; lead: string }) {
  return (
    <div className="mb-6 max-w-3xl">
      <p className="mb-3 inline-block -rotate-2 rounded-full bg-fg px-3 py-1 text-[11.5px] font-bold uppercase tracking-[0.16em] text-paper">{eyebrow}</p>
      <h2 className="font-display text-3xl leading-[0.95] text-fg md:text-[44px]">
        {title}
        <span className="text-pink">.</span>
      </h2>
      <p className="mt-3 text-[16px] font-medium leading-snug text-muted">{lead}</p>
    </div>
  );
}

function ImpactCard({ title, value, unit, body }: { title: string; value: string; unit: string; body: string }) {
  return (
    <div className="riso-card flex flex-col rounded-[24px] p-5">
      <p className="text-[12px] font-bold uppercase tracking-wider text-muted">{title}</p>
      <p className="mt-3 font-display text-[34px] leading-none tabular-nums text-fg">{value}</p>
      <p className="mt-1 text-[13px] font-bold text-brand">{unit}</p>
      <p className="mt-3 text-[13.5px] leading-relaxed text-muted">{body}</p>
    </div>
  );
}
