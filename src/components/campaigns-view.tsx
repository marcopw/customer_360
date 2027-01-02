"use client";

/**
 * Campaigns on /strategy/plan (issue #56, slice 4.3): past and running campaigns on the calendar. Each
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

export const MEASURED: Record<CampaignMeasure["verdict"], { label: string; tone: "good" | "bad" | "warn" | "neutral" }> = {
  worked: { label: "Worked", tone: "good" },
  no_effect: { label: "No effect", tone: "neutral" },
  inconclusive: { label: "Inconclusive", tone: "warn" },
  hurt: { label: "Hurt", tone: "bad" },
};

function Measured({ m }: { m: CampaignMeasure }) {
  const v = MEASURED[m.verdict];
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

/** The campaigns on the calendar, each read against its holdout when it has one. Null while loading. */
export function useCampaigns() {
  const { post } = useApp();
  const [state, setState] = useState<{ rows: CampaignRow[] | null; error: string | null }>({ rows: null, error: null });
  useEffect(() => {
    let live = true;
    post<{ campaigns: CampaignRow[] }>("/api/strategy/campaigns", {})
      .then((r) => live && setState({ rows: r.campaigns, error: null }))
      .catch((e) => live && setState({ rows: null, error: e instanceof Error ? e.message : "Request failed" }));
    return () => {
      live = false;
    };
  }, [post]);
  return state;
}

export function CampaignDetail({ row }: { row: CampaignRow }) {
  return (
    <div>
      <Measured m={row.measured!} />
      <p className="mt-3 text-[13px] text-muted">
        Sent {day(row.start)}. Read against customers held out at random, never before and after. Return is on margin: extra margin less the cost, divided by the cost.
      </p>
    </div>
  );
}
