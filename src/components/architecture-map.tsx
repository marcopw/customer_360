"use client";

import clsx from "clsx";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ALL_COMPONENTS, GROUPS, LAYERS, QUESTIONS, questionById, type Component, type QuestionId } from "@/lib/architecture";
import { Badge, Card, Pill } from "./ui";

type View = "business" | "technical";

const byId = new Map(ALL_COMPONENTS.map((c) => [c.id, c]));
const dependents = (id: string) => ALL_COMPONENTS.filter((c) => c.dependsOn.includes(id)).map((c) => c.id);

/** Direct neighbours only: what a component reads from, and what reads from it. Transitive chains light up almost everything. */
function chain(id: string): { up: Set<string>; down: Set<string> } {
  return { up: new Set(byId.get(id)?.dependsOn ?? []), down: new Set(dependents(id)) };
}

const INK: Record<string, string> = { strategy: "bg-s2", foundation: "bg-pink", customer: "bg-teal", ai: "bg-yellow", trust: "bg-[#b8a9ff]" };

export function ArchitectureMap() {
  const [view, setView] = useState<View>("business");
  const [selected, setSelected] = useState<string | null>(null);
  const [question, setQuestion] = useState<QuestionId | null>(null);

  const rel = useMemo(() => (selected ? chain(selected) : null), [selected]);
  const sel = selected ? byId.get(selected) : undefined;

  const state = (c: Component): "selected" | "up" | "down" | "match" | "dim" | "normal" => {
    if (selected) {
      if (c.id === selected) return "selected";
      if (rel?.up.has(c.id)) return "up";
      if (rel?.down.has(c.id)) return "down";
      return "dim";
    }
    if (question) return c.answers.includes(question) ? "match" : "dim";
    return "normal";
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="mb-2 text-[12px] font-bold uppercase tracking-[0.14em] text-muted">Read it as</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="View">
              <Pill active={view === "business"} onClick={() => setView("business")}>
                Business
              </Pill>
              <Pill active={view === "technical"} onClick={() => setView("technical")}>
                Technical
              </Pill>
            </div>
          </div>
          <div className="lg:max-w-[70%]">
            <p className="mb-2 text-[12px] font-bold uppercase tracking-[0.14em] text-muted">Show what answers a question</p>
            <div className="flex flex-wrap gap-1.5">
              {QUESTIONS.map((q) => (
                <Pill
                  key={q.id}
                  active={question === q.id}
                  onClick={() => {
                    setSelected(null);
                    setQuestion(question === q.id ? null : q.id);
                  }}
                >
                  <span title={q.question}>{q.id}</span>
                </Pill>
              ))}
            </div>
            <p className="mt-2 min-h-[20px] text-[13px] font-medium text-fg">{question ? questionById(question).question : selected ? "" : "Pick a question, or click any block to see what it needs and what needs it."}</p>
          </div>
        </div>
      </Card>

      <div className="scrollbar-thin overflow-x-auto">
        <div className="grid min-w-[1120px] grid-cols-[130px_repeat(5,minmax(0,1fr))] gap-3">
          <div />
          {GROUPS.map((g) => (
            <div key={g.id} className="rounded-[18px] border-2 border-fg bg-panel p-3">
              <p className="flex items-center gap-2 font-display text-[16px] text-fg">
                <span className={clsx("h-3 w-3 rounded-full", INK[g.id])} aria-hidden />
                {g.label}
              </p>
              <p className="mt-1 text-[12.5px] leading-snug text-muted">{view === "business" ? g.business : g.technical}</p>
            </div>
          ))}

          {LAYERS.map((l) => (
            <Row key={l.id} label={l.label} sub={view === "business" ? l.business : l.technical}>
              {GROUPS.map((g) => (
                <div key={g.id} className={clsx("flex flex-col gap-2 rounded-[18px] p-2", l.id === "sources" ? "bg-fg/[0.04]" : "bg-fg/[0.06]")}>
                  {ALL_COMPONENTS.filter((c) => c.layer === l.id && c.group === g.id).map((c) => (
                    <Tile key={c.id} c={c} view={view} state={state(c)} onClick={() => setSelected(selected === c.id ? null : c.id)} />
                  ))}
                </div>
              ))}
            </Row>
          ))}
        </div>
      </div>

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] font-medium text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-5 rounded border-2 border-fg bg-yellow" aria-hidden /> selected
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-5 rounded border-2 border-fg bg-teal/60" aria-hidden /> what it needs
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-5 rounded border-2 border-fg bg-pink/50" aria-hidden /> what needs it
        </span>
        {ALL_COMPONENTS.some((c) => c.status !== "built") && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-5 rounded border-2 border-dashed border-fg" aria-hidden /> planned
          </span>
        )}
      </p>

      {sel && <Detail c={sel} up={rel!.up} down={rel!.down} onPick={setSelected} />}
    </div>
  );
}

