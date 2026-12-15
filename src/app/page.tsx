import { ArrowRight, Boxes, BookOpenCheck, Database, FlaskConical, GitMerge, Layers, MessageSquareText, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { Card, eur, num, pct } from "@/components/ui";
import { EvalClimb } from "@/components/viz/eval-climb";
import { getEvalRuns, getImpact, getLinkage, getMeta, getQuality } from "@/lib/server/artifacts";

export default function StoryPage() {
  const meta = getMeta();
  const impact = getImpact();
  const quality = getQuality();
  const linkage = getLinkage();
  const evals = getEvalRuns();
  const sourceRows = Object.values(meta.tables).reduce((s, n) => s + n, 0);
  const defects = Object.values(meta.plantedDefects).reduce((s, n) => s + n, 0);
  const totalMs = meta.stages.reduce((s, x) => s + x.ms, 0);
  const v3 = evals[evals.length - 1];

  return (
    <div className="flex flex-col gap-14">
      {/* Hero */}
      <section className="relative">
        <svg viewBox="0 0 900 560" className="pointer-events-none absolute -right-16 -top-10 hidden h-[600px] lg:block" aria-hidden>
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
            Kestrel Outdoor B.V., a fictional outdoor retailer with shops and a webshop in the Netherlands, Belgium and Germany, runs six systems that each have their own idea of who the customer is. This app untangles them into one trusted profile per person, then grounds an AI
            agent in a versioned ontology, so every answer is traceable, governed and measured.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/ask" className="inline-flex items-center gap-2 rounded-full border-2 border-fg bg-fg px-5 py-2.5 text-[15px] font-bold text-paper transition hover:bg-pink hover:text-fg">
              Ask the agent <ArrowRight size={16} aria-hidden />
            </Link>
            <Link href="/resolution" className="inline-flex items-center gap-2 rounded-full border-2 border-fg bg-panel px-5 py-2.5 text-[15px] font-bold text-fg transition hover:bg-yellow">
              See identity resolution
            </Link>
            <Link href="/ontology" className="inline-flex items-center gap-2 rounded-full border-2 border-fg bg-panel px-5 py-2.5 text-[15px] font-bold text-fg transition hover:bg-teal">
              Edit the ontology
            </Link>
          </div>
        </div>

        <dl className="relative mt-16 grid grid-cols-2 gap-6 md:grid-cols-4">
          {[
            { k: "raw source rows", v: num(sourceRows), s: `${num(defects)} realistic defects planted`, c: "bg-pink" },
            { k: "golden profiles", v: num(impact.goldenProfiles), s: `from ${num(impact.identityRecords)} identity records of ${num(impact.truePersons)} real people`, c: "bg-teal" },
            { k: "matching accuracy", v: pct(linkage.metrics.f1), s: `F1 against ground truth · precision ${pct(linkage.metrics.precision)}`, c: "bg-yellow" },
            { k: "agent eval score", v: pct(v3.score, 0), s: `${v3.passed} of ${v3.total} golden questions on ${v3.ontologyLabel.split(" · ")[0]}`, c: "bg-pink" },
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
        <SectionTitle eyebrow="The pipeline" title="Every stage is code, every number is reproducible" lead={`The whole system rebuilds from a fixed seed in about ${(totalMs / 1000).toFixed(1)} seconds at build time. Nothing on screen is hand-typed.`} />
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

      {/* Impact */}
      <section>
        <SectionTitle
          eyebrow="Why it matters"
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

      {/* Ontology climb */}
      <section className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <SectionTitle
            eyebrow="Grounded AI"
            title="The ontology is the agent's performance lever"
            lead="The same agent, the same data, the same 43 golden questions. Only the ontology changes. A schema-only model answers a third; a governed one answers almost all, refuses what it should, and abstains on what it cannot know."
          />
          <ul className="mt-2 space-y-3 text-[14px] text-muted">
            {evals.map((r) => (
              <li key={r.ontologyId} className="flex items-start gap-3">
                <span className="mt-0.5 rounded-full bg-fg px-2.5 py-0.5 font-mono text-[12px] font-bold text-paper">{r.ontologyLabel.split(" · ")[0]}</span>
                <span>
                  <span className="text-fg">{r.ontologyLabel.split(" · ")[1]}</span>: {r.passed} of {r.total} correct.
                </span>
              </li>
            ))}
          </ul>
          <Link href="/evals" className="mt-5 inline-flex items-center gap-1.5 rounded-full border-2 border-fg px-4 py-2 text-[14px] font-bold text-fg hover:bg-yellow">
            Inspect every eval case <ArrowRight size={15} aria-hidden />
          </Link>
        </div>
        <Card className="lg:col-span-3" title="Golden questions answered correctly, by ontology version" subtitle="Deterministic engine. Reference answers are computed independently of the agent.">
          <EvalClimb data={evals.map((r) => ({ label: r.ontologyLabel.split(" · ")[1], value: r.score }))} />
        </Card>
      </section>

      {/* Tour */}
      <section>
        <SectionTitle eyebrow="Guided tour" title="Nine stops, about fifteen minutes" lead="Each page explains what it shows, why it matters and what the production equivalent would be." />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[
            { href: "/sources", icon: Database, title: "Sources and lineage", body: "Six systems, their contracts, sample rows and where every golden attribute comes from." },
            { href: "/models", icon: Layers, title: "Data models", body: "The ontology, the logical entities and the physical tables, linked level to level and profiled on every run." },
            { href: "/quality", icon: BookOpenCheck, title: "Data quality", body: `${quality.results.length} contract checks across six dimensions, quarantine, and a month of monitoring with four real incidents.` },
            { href: "/resolution", icon: GitMerge, title: "Entity resolution", body: "Fellegi-Sunter matching trained without labels. Drag the threshold and watch precision and recall move." },
            { href: "/customers", icon: Users, title: "Customer 360", body: "Golden profiles with lineage per attribute, a unified timeline, CLV, churn risk and next best action." },
            { href: "/ontology", icon: Boxes, title: "Ontology studio", body: "Edit synonyms, definitions and policies. Save a version and see which eval questions it fixes or breaks." },
            { href: "/ask", icon: MessageSquareText, title: "Ask the agent", body: "Plain-English questions, answered with a plan, a trace and citations to ontology elements. Switch role to see masking." },
            { href: "/evals", icon: FlaskConical, title: "Evals", body: "43 golden questions across eight capability areas, run as a CI gate on every ontology change." },
            { href: "/governance", icon: ShieldCheck, title: "Governance", body: "PII catalogue, role matrix, policies, a data card and a model card. Trust is a feature, not a footnote." },
          ].map((t) => (
            <Link key={t.href} href={t.href} className="group riso-card rounded-[24px] p-5 transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[6px_6px_0_0_var(--color-pink)]">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-pink/90 mix-blend-multiply"><t.icon size={19} strokeWidth={2.25} className="text-fg" aria-hidden /></span>
              <p className="mt-3 font-display text-[18px] text-fg">{t.title}</p>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{t.body}</p>
              <p className="mt-3 inline-flex items-center gap-1 text-[13px] font-bold text-brand">
                Open <ArrowRight size={14} aria-hidden />
              </p>
            </Link>
          ))}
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
