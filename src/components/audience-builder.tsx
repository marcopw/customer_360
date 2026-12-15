"use client";

import { Download, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CATEGORIES } from "@/lib/data/reference";
import type { Condition, Ontology } from "@/lib/ontology/types";
import { NBA_RULES } from "@/lib/profile/nba-rules";
import type { ProfileLite } from "@/lib/profile/types";
import { SimpleBars } from "./charts";
import { useApp } from "./providers";
import { Badge, Card, eur, num, Pill, Stat, Table } from "./ui";

type Channel = "email" | "paid_social" | "direct_mail";
const CHANNELS: { id: Channel; label: string; note: string }[] = [
  { id: "email", label: "Email", note: "Requires provable email consent (GDPR and ePrivacy rules)." },
  { id: "paid_social", label: "Paid social", note: "Hashed-email customer match; legitimate interest with opt-out." },
  { id: "direct_mail", label: "Direct mail", note: "Needs a postcode; one piece per household." },
];

function matches(row: ProfileLite, c: Condition, o: Ontology): boolean {
  const prop = o.properties.find((p) => p.id === c.property);
  if (!prop) return false;
  const v = (row as unknown as Record<string, unknown>)[prop.binding];
  if (c.op === "contains") return Array.isArray(v) && v.includes(c.value);
  if (v === null || v === undefined) return false;
  switch (c.op) {
    case "=":
      return v === c.value;
    case "!=":
      return v !== c.value;
    case ">":
      return (v as number) > (c.value as number);
    case ">=":
      return (v as number) >= (c.value as number);
    case "<":
      return (v as number) < (c.value as number);
    case "<=":
      return (v as number) <= (c.value as number);
  }
}