function Row({ label, sub, children }: { label: string; sub: string; children: React.ReactNode }) {
  return (
    <>
      <div className="flex flex-col justify-center pr-1">
        <p className="font-display text-[15px] text-fg">{label}</p>
        <p className="text-[12px] leading-snug text-muted">{sub}</p>
      </div>
      {children}
    </>
  );
}

function Tile({ c, view, state, onClick }: { c: Component; view: View; state: string; onClick: () => void }) {
  const planned = c.status !== "built";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={state === "selected"}
      className={clsx(
        "rounded-[14px] border-2 border-fg px-3 py-2 text-left transition",
        planned && "border-dashed",
        state === "selected" && "bg-yellow shadow-[4px_4px_0_0_var(--color-fg)]",
        state === "up" && "bg-teal/60",
        state === "down" && "bg-pink/50",
        state === "match" && "bg-yellow/80",
        state === "dim" && "opacity-30",
        (state === "normal" || state === "dim") && "bg-panel hover:bg-yellow/40",
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="text-[13.5px] font-bold leading-tight text-fg">{c.label}</span>
        {planned && <span className="shrink-0 rounded-full border border-fg px-1.5 text-[10.5px] font-bold text-fg">{c.status}</span>}
      </span>
      {c.layer !== "sources" && (
        <span className="mt-1 block text-[12px] leading-snug text-muted">
          {view === "business" ? (
            c.answers.length ? <span className="font-bold text-fg">{c.answers.join(" · ")}</span> : null
          ) : (
            <span className="font-mono text-[11px]">{c.code}</span>
          )}
        </span>
      )}
    </button>
  );
}

function Detail({ c, up, down, onPick }: { c: Component; up: Set<string>; down: Set<string>; onPick: (id: string) => void }) {
  const list = (ids: Set<string>) =>
    ids.size ? (
      <span className="flex flex-wrap gap-1.5">
        {[...ids].map((id) => (
          <button key={id} type="button" onClick={() => onPick(id)} className="rounded-full border-2 border-fg bg-panel px-2 py-0.5 text-[12px] font-bold text-fg hover:bg-yellow">
            {byId.get(id)?.label}
            <span className="ml-1 font-medium text-muted">{LAYERS.find((l) => l.id === byId.get(id)?.layer)?.label.toLowerCase()}</span>
          </button>
        ))}
      </span>
    ) : (
      <span className="text-muted">Nothing</span>
    );
  return (
    <Card
      title={c.label}
      subtitle={`${GROUPS.find((g) => g.id === c.group)?.label} · ${LAYERS.find((l) => l.id === c.layer)?.label}`}
      action={c.status === "built" ? <Badge tone="good">Built</Badge> : <Badge tone="warn">Planned, {c.status}</Badge>}
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <dl className="grid content-start gap-x-4 gap-y-2.5 text-[13.5px] sm:grid-cols-[140px_1fr]">
          <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">For the business</dt>
          <dd className="text-fg">{c.business}</dd>
          <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">Answers</dt>
          <dd className="flex flex-col gap-1">
            {c.answers.length ? (
              c.answers.map((q) => (
                <Link key={q} href={`/about#${q.toLowerCase()}`} className="text-fg hover:underline">
                  <span className="mr-1 rounded-full bg-yellow px-1.5 py-0.5 text-[11.5px] font-bold">{q}</span>
                  {questionById(q).question}
                </Link>
              ))
            ) : (
              <span className="text-muted">Supplies data to the blocks above it</span>
            )}
          </dd>
          {c.href && (
            <>
              <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">See it</dt>
              <dd>
                <Link href={c.href} className="font-bold text-brand hover:underline">
                  Open {c.href}
                </Link>
              </dd>
            </>
          )}
        </dl>
        <dl className="grid content-start gap-x-4 gap-y-2.5 text-[13.5px] sm:grid-cols-[140px_1fr]">
          <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">Technology</dt>
          <dd className="text-fg">{c.tech}</dd>
          <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">Code</dt>
          <dd className="font-mono text-[12px] text-fg">{c.code}</dd>
          {c.reads.length > 0 && (
            <>
              <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">Reads</dt>
              <dd className="font-mono text-[12px] text-fg">{c.reads.join(", ")}</dd>
            </>
          )}
          {c.writes.length > 0 && (
            <>
              <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">Writes</dt>
              <dd className="font-mono text-[12px] text-fg">{c.writes.join(", ")}</dd>
            </>
          )}
          <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">Needs</dt>
          <dd>{list(up)}</dd>
          <dt className="font-bold uppercase tracking-[0.1em] text-[11.5px] text-muted">Needed by</dt>
          <dd>{list(down)}</dd>
        </dl>
      </div>
    </Card>
  );
}
