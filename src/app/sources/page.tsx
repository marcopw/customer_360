import type { Metadata } from "next";
import { SampleViewer } from "@/components/sample-viewer";
import { Badge, Card, num, PageHeader, Table } from "@/components/ui";
import { CONTRACTS } from "@/lib/quality/contracts";
import { getMeta } from "@/lib/server/artifacts";

export const metadata: Metadata = { title: "Sources and lineage" };

const DEFECT_LABEL: Record<string, string> = {
  stale_address: "Stale address after a house move",
  crm_missing_postcode: "CRM contact without postcode",
  email_case_or_whitespace: "Email with capitals or stray spaces",
  crm_duplicate_contact: "Duplicate CRM contact",
  name_typo: "Typo in a name",
  crm_missing_email: "CRM contact without email",
  placeholder_birth_date: "Placeholder birth date (01/01/1900)",
  crm_invalid_email: "Invalid email in CRM",
  swapped_names: "First and last name swapped",
  updated_before_created: "Updated before it was created",
  gmail_alias: "Gmail dot or plus alias",
  guest_checkout_duplicate: "Guest checkout creating a second account",
  future_order_date: "Order dated in the future",
  negative_order_total: "Negative order total",
  orphan_order: "Order pointing at no customer",
  duplicate_order_row: "Order loaded twice",
  loyalty_missing_email: "Loyalty card without email",
  impossible_dob: "Impossible date of birth",
  test_account: "Staff test account",
  csat_out_of_range: "Satisfaction score out of range",
  support_email_typo: "Typo in a support requester email",
  esp_invalid_email: "Invalid email on the email platform",
  esp_duplicate_subscriber: "Duplicate email subscriber",
  bounced_address: "Hard-bounced email address",
  duplicate_event: "Web event sent twice",
  clock_skew_event: "Web event with a skewed clock",
};

export default function SourcesPage() {
  const meta = getMeta();
  const defects = Object.entries(meta.plantedDefects).sort((a, b) => b[1] - a[1]);
  const tables = CONTRACTS.map((c) => ({ id: c.table, label: c.system })).concat([{ id: "email_events", label: "Email events" }]);

  return (
    <div>
      <PageHeader
        eyebrow="Data foundation"
        title="Six systems, six versions of the truth"
        lead="Each source mimics the export conventions of a real SaaS product: different ID schemes, date formats, name orders and phone formats. The generator plants realistic defects at known rates, and keeps an answer key, so every downstream step can be measured instead of eyeballed."
      >
        <Badge tone="brand">Seed {meta.seed}</Badge>
        <Badge>As of {meta.asOf.slice(0, 10)}</Badge>
      </PageHeader>

      <Card title="Lineage" subtitle="How a raw row becomes an answer. Every arrow is a pure, tested function in the repository.">
        <Lineage />
      </Card>

      <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {CONTRACTS.map((c) => (
          <div key={c.table} className="riso-card rounded-[22px] p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[15px] font-semibold text-fg">{c.system}</p>
                <p className="text-[12px] text-faint">like {c.vendorLike}</p>
              </div>
              <span className="font-display text-2xl tabular-nums text-fg">{num(meta.tables[c.table])}</span>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">{c.description}</p>
            <dl className="mt-3 grid grid-cols-2 gap-y-1 text-[12px]">
              <dt className="text-faint">Owner</dt>
              <dd className="text-fg/90">{c.owner}</dd>
              <dt className="text-faint">Steward</dt>
              <dd className="text-fg/90">{c.steward}</dd>
              <dt className="text-faint">Freshness SLA</dt>
              <dd className="text-fg/90">{c.freshnessSlaHours} hours</dd>
              <dt className="text-faint">Table</dt>
              <dd className="font-mono text-fg/90">{c.table}</dd>
            </dl>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge>{c.fields.length} fields</Badge>
              <Badge tone="warn">{c.fields.filter((f) => f.pii !== "none").length} PII</Badge>
              <Badge tone="brand">{c.checks.length} checks</Badge>
            </div>
          </div>
        ))}
        <div className="rounded-2xl border border-dashed border-line-2 bg-panel/40 p-5">
          <p className="text-[15px] font-semibold text-fg">Email events</p>
          <p className="text-[12px] text-faint">sends, opens, clicks</p>
          <p className="mt-2 font-display text-2xl tabular-nums text-fg">{num(meta.tables.email_events)}</p>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">Engagement facts keyed by subscriber. Used for profiles, not for identity, so it carries no contract of its own here.</p>
        </div>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3" title="Raw extracts" subtitle="What the platform actually receives. Look for the mixed date formats, the 'SMITH, John' names and the phone numbers in four styles.">
          <SampleViewer tables={tables} />
        </Card>
        <Card className="xl:col-span-2" title="Planted defects" subtitle="Injected by the generator at realistic rates and recorded in the answer key.">
          <Table
            dense
            className="max-h-[520px]"
            columns={["Defect", "Rows"]}
            rows={defects.map(([k, v]) => [DEFECT_LABEL[k] ?? k, <span key={k} className="tabular-nums">{num(v)}</span>])}
          />
        </Card>
      </div>

      <Card className="mt-6" title="Survivorship rules" subtitle="When records disagree, these rules pick the golden value. Every attribute on a profile keeps the source record and rule that produced it.">
        <Table columns={["Attribute", "Rule"]} rows={meta.survivorshipRules.map((r) => [<span key={r.attribute} className="font-medium text-fg">{r.attribute}</span>, r.rule])} />
      </Card>
    </div>
  );
}

