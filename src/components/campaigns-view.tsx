"use client";

/**
 * Campaigns tab of /strategy (issue #56, slice 4.3): past and running campaigns on the calendar. Each
 * one with a random holdout is read against it (the measure operator, ADR 0039); the others are listed
 * with the reason no uplift is claimed.
 */
import { useEffect, useState } from "react";
import type { CampaignRow } from "@/lib/agent/measure";
import type { CampaignMeasure } from "@/lib/agent/types";
import { Badge } from "./ui";
import { useApp } from "./providers";

const n3 = (v: number) => v.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const eur = (v: number) => `${v < 0 ? "−" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("nl-NL")}`;
const pct = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(Math.round(v * 100))}%`;
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const daysLeft = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const VERDICT: Record<CampaignMeasure["verdict"], { label: string; tone: "good" | "bad" | "warn" | "neutral" }> = {
  worked: { label: "Worked", tone: "good" },
  no_effect: { label: "No effect", tone: "neutral" },
  inconclusive: { label: "Inconclusive", tone: "warn" },
  hurt: { label: "Hurt", tone: "bad" },
};

function Measured({ m }: { m: CampaignMeasure }) {
  const v = VERDICT[m.verdict];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={v.tone}>{v.label}</Badge>
        <Badge tone={m.grade === "Tested" ? "good" : "neutral"}>{m.grade}</Badge>
        {m.running && <Badge tone="warn">Running</Badge>}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[13px]">
        <dt className="text-muted">Audience</dt>
        <dd>
          {m.treated.toLocaleString("nl-NL")} got it, {m.heldOut.toLocaleString("nl-NL")} held out at random
        </dd>
        <dt className="text-muted">Uplift</dt>
        <dd>
          <b>{n3(m.diff)}</b> {m.metric} ({n3(m.low)} to {n3(m.high)})
        </dd>
        <dt className="text-muted">Return</dt>
        <dd>
          {m.roi && m.euros && m.costEur !== null ? (
            <>
              <b>{pct(m.roi.point)}</b> on margin ({pct(m.roi.low)} to {pct(m.roi.high)}): {eur(m.euros.point)} margin against {eur(m.costEur)} cost
            </>
          ) : (
            <span className="text-muted">No cost or margin in the model</span>
          )}
        </dd>
        <dt className="text-muted">Read</dt>
        <dd>
          {day(m.from)} to {day(m.to)}
          {m.running && <span className="text-muted"> · review on {day(m.review)}, {daysLeft(m.to, m.review)} days of data still to come</span>}
        </dd>
      </dl>
      {m.verdict === "no_effect" && m.before.treated > 0 && m.treatedMean > m.before.treated * 1.1 && (
        <p className="text-[12.5px] text-muted">
          Before and after looks like a win ({n3(m.before.treated)} → {n3(m.treatedMean)}), but the holdout rose as much ({n3(m.before.holdout)} → {n3(m.holdoutMean)}).
        </p>
      )}
    </div>
  );
}

export function CampaignsView() {
  const { post, role } = useApp();
  const [rows, setRows] = useState<CampaignRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    post<{ campaigns: CampaignRow[] }>("/api/strategy/campaigns", {})
      .then((r) => live && setRows(r.campaigns))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Request failed"));
    return () => {
      live = false;
    };
  }, [post, role]);

  const measured = rows?.filter((r) => r.measured) ?? [];
  const others = rows?.filter((r) => !r.measured) ?? [];
  return (
    <div className="riso-card min-w-0 rounded-[22px] p-5">
      <p className="text-[13px] text-muted">Every campaign is read against customers held out at random, never before and after. Return is on margin: extra margin less the cost, divided by the cost.</p>
      {error && <p className="mt-3 text-[13px] text-s8">{error}</p>}
      {!rows && !error && <p className="mt-3 text-[13px] text-muted">Reading campaigns…</p>}
      <ul className="mt-4 flex flex-col gap-4">
        {measured.map((r) => (
          <li key={r.id} className="grid gap-2 border-t border-line pt-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <div>
              <p className="font-bold">{r.name}</p>
              <p className="text-[12.5px] text-muted">
                {r.country ?? "All countries"} · sent {day(r.start)}
              </p>
            </div>
            <Measured m={r.measured!} />
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <div className="mt-5 border-t border-line pt-3">
          <h4 className="text-[13px] font-bold uppercase tracking-[0.08em] text-muted">Without a random holdout: no uplift claimed</h4>
          <ul className="mt-2 flex flex-col gap-1 text-[13px]">
            {others.map((r) => (
              <li key={r.id}>
                <b>{r.name}</b> <span className="text-muted">· {r.country ?? "all countries"} · sent {day(r.start)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
