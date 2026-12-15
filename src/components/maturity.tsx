"use client";

import clsx from "clsx";
import { useState } from "react";
import type { EvalRun } from "@/lib/evals/runner";
import { MATURITY } from "@/lib/ontology/maturity";
import { SERIES } from "./charts";

/**
 * Three tiles, one per maturity level, that say in plain words what the agent has to work with.
 * With `runs`, each tile shows the eval score and can be opened to list what the level added and
 * which golden questions flipped from fail to pass.
 */
export function MaturityTiles({ runs, openable = true }: { runs: EvalRun[]; openable?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {MATURITY.map((m, i) => {
        const r = runs.find((x) => x.ontologyId === m.ontologyId);
        const prev = i > 0 ? runs.find((x) => x.ontologyId === MATURITY[i - 1].ontologyId) : undefined;
        const flipped = r ? r.cases.filter((c) => c.passed && !(prev ? prev.cases.find((p) => p.id === c.id)?.passed : false)) : [];
        const isOpen = open === m.ontologyId;
        return (
          <div key={m.ontologyId} className="riso-card flex flex-col rounded-[22px] p-5">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[i] }} aria-hidden />
              <p className="text-[12px] font-bold uppercase tracking-wider text-muted">Level {m.level}</p>
            </div>
            <p className="mt-1 text-[17px] font-bold text-fg">{m.name}</p>
            {r && (
              <p className="mt-2 font-display text-4xl tabular-nums text-fg">
                {Math.round(r.score * 100)}%<span className="ml-2 font-sans text-[13px] font-medium text-muted">{r.passed} of {r.total} correct</span>
              </p>
            )}
            <p className="mt-3 text-[13.5px] leading-snug text-fg">{m.has}</p>
            <p className="mt-2 text-[13px] leading-snug text-muted">{m.gap}</p>
            <div className={clsx("mt-3 rounded-xl border-[1.5px] px-3 py-2 text-[12.5px]", m.example.good ? "border-fg bg-[#9fe3c0]/50" : "border-fg/30 bg-panel-2")}>
              <p className="italic text-fg">“{m.example.question}”</p>
              <p className="mt-0.5 text-muted">{m.example.outcome}</p>
            </div>
            {openable && (
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : m.ontologyId)}
                aria-expanded={isOpen}
                className="mt-3 self-start rounded-full border-2 border-fg/30 px-3 py-1 text-[12.5px] font-bold text-fg hover:border-fg"
              >
                {isOpen ? "Hide what changed" : i === 0 ? "What this level contains" : `What level ${m.level} added`}
              </button>
            )}
            {isOpen && (
              <div className="mt-3 border-t border-line pt-3 text-[12.5px]">
                <ul className="list-disc space-y-1 pl-4 text-fg">
                  {m.adds.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                {r && flipped.length > 0 && (
                  <>
                    <p className="mt-3 font-bold text-fg">{i === 0 ? `Answered correctly (${flipped.length})` : `Now correct, failed at level ${m.level - 1} (${flipped.length})`}</p>
                    <ul className="mt-1 space-y-0.5 text-muted">
                      {flipped.map((c) => (
                        <li key={c.id}>
                          <span className="font-mono text-faint">{c.id}</span> {c.question}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
