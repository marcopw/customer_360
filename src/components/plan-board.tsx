"use client";

/**
 * One board from option to result (ADR 0057): what the app suggests, what waits for approval, what was
 * approved or runs, and what was measured. Every card names the driver it has to move; the chosen card
 * opens in full below the board.
 */
import clsx from "clsx";
import { type ReactNode, useRef, useState } from "react";
import { proposerFor, type Decision } from "@/lib/strategy/decisions";
import type { TreeArtifact } from "@/lib/strategy/tree";
import type { StrategyModel } from "@/lib/strategy/types";
import { CampaignDetail, MEASURED, useCampaigns } from "./campaigns-view";
import { DecisionDetail, LogTools } from "./decision-log";
import { OptionDetail, useOptions, VERDICT } from "./options-memo";
import { useApp } from "./providers";
import { Loading } from "./strategy-parts";
import { Badge } from "./ui";
import { type StrategyState, useStrategy } from "./use-strategy";

const eur = (v: number) => `${v < 0 ? "−\u2060" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("nl-NL")}`;
const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function PlanBoard({ shipped, shippedModel, focus, country: initial }: { shipped: TreeArtifact; shippedModel: StrategyModel; focus?: "options" | "decisions" | "campaigns"; country?: string }) {
  const s = useStrategy(shipped, shippedModel);
  if (!s.ready) return <Loading label="Reading your strategy model" />;
  return <Board s={s} focus={focus} initial={initial} />;
}

