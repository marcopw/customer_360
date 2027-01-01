"use client";

import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { TimelineEvent } from "@/lib/profile/types";

/** Every event in one sequence. An event with more behind it opens in place. */
export function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <>
      <p className="mb-3 text-[12px] text-faint">
        {events.length} {events.length === 1 ? "event" : "events"}, newest first. Times are in UTC.
      </p>
      <ol className="relative max-h-[460px] overflow-y-auto scrollbar-thin pr-1">
        {events.map((e, i) => (
          <Event key={i} id={`timeline-event-${i}`} event={e} />
        ))}
      </ol>
    </>
  );
}

function Event({ id, event: e }: { id: string; event: TimelineEvent }) {
  const [open, setOpen] = useState(false);
  const more = e.facts.length > 0 || (e.steps?.length ?? 0) > 0;
  const line = (
    <>
      <span className="block text-[11.5px] text-faint">
        {e.ts.slice(0, 10)} · {e.system}
      </span>
      <span className="block text-[13.5px] text-fg">
        {e.type} <span className="text-muted">· {e.detail}</span>
      </span>
    </>
  );
  return (
    <li className="relative ml-2 border-l-2 border-fg/20 pb-3 pl-4">
      <span className={clsx("absolute -left-[8px] top-1.5 h-3.5 w-3.5 rounded-full border-2 border-fg", open ? "bg-yellow" : "bg-pink")} aria-hidden />
      {more ? (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id} className="flex w-full items-center justify-between gap-3 rounded-lg px-1.5 py-0.5 text-left hover:bg-panel-2">
          <span className="min-w-0">{line}</span>
          <ChevronDown size={15} className={clsx("shrink-0 text-faint transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      ) : (
        <div className="px-1.5 py-0.5">{line}</div>
      )}
      {open && (
        <div id={id} className="ml-1.5 mt-1.5 rounded-xl border-[1.5px] border-fg/25 bg-panel-2/60 px-3 py-2 text-[12.5px]">
          {e.steps && (
            <ol className="flex flex-col gap-0.5">
              {e.steps.map((s, i) => (
                <li key={i} className="flex gap-3">
                  <span className="font-mono text-[11.5px] leading-[1.6] text-faint">{s.time}</span>
                  <span className="text-fg">{s.label}</span>
                </li>
              ))}
            </ol>
          )}
          {e.facts.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
              {e.facts.map((f) => (
                <div key={f.label} className="contents">
                  <dt className="text-muted">{f.label}</dt>
                  <dd className="text-fg first-letter:uppercase">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </li>
  );
}
