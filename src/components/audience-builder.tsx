"use client";

import { Download, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CATEGORIES } from "@/lib/data/reference";
import type { Condition, Ontology } from "@/lib/ontology/types";
import type { ProfileLite } from "@/lib/profile/types";
import { SimpleBars } from "./charts";
import { useApp } from "./providers";
import { Badge, Card, gbp, num, Pill, Stat } from "./ui";

type Channel = "email" | "paid_social" | "direct_mail";
const CHANNELS: { id: Channel; label: string; note: string }[] = [
  { id: "email", label: "Email", note: "Requires provable email consent (PECR)." },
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

  useEffect(() => {
    post<{ rows: ProfileLite[] }>("/api/customers").then((d) => setRows(d.rows));
  }, [post, role, ontology.id]);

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
    let eligible = base;
    let removedConsent = 0;
    let removedAddress = 0;
    let householdsMerged = 0;
    if (channel === "email") {
      if (consentPolicy) {
        eligible = base.filter((r) => r.emailConsent);
        removedConsent = base.length - eligible.length;
      }
      eligible = eligible.filter((r) => r.email);
    } else if (channel === "direct_mail") {
      eligible = base.filter((r) => r.postcode);
      removedAddress = base.length - eligible.length;
    } else {
      eligible = base.filter((r) => r.email);
    }
    const sourceRecords = eligible.reduce((s, r) => s + r.records, 0);
    if (channel === "direct_mail") householdsMerged = eligible.length - new Set(eligible.map((r) => r.householdId)).size;
    const conflicts = base.filter((r) => r.consentConflict).length;
    const byRegion = allRegions.map((g) => ({ label: g, value: eligible.filter((r) => r.region === g).length })).filter((x) => x.value > 0);
    return { base, eligible, removedConsent, removedAddress, householdsMerged, sourceRecords, conflicts, byRegion, value: eligible.reduce((s, r) => s + r.clv, 0) };
  }, [rows, ontology, segIds, cats, regions, minClv, channel, consentPolicy, allRegions]);

  if (!rows || !result) return <div className="h-96 animate-pulse rounded-2xl bg-panel-2/40" aria-label="Loading" />;
  const toggle = (list: string[], set: (x: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const tooSmall = k > 0 && result.eligible.length > 0 && result.eligible.length < k;
  const finalSize = channel === "direct_mail" ? result.eligible.length - result.householdsMerged : result.eligible.length;

  const exportCsv = () => {
    const header = "customer_id,segment,region,lifetime_value_gbp,next_best_action";
    const lines = result.eligible.map((r) => [r.id, r.segment, r.region ?? "", Math.round(r.clv), `"${r.nba}"`].join(","));
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `audience-${channel}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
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
            <span className="mb-2 block text-[12px] font-semibold uppercase tracking-wider text-faint">Minimum lifetime value: {gbp(minClv)}</span>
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

      <div className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Matching profiles" value={num(result.base.length)} sub={`${num(result.sourceRecords)} source records behind the eligible ones`} />
          <Stat label="Ready to activate" value={num(finalSize)} sub={channel === "email" ? `${num(result.removedConsent)} removed for consent` : channel === "direct_mail" ? `${num(result.householdsMerged)} household duplicates folded` : "with a matchable email"} tone="brand" />
          <Stat label="Audience lifetime value" value={gbp(result.value)} sub="Sum of CLV across the eligible audience" />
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
            disabled={tooSmall || finalSize === 0}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-fg px-4 py-2 text-[13.5px] font-semibold text-paper transition hover:bg-pink hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download size={15} aria-hidden /> Export {num(result.eligible.length)} profile IDs as CSV
          </button>
        </Card>

        <Card title="Eligible audience by region">
          {result.byRegion.length ? <SimpleBars data={result.byRegion} horizontal height={Math.max(160, result.byRegion.length * 30)} name="Profiles" /> : <p className="text-[13px] text-muted">No one matches yet. Loosen a filter.</p>}
        </Card>
      </div>
    </div>
  );
}
