"use client";

import { ArrowLeft, Lightbulb } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Graph } from "@/lib/graph/build";
import { NBA_RULES } from "@/lib/profile/nba-rules";
import type { Profile } from "@/lib/profile/types";
import type { AttributeLineage } from "@/lib/resolution/survivorship";
import { CATEGORIES } from "@/lib/data/reference";
import { SimpleBars } from "./charts";
import { useApp } from "./providers";
import { SimilarCustomers } from "./similar-customers";
import { Badge, Card, eur, Meter, num, Stat, Table } from "./ui";
import { ForceGraph } from "./viz/force-graph";
import { fixed } from "@/lib/money";

const SOURCE: Record<string, string> = { crm: "CRM", shop: "E-commerce", loyalty: "Loyalty", support: "Support", esp: "Email platform" };

interface Payload {
  profile: Profile & { masked: boolean };
  records: { key: string; source: string; name: string; email: string | null; phone: string | null; postcode: string | null; dob: string | null }[];
  pairs: { a: string; b: string; weight: number; levels: number[] }[];
  comparisons: { id: string; label: string; levels: string[] }[];
  threshold: number;
}

export function CustomerDetail({ id }: { id: string }) {
  const { post, role, ontology } = useApp();
  const [data, setData] = useState<Payload | null>(null);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    post<Payload>(`/api/customer/${id}`).then(setData).catch((e: Error) => setError(e.message));
    post<Graph>(`/api/graph/${id}`).then(setGraph).catch(() => setGraph(null));
  }, [id, post, role, ontology.id]);

  if (error) return <p className="text-s8">{error}</p>;
  if (!data) return <div className="h-96 animate-pulse rounded-2xl bg-panel-2/40" aria-label="Loading profile" />;
  const p = data.profile;
  const idn = p.identity;
  const lineage: [string, AttributeLineage][] = [
    ["First name", idn.firstName],
    ["Last name", idn.lastName],
    ["Email", idn.email],
    ["Phone", idn.phone],
    ["Street", idn.street],
    ["City", idn.city],
    ["Postcode", idn.postcode],
    ["Date of birth", idn.dob],
  ];
  const cats = Object.entries(p.orders.byCategory)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ label: CATEGORIES.find((c) => c.id === k)?.label ?? k, value: Math.round(v) }));

  return (
    <div className="flex flex-col gap-6">
      <Link href="/customers" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-fg">
        <ArrowLeft size={15} aria-hidden /> All profiles
      </Link>

      <header className="flex flex-col gap-4 riso-card rounded-[22px] p-6 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="font-mono text-[12px] text-faint">{p.id}</p>
          <h1 className="mt-2 font-display text-5xl leading-[0.9] tracking-[-0.03em] text-fg md:text-[72px]">
            {p.name}
            <span className="text-pink">.</span>
          </h1>
          <p className="mt-4 text-[17px] font-medium text-fg">
            {[p.city, p.region].filter(Boolean).join(", ") || "No address"}
            {p.age ? ` · ${p.age} years old` : ""} · customer for {Math.round(p.tenureDays / 30)} months
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge tone="brand">{p.segment}</Badge>
            {p.loyalty && <Badge tone="violet">{p.loyalty.tier} rewards</Badge>}
            <Badge>{p.records.length} source records</Badge>
            {p.householdSize > 1 && <Badge>Household of {p.householdSize}</Badge>}
            {p.consent.email ? <Badge tone="good">✓ Email consent</Badge> : <Badge tone={p.consent.conflict ? "warn" : "neutral"}>{p.consent.conflict ? "! No email consent (conflict resolved)" : "No email consent"}</Badge>}
            {p.masked && <Badge tone="warn">PII masked for your role</Badge>}
          </div>
        </div>
        <div className="max-w-sm -rotate-1 rounded-[26px] bg-yellow p-5">
          <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-fg">
            <Lightbulb size={14} aria-hidden /> Next best action
          </p>
          <p className="mt-1.5 font-display text-[22px] leading-tight text-fg">{p.nba.action}</p>
          <p className="mt-2 text-[13.5px] font-medium text-fg">{p.nba.reason}</p>
          <p className="mt-1 text-[12px] font-bold text-fg">Channel: {p.nba.channel}</p>
          <p className="mt-3 border-t-[1.5px] border-fg/30 pt-2 text-[12px] font-bold text-fg">
            Rule {p.nba.rule}: {NBA_RULES.find((r) => r.id === p.nba.rule)?.label}. Deterministic, no AI.
          </p>
          <ul className="mt-1 text-[12px] text-fg">
            {p.nba.inputs.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Net revenue" value={eur(p.orders.revenue)} sub={`${p.orders.count} orders · AOV ${eur(p.orders.aov)}`} />
        <Stat label="Lifetime value" value={eur(p.clv.total)} sub={`${eur(p.clv.historical)} to date + ${eur(p.clv.predicted12m)} predicted next 12 months`} tone="brand" />
        <Stat label="Churn risk" value={`${Math.round(p.churnRisk * 100)}%`} sub={p.recencyDays !== null ? `Last order ${p.recencyDays} days ago` : "Never ordered"} tone={p.churnBand === "high" ? "bad" : p.churnBand === "medium" ? "warn" : "good"} />
        <Stat label="RFM" value={`${p.rfm.r}${p.rfm.f}${p.rfm.m}`} sub="Recency, frequency, monetary quintiles (5 is best)" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3" title="Golden record and lineage" subtitle="Every value shows the source record it came from, the rule that chose it, and how many candidates competed.">
          <Table
            dense
            columns={["Attribute", "Golden value and rule", "From", "Candidates"]}
            rows={lineage.map(([label, a]) => [
              <span key="l" className="whitespace-nowrap text-fg">{label}</span>,
              <div key="v" className="min-w-[240px]">
                {a.value ? <span className="font-mono text-[12px] first-letter:uppercase">{a.value}</span> : <span className="italic text-faint">unknown</span>}
                <span className="mt-0.5 block text-[11.5px] leading-snug text-faint">{a.rule}</span>
              </div>,
              a.sourceKey ? (
                <span key="s" className="whitespace-nowrap text-muted">
                  {SOURCE[a.source ?? ""]} <span className="block font-mono text-[11px] text-faint">{a.sourceKey.split(":")[1]}</span>
                </span>
              ) : (
                "–"
              ),
              <span key="c" className="tabular-nums">{a.candidates}</span>,
            ])}
          />
          <p className="mt-3 text-[12.5px] text-muted">
            <span className="text-fg">Email consent:</span> {idn.emailConsent.value ? "granted" : "not granted"}. {idn.emailConsent.rule}
            {idn.emailConsent.conflict && <span className="text-warn"> Systems disagreed; the most restrictive answer was kept.</span>}
          </p>
          {p.dqFlags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 max-sm:[&>span]:whitespace-normal">
              {p.dqFlags.map((f) => (
                <Badge key={f} tone="warn">
                  ! {f}
                </Badge>
              ))}
            </div>
          )}
        </Card>
        <Card className="xl:col-span-2" title="Knowledge graph" subtitle={`What the active ontology (${ontology.label.split(" · ")[0]}) lets the agent see around this customer. Point at a segment, city, tier or category to compare this customer with the others in it; click another customer to jump.`}>
          {graph ? <>
              <ForceGraph graph={graph} focusId={p.id} width={480} height={540} />
              <SimilarCustomers similar={graph.similar ?? []} />
            </> : <div className="h-[420px] animate-pulse rounded-xl bg-panel-2/40" />}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="How this profile was built" subtitle={`${data.records.length} source records, linked by ${data.pairs.length} scored pairs. Pairs at or above ${data.threshold} bits were merged; weaker pairs joined through a chain of stronger ones.`}>
          <Table
            dense
            columns={["Record", "System", "Name", "Email", "Postcode"]}
            rows={data.records.map((r) => [
              <span key="k" className="font-mono text-[11.5px]">{r.key.split(":")[1]}</span>,
              SOURCE[r.source],
              r.name || "–",
              <span key="e" className="font-mono text-[11.5px]">{r.email ?? "–"}</span>,
              <span key="p" className="font-mono text-[11.5px]">{r.postcode ?? "–"}</span>,
            ])}
          />
          {data.pairs.length > 0 && (
            <ul className="mt-4 flex flex-col gap-1.5 text-[12px]">
              {data.pairs.slice(0, 8).map((x) => (
                <li key={x.a + x.b} className="flex flex-wrap items-center gap-2 rounded-xl border-[1.5px] border-fg/25 bg-panel-2/60 px-3 py-1.5">
                  <span className="font-mono text-faint">
                    {x.a.split(":")[1]} ↔ {x.b.split(":")[1]}
                  </span>
                  <span className={`font-mono ${x.weight >= data.threshold ? "text-brand" : "text-muted"}`}>{fixed(x.weight, 1)} bits</span>
                  <span className="text-muted">
                    {x.levels
                      .map((l, i) => (l >= 0 && l < data.comparisons[i].levels.length - 1 ? `${data.comparisons[i].label}: ${data.comparisons[i].levels[l].toLowerCase()}` : null))
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Unified timeline" subtitle="Events from every system, in one sequence. This is the view a service agent never had.">
          <ol className="relative max-h-[460px] overflow-y-auto scrollbar-thin pr-1">
            {p.timeline.map((e, i) => (
              <li key={i} className="relative ml-2 border-l-2 border-fg/20 pb-4 pl-5">
                <span className="absolute -left-[8px] top-1 h-3.5 w-3.5 rounded-full border-2 border-fg bg-pink" aria-hidden />
                <p className="text-[11.5px] text-faint">
                  {e.ts.slice(0, 10)} · {e.system}
                </p>
                <p className="text-[13.5px] text-fg">
                  {e.type} <span className="text-muted">· {e.detail}</span>
                </p>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Spend by category" subtitle="Net fulfilled revenue, in euro.">
          {cats.length ? <SimpleBars data={cats} horizontal height={Math.max(140, cats.length * 34)} fmt={(v) => eur(v)} name="Net revenue" /> : <p className="text-[13px] text-muted">No orders yet.</p>}
        </Card>
        <Card title="Email engagement">
          <dl className="grid grid-cols-2 gap-y-3 text-[13px]">
            <dt className="text-muted">Status</dt>
            <dd className="text-fg capitalize">{p.email.status}</dd>
            <dt className="text-muted">Sends</dt>
            <dd className="tabular-nums text-fg">{p.email.sent}</dd>
            <dt className="text-muted">Open rate</dt>
            <dd>
              <span className="tabular-nums text-fg">{Math.round(p.email.openRate * 100)}%</span>
              <Meter value={p.email.openRate} />
            </dd>
            <dt className="text-muted">Click rate</dt>
            <dd>
              <span className="tabular-nums text-fg">{Math.round(p.email.clickRate * 100)}%</span>
              <Meter value={p.email.clickRate} />
            </dd>
          </dl>
        </Card>
        <Card title="Service and digital">
          <dl className="grid grid-cols-2 gap-y-3 text-[13px]">
            <dt className="text-muted">Support tickets</dt>
            <dd className="tabular-nums text-fg">
              {p.support.tickets}
              {p.support.open ? ` (${p.support.open} open)` : ""}
            </dd>
            <dt className="text-muted">Average CSAT</dt>
            <dd className={p.support.lowCsat ? "text-warn" : "text-fg"}>{p.support.avgCsat ?? "–"}</dd>
            <dt className="text-muted">Web sessions</dt>
            <dd className="tabular-nums text-fg">
              {p.web.sessions} ({p.web.sessions30d} in 30 days)
            </dd>
            <dt className="text-muted">Cart adds / checkouts</dt>
            <dd className="tabular-nums text-fg">
              {p.web.cartAdds} / {p.web.checkouts}
            </dd>
            <dt className="text-muted">Loyalty</dt>
            <dd className="text-fg">{p.loyalty ? `${p.loyalty.tier}, ${num(p.loyalty.points)} points` : "Not a member"}</dd>
          </dl>
        </Card>
      </div>

      {p.truthPersons.length > 0 && (
        <p className="text-[12px] text-faint">
          Answer key: this profile corresponds to {p.truthPersons.length === 1 ? "one real person" : `${p.truthPersons.length} real people (an over-merge)`} in the synthetic ground truth ({p.truthPersons.join(", ")}).
        </p>
      )}
    </div>
  );
}