function Lineage() {
  const sources = ["CRM", "E-commerce", "Loyalty", "Support", "Email platform", "Web analytics"];
  const stages = [
    { label: "Data contracts", sub: "checks · quarantine" },
    { label: "Standardise", sub: "emails · phones · names" },
    { label: "Match and cluster", sub: "Fellegi-Sunter · guardrails" },
    { label: "Golden profile", sub: "survivorship · lineage" },
    { label: "Ontology", sub: "versioned · governed" },
    { label: "Agent and audiences", sub: "grounded · evaluated" },
  ];
  const W = 1200;
  const H = 300;
  const sx = 20;
  const sw = 150;
  const stageX = (i: number) => 215 + i * 162;
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[860px]" role="img" aria-label="Lineage from six source systems through contracts, standardisation, matching, golden profiles and the ontology to the agent">
        {sources.map((s, i) => {
          const y = 22 + i * 44;
          return (
            <g key={s}>
              <path d={`M ${sx + sw} ${y + 16} C ${sx + sw + 40} ${y + 16}, ${stageX(0) - 40} ${H / 2}, ${stageX(0)} ${H / 2}`} stroke="#0093a6" strokeOpacity="0.8" strokeWidth="1.5" fill="none" className="flow-line" />
              <rect x={sx} y={y} width={sw} height={32} rx={8} fill="#fffaf0" stroke="#1d1b4b" strokeWidth={2} />
              <text x={sx + 12} y={y + 20} fill="#1d1b4b" fontSize="12.5" fontWeight="700">
                {s}
              </text>
            </g>
          );
        })}
        {stages.map((s, i) => {
          const x = stageX(i);
          return (
            <g key={s.label}>
              {i < stages.length - 1 && <line x1={x + 150} y1={H / 2} x2={stageX(i + 1)} y2={H / 2} stroke="#e5218f" strokeWidth="1.5" className="flow-line" />}
              <rect x={x} y={H / 2 - 30} width={150} height={60} rx={12} fill={i >= 4 ? "#ffb3dc" : "#fffaf0"} stroke="#1d1b4b" strokeWidth={2} />
              <text x={x + 12} y={H / 2 - 4} fill="#1d1b4b" fontSize="13" fontWeight="700">
                {s.label}
              </text>
              <text x={x + 12} y={H / 2 + 14} fill="#47447a" fontSize="10.5" fontWeight="500">
                {s.sub}
              </text>
            </g>
          );
        })}
        <text x={stageX(0)} y={H - 18} fill="#6f6b93" fontSize="11">
          Quarantined rows stop here, with a reason
        </text>
        <text x={stageX(3)} y={H - 18} fill="#6f6b93" fontSize="11">
          Every attribute keeps its source record and rule
        </text>
      </svg>
    </div>
  );
}