function Board({ s, focus, initial }: { s: StrategyState; focus?: string; initial?: string }) {
  const { role } = useApp();
  const [country, setCountry] = useState(initial ?? s.tree.countries[0]?.name ?? "");
  const proposer = proposerFor(s.model, role);
  const options = useOptions(country, proposer);
  const campaigns = useCampaigns();
  const [chosen, setChosen] = useState<string | null>(null);
  const detail = useRef<HTMLElement>(null);

  const decisions = s.log.decisions;
  const proposed = decisions.filter((d) => d.status === "proposed");
  const approved = decisions.filter((d) => d.status === "approved");
  const rejected = decisions.filter((d) => d.status === "rejected");
  const measured = campaigns.rows?.filter((r) => r.measured) ?? [];
  const running = measured.filter((r) => r.measured!.running);
  const done = measured.filter((r) => !r.measured!.running);
  const unread = campaigns.rows?.filter((r) => !r.measured) ?? [];

  const first = { options: options.lines[0] && `o:${options.lines[0].leverId}`, decisions: proposed[0] && `d:${proposed[0].id}`, campaigns: measured[0] && `c:${measured[0].id}` };
  const has = (k: string | null | undefined): k is string => !!k && (options.lines.some((l) => `o:${l.leverId}` === k) || decisions.some((d) => `d:${d.id}` === k) || measured.some((r) => `c:${r.id}` === k));
  const open = [chosen, first[(focus ?? "decisions") as keyof typeof first], first.decisions, first.options].find(has) ?? null;
  const choose = (k: string) => {
    setChosen(k);
    requestAnimationFrame(() => {
      detail.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  };
  const moves = (leverId: string) => {
    const node = s.model.nodes.find((n) => n.id === s.model.levers.find((l) => l.id === leverId)?.nodeId);
    return node ? `Moves ${node.label.toLowerCase()}` : "No longer in the model";
  };
  const people = (d: Decision) => d.plan.audience.reduce((n, a) => n + a.reached + a.heldOut, 0);
  const heldOut = (d: Decision) => d.plan.audience.reduce((n, a) => n + a.heldOut, 0);
  const name = (d: Decision) => `${d.option.label}, ${d.plan.audience.map((a) => a.country).join(" and ") || d.country}`;
  const card = (key: string, title: string, badge: ReactNode, text: string) => <PlanCard key={key} title={title} badge={badge} text={text} on={open === key} onClick={() => choose(key)} />;

  const line = options.lines.find((l) => `o:${l.leverId}` === open);
  const decision = decisions.find((d) => `d:${d.id}` === open);
  const campaign = measured.find((r) => `c:${r.id}` === open);
  const measures = measured.flatMap((r) => (r.measured ? [r.measured] : []));

  return (
    <div className="flex flex-col gap-6">
      <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-4">
        <Lane title="Options" note={proposer === role ? `What you can propose as ${role}` : `The ${proposer}'s options. As ${role} you can read them, not propose one`}>
          <div role="group" aria-label="Country" className="flex flex-wrap gap-1.5">
            {s.tree.countries.map((c) => (
              <button key={c.code} type="button" aria-pressed={c.name === country} aria-label={c.name} onClick={() => (setCountry(c.name), setChosen(null))} className={clsx("min-h-10 rounded-xl border-2 px-3 text-[13.5px] font-bold", c.name === country ? "border-fg bg-fg text-paper" : "border-line text-fg")}>
                {c.code}
              </button>
            ))}
          </div>
          {options.busy && <div className="h-28 animate-pulse rounded-2xl bg-panel-2/60" role="status" aria-label="Sizing the options" />}
          {options.error && <p className="text-[13.5px] text-fg">{options.error}</p>}
          {!options.busy && !options.error && !options.lines.length && <p className="text-[13.5px] text-muted">{options.answer?.text}</p>}
          {options.lines.map((l) => card(`o:${l.leverId}`, l.label, <Badge tone={VERDICT[l.verdict].tone}>{VERDICT[l.verdict].label}</Badge>, `${moves(l.leverId)}.${l.net ? ` Net ${eur(l.net.low)} to ${eur(l.net.high)}.` : " No clean evidence yet."}`))}
        </Lane>
        <Lane title="To approve" note="One person proposes, another approves">
          {proposed.map((d) => card(`d:${d.id}`, name(d), <Badge tone="warn">Proposed</Badge>, `${moves(d.option.leverId)}. ${people(d).toLocaleString("nl-NL")} customers, ${heldOut(d).toLocaleString("nl-NL")} held out.`))}
          {!proposed.length && <Empty>Nothing waits. Open an option and pick it to propose a plan.</Empty>}
        </Lane>
        <Lane title="Approved" note="Nothing counts before its review date">
          {approved.map((d) => card(`d:${d.id}`, name(d), <Badge tone="brand">Approved</Badge>, `${moves(d.option.leverId)}. From ${day(d.plan.start)}, review on ${day(d.plan.review)}.`))}
          {running.map((r) => card(`c:${r.id}`, r.name, <Badge tone="warn">Running</Badge>, `${r.measured!.lever ? `${moves(r.measured!.lever)}. ` : ""}Review on ${day(r.measured!.review)}.`))}
          {!approved.length && !running.length && <Empty>Nothing runs. An approved plan moves here, with its customers and review date.</Empty>}
        </Lane>
        <Lane title="Measured" note="Against customers held out at random">
          {!campaigns.rows && !campaigns.error && <div className="h-28 animate-pulse rounded-2xl bg-panel-2/60" role="status" aria-label="Reading campaigns" />}
          {campaigns.error && <p className="text-[13.5px] text-fg">{campaigns.error}</p>}
          {done.map((r) => {
            const m = r.measured!;
            const net = m.euros && m.costEur !== null ? m.euros.point - m.costEur : null;
            return card(`c:${r.id}`, r.name, <Badge tone={MEASURED[m.verdict].tone}>{MEASURED[m.verdict].label}</Badge>, `${m.lever ? `${moves(m.lever)}. ` : ""}${net === null ? "" : `${net < 0 ? "Lost" : "Made"} ${eur(Math.abs(net))} after cost in the central estimate.`}`);
          })}
          {unread.length > 0 && (
            <details className="text-[13.5px] text-muted">
              <summary className="min-h-8 cursor-pointer font-bold text-fg">{unread.length} without a holdout</summary>
              <p className="mt-1">No effect is claimed for {unread.map((r) => `${r.name} (${r.country ?? "all countries"})`).join(", ")}.</p>
            </details>
          )}
        </Lane>
      </div>

      <section ref={detail} tabIndex={-1} aria-label="The chosen card in full" className="riso-card min-w-0 scroll-mt-24 rounded-[22px] p-5 outline-none">
        {line && (
          <>
            <h2 className="mb-3 text-[19px] font-bold text-fg">{line.label}, {country}</h2>
            <OptionDetail key={`${open}-${country}-${role}`} line={line} others={options.lines} country={country} model={s.model} asOf={s.tree.asOf} proposer={proposer} onLogged={(log) => (s.setLog(log), choose(`d:${log.decisions[0].id}`))} />
          </>
        )}
        {decision && (
          <>
            <h2 className="mb-3 text-[19px] font-bold text-fg">{decision.option.verdict === "test_first" ? "Test" : "Roll out"}: {name(decision)}</h2>
            <DecisionDetail key={decision.id} d={decision} log={s.log} model={s.model} measures={measures} onChange={s.setLog} />
          </>
        )}
        {campaign && (
          <>
            <h2 className="mb-3 text-[19px] font-bold text-fg">{campaign.name}, {campaign.country ?? "all countries"}</h2>
            <CampaignDetail row={campaign} />
          </>
        )}
        {!open && <p className="text-[14px] text-muted">{options.busy ? "Sizing the options…" : "Choose a card to see it in full."}</p>}
      </section>

      {rejected.length > 0 && (
        <details className="text-[14px] text-muted">
          <summary className="min-h-8 cursor-pointer font-bold text-fg">{rejected.length} rejected</summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {rejected.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => choose(`d:${d.id}`)} className="font-bold text-fg underline decoration-pink decoration-2 underline-offset-4">{name(d)}</button>, rejected by the {d.decidedBy} on {day(d.decidedAt ?? d.createdAt)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <LogTools log={s.log} onChange={s.setLog} />
    </div>
  );
}

function Lane({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <div className="border-b-[3px] border-fg pb-2 xl:min-h-[70px]">
        <h2 className="text-[17px] font-bold text-fg">{title}</h2>
        <p className="text-[13px] leading-snug text-muted">{note}</p>
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-2xl border-2 border-dashed border-line p-4 text-[13.5px] text-muted">{children}</p>;

function PlanCard({ title, badge, text, on, onClick }: { title: string; badge: ReactNode; text: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={clsx("flex w-full flex-col items-start gap-2 rounded-2xl border-2 p-4 text-left", on ? "border-fg bg-yellow/40" : "border-line bg-panel hover:border-fg")}>
      {badge}
      <span className="text-[15.5px] font-bold leading-tight text-fg">{title}</span>
      <span className="text-[13.5px] leading-snug text-muted">{text}</span>
    </button>
  );
}
