"use client";

import Link from "next/link";
import type { Incident } from "@/lib/quality/monitor";
import { Badge } from "./ui";
import type { useStrategy } from "./use-strategy";

export const LINK = "font-bold text-fg underline decoration-pink decoration-2 underline-offset-4 hover:text-brand";

/** An open incident on a table the strategy figures are built from. Shown on every strategy screen with Kestrel figures. */
export function IncidentNote({ incidents }: { incidents: Incident[] }) {
  if (!incidents.length) return null;
  return (
    <div role="note" className="mb-6 rounded-2xl border-2 border-fg bg-yellow/70 px-4 py-3 text-[14px] leading-snug text-fg">
      {incidents.map((i) => (
        <p key={i.id}>
          <b>These figures are provisional.</b> {i.title}, open since {i.start}. <Link href="/quality#incidents" className="font-bold underline underline-offset-4">See the incident</Link>
        </p>
      ))}
    </div>
  );
}

/** Which model the figures come from. */
export function ModelBadges({ s }: { s: ReturnType<typeof useStrategy> }) {
  return (
    <>
      <Badge tone="brand">{s.failed ? "Shipped model: yours could not be computed" : s.active ? `Your model ${s.active.version}` : `Model ${s.model.version}`}</Badge>
      <Badge>Data up to {s.tree.asOf}</Badge>
    </>
  );
}

export const Loading = ({ label }: { label: string }) => <div className="h-64 animate-pulse rounded-[22px] bg-panel-2/60" aria-label={label} role="status" />;