export function AudienceBuilder() {
  const { post, role, ontology } = useApp();
  const [rows, setRows] = useState<ProfileLite[] | null>(null);
  const [segIds, setSegIds] = useState<string[]>(["at_risk"]);
  const [cats, setCats] = useState<string[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [minClv, setMinClv] = useState(0);
  const [channel, setChannel] = useState<Channel>("email");
  const [exported, setExported] = useState<string | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [page, setPage] = useState(0);
  const PAGE = 20;

  useEffect(() => {
    post<{ rows: ProfileLite[] }>("/api/customers").then((d) => setRows(d.rows));
  }, [post, role, ontology.id]);

  useEffect(() => {
    setExported(null);
    setPage(0);
  }, [segIds, cats, regions, minClv, channel, showRemoved, role, ontology.id]);

  const allRegions = useMemo(() => [...new Set((rows ?? []).map((r) => r.region).filter(Boolean) as string[])].sort(), [rows]);
  const consentPolicy = ontology.policies.find((p) => p.kind === "consent_for_activation" && p.roles.includes(role));
  const kPolicy = ontology.policies.find((p) => p.kind === "min_group_size" && p.roles.includes(role));
  const k = Number(kPolicy?.params?.k ?? 0);

  const result = useMemo(() => {
    if (!rows) return null;
    const segs = ontology.segments.filter((s) => segIds.includes(s.id));
    const base = rows.filter(
      (r) =>
        (segs.length === 0 || segs.some((s) => s.conditions.every((c) => matches(r, c, ontology)))) &&
        (cats.length === 0 || cats.some((c) => r.categories.includes(c))) &&
        (regions.length === 0 || (r.region && regions.includes(r.region))) &&
        r.clv >= minClv,
    );
    // Every matching profile gets a status, so the page can show who is in and why anyone is out.
    const status = new Map<string, string | null>();
    for (const r of base) {
      let reason: string | null = null;
      if (channel === "email") {
        if (consentPolicy && !r.emailConsent) reason = "No provable email consent";
        else if (!r.email) reason = "No email address";
      } else if (channel === "direct_mail") {
        if (!r.postcode) reason = "No postal address";
      } else if (!r.email) reason = "No email to match on";
      status.set(r.id, reason);
    }
    const eligible = base.filter((r) => status.get(r.id) === null);
    const removedConsent = [...status.values()].filter((v) => v === "No provable email consent").length;
    const removedAddress = [...status.values()].filter((v) => v === "No postal address").length;
    // Direct mail: one piece per household, sent to the member with the highest lifetime value.
    let final = eligible;
    if (channel === "direct_mail") {
      const lead = new Map<string, ProfileLite>();
      for (const r of eligible) {
        const cur = lead.get(r.householdId);
        if (!cur || r.clv > cur.clv) lead.set(r.householdId, r);
      }
      final = eligible.filter((r) => lead.get(r.householdId) === r);
      for (const r of eligible) if (lead.get(r.householdId) !== r) status.set(r.id, `Same household as ${lead.get(r.householdId)!.id}`);
    }
    const householdsMerged = eligible.length - final.length;
    const sourceRecords = final.reduce((s, r) => s + r.records, 0);
    const conflicts = base.filter((r) => r.consentConflict).length;
    const byRegion = allRegions.map((g) => ({ label: g, value: final.filter((r) => r.region === g).length })).filter((x) => x.value > 0);
    return { base, eligible, final, status, removedConsent, removedAddress, householdsMerged, sourceRecords, conflicts, byRegion, value: final.reduce((s, r) => s + r.clv, 0) };
  }, [rows, ontology, segIds, cats, regions, minClv, channel, consentPolicy, allRegions]);

  if (!rows || !result) return <div className="h-96 animate-pulse rounded-2xl bg-panel-2/40" aria-label="Loading" />;
  const toggle = (list: string[], set: (x: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const tooSmall = k > 0 && result.final.length > 0 && result.final.length < k;
  const finalSize = result.final.length;

  const csvCell = (v: string | number) => {
    const t = String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const exportCsv = () => {
    const header = ["customer_id", "segment", "region", "lifetime_value_eur", "next_best_action_rule", "next_best_action"];
    const lines = result.final.map((r) => [r.id, r.segment, r.region ?? "", Math.round(r.clv), r.nbaRule, r.nba].map(csvCell).join(","));
    const file = `audience-${channel}-${new Date().toISOString().slice(0, 10)}.csv`;
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file;
    document.body.appendChild(a); // Firefox needs the link in the document
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000); // revoking at once can cancel the download in Safari
    setExported(`Downloaded ${file} with ${num(lines.length)} ${lines.length === 1 ? "profile" : "profiles"}. Check your downloads folder.`);
  };
  const disabledReason = finalSize === 0 ? "Nobody is ready to activate yet. Loosen a filter or pick another channel." : tooSmall ? `Only ${finalSize} ${finalSize === 1 ? "person qualifies" : "people qualify"}. The minimum group size policy for your role blocks exports under ${k}, so nobody can be singled out.` : null;
  const listed = (showRemoved ? result.base : result.final).slice().sort((x, y) => y.clv - x.clv);
  const pages = Math.max(1, Math.ceil(listed.length / PAGE));
  const shown = listed.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <div className="grid gap-6 xl:grid-cols-[380px_minmax(0,1fr)]">
      <Card title="Define the audience" subtitle={`Building blocks come from the active ontology (${ontology.label.split(" · ")[0]}). Change the ontology and the definitions change with it.`}>
        <div className="flex flex-col gap-5">
          <fieldset>
            <legend className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-faint">Segments (any of)</legend>
            {ontology.segments.length === 0 ? (
              <p className="text-[13px] text-muted">This ontology defines no segments. Switch to v2 or v3.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {ontology.segments.map((s) => (
                  <Pill key={s.id} active={segIds.includes(s.id)} onClick={() => toggle(segIds, setSegIds, s.id)}>
                    <span title={s.definition}>{s.label}</span>
                  </Pill>
                ))}
              </div>
            )}
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-faint">Bought (any of)</legend>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <Pill key={c.id} active={cats.includes(c.id)} onClick={() => toggle(cats, setCats, c.id)}>
                  {c.label}
                </Pill>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-faint">Region (any of)</legend>
            <div className="flex flex-wrap gap-1.5">
              {allRegions.map((g) => (
                <Pill key={g} active={regions.includes(g)} onClick={() => toggle(regions, setRegions, g)}>
                  {g}
                </Pill>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className="mb-2 block text-[12px] font-semibold uppercase tracking-wider text-faint">Minimum lifetime value: {eur(minClv)}</span>
            <input type="range" min={0} max={3000} step={100} value={minClv} onChange={(e) => setMinClv(Number(e.target.value))} className="w-full accent-[#e5218f]" />
          </label>
          <fieldset>
            <legend className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-faint">Channel</legend>
            <div className="flex flex-col gap-1.5">
              {CHANNELS.map((c) => (
                <label key={c.id} className={`flex cursor-pointer items-start gap-2 rounded-xl border-[1.5px] px-3 py-2 text-[13px] ${channel === c.id ? "border-fg bg-[#ffb3dc]" : "border-line"}`}>
                  <input type="radio" name="channel" checked={channel === c.id} onChange={() => setChannel(c.id)} className="mt-1 accent-[#e5218f]" />
                  <span>
                    <span className="text-fg">{c.label}</span>
                    <span className="block text-[12px] text-muted">{c.note}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </Card>

      <div className="flex min-w-0 flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Matching profiles" value={num(result.base.length)} sub={`${num(result.sourceRecords)} source records behind the eligible ones`} />
          <Stat label="Ready to activate" value={num(finalSize)} sub={channel === "email" ? `${num(result.removedConsent)} removed for consent` : channel === "direct_mail" ? `${num(result.householdsMerged)} household duplicates folded` : "with a matchable email"} tone="brand" />
          <Stat label="Audience lifetime value" value={eur(result.value)} sub="Sum of CLV across the eligible audience" />
          <Stat label="Consent conflicts caught" value={num(result.conflicts)} sub="Opted in somewhere, opted out elsewhere" tone={result.conflicts ? "warn" : undefined} />
        </div>

        <Card title="Governance applied" action={<ShieldCheck size={18} className="text-s3" aria-hidden />}>
          <ul className="flex flex-col gap-2 text-[13.5px]">
            <li className="flex items-start gap-2">
              {channel === "email" ? (consentPolicy ? <Badge tone="good">✓ Applied</Badge> : <Badge tone="bad">✕ Missing</Badge>) : <Badge>Not needed</Badge>}
              <span className="text-muted">
                <span className="text-fg">Consent for activation.</span> {consentPolicy ? consentPolicy.description : "The active ontology has no consent policy. This audience would include people who unsubscribed. Switch to v3."}
              </span>
            </li>
            <li className="flex items-start gap-2">
              {tooSmall ? <Badge tone="warn">! Blocked</Badge> : <Badge tone={k ? "good" : "neutral"}>{k ? "✓ Passed" : "Not set"}</Badge>}
              <span className="text-muted">
                <span className="text-fg">Minimum group size.</span> {k ? `Audiences under ${k} people cannot be exported, to prevent singling anyone out.` : "No minimum size policy for your role."}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Badge tone="good">✓ Applied</Badge>
              <span className="text-muted">
                <span className="text-fg">Export minimisation.</span> The file holds profile IDs and attributes only. Contact details are joined inside the activation platform, never in a spreadsheet.
              </span>
            </li>
          </ul>
          <button
            type="button"
            onClick={exportCsv}
            disabled={disabledReason !== null}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-fg px-4 py-2 text-[13.5px] font-semibold text-paper transition hover:bg-pink hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download size={15} aria-hidden /> Export {num(finalSize)} profile IDs as CSV
          </button>
          {disabledReason && <p className="mt-2 text-[12.5px] font-medium text-fg">{disabledReason}</p>}
          {exported && (
            <p role="status" className="mt-2 text-[12.5px] font-bold text-s3">
              ✓ {exported}
            </p>
          )}
        </Card>

        <Card title="Eligible audience by region">
          {result.byRegion.length ? <SimpleBars data={result.byRegion} horizontal height={Math.max(160, result.byRegion.length * 30)} name="Profiles" /> : <p className="text-[13px] text-muted">No one matches yet. Loosen a filter.</p>}
        </Card>

        <Card
          title={showRemoved ? `Everyone who matches (${num(result.base.length)})` : `Who is in the audience (${num(finalSize)})`}
          subtitle="Sorted by lifetime value. Personal data is masked for your role, exactly as in the export."
          action={
            <div className="flex gap-1.5">
              <Pill active={!showRemoved} onClick={() => setShowRemoved(false)}>
                In the audience
              </Pill>
              <Pill active={showRemoved} onClick={() => setShowRemoved(true)}>
                Include removed ({num(result.base.length - finalSize)})
              </Pill>
            </div>
          }
        >
          {listed.length === 0 ? (
            <p className="text-[13px] text-muted">No one matches yet. Loosen a filter.</p>
          ) : (
            <>
              <Table
                dense
                columns={["Profile", "Name", "Segment", "Region", "Lifetime value", "Next best action", "Status"]}
                rows={shown.map((r) => {
                  const why = result.status.get(r.id);
                  return [
                    <Link key="id" href={`/customers/${r.id}`} className="whitespace-nowrap font-bold underline decoration-pink decoration-2 underline-offset-2">
                      {r.id}
                    </Link>,
                    <span key="n">{r.name}</span>,
                    <span key="s">{r.segment}</span>,
                    <span key="r">{r.region ?? "Unknown"}</span>,
                    <span key="c" className="tabular-nums">
                      {eur(r.clv)}
                    </span>,
                    <span key="a" className="block min-w-[180px] text-muted">
                      <span className="mr-1 font-bold text-fg">{r.nbaRule}</span>
                      {r.nba}
                    </span>,
                    why ? <Badge key="st" tone="warn">{why}</Badge> : <Badge key="st" tone="good">✓ Included</Badge>,
                  ];
                })}
              />
              {pages > 1 && (
                <div className="mt-3 flex items-center justify-between text-[12.5px] text-muted">
                  <span>
                    {num(page * PAGE + 1)} to {num(Math.min(listed.length, page * PAGE + PAGE))} of {num(listed.length)}
                  </span>
                  <span className="flex gap-1.5">
                    <Pill active={false} onClick={() => setPage(Math.max(0, page - 1))}>
                      Previous
                    </Pill>
                    <Pill active={false} onClick={() => setPage(Math.min(pages - 1, page + 1))}>
                      Next
                    </Pill>
                  </span>
                </div>
              )}
            </>
          )}
        </Card>

        <Card title="Where the next best actions come from" subtitle="A fixed catalogue of deterministic rules, checked top to bottom when the profiles are built. The first rule that applies wins. No AI is involved, so the same customer always gets the same action.">
          <Table dense columns={["Rule", "Action type", "Applies when", "In this audience"]} rows={NBA_RULES.map((r) => [<span key="i" className="font-bold">{r.id}</span>, <span key="l">{r.label}</span>, <span key="w" className="text-muted">{r.when}</span>, <span key="n" className="tabular-nums">{num(result.final.filter((x) => x.nbaRule === r.id).length)}</span>])} />
        </Card>
      </div>
    </div>
  );
}
