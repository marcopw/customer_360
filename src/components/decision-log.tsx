"use client";

/**
 * Decisions on /strategy/plan (issue #41, slice 3.5): the options people picked, with the reason they
 * typed, the alternatives, the evidence, the prediction and the campaign plan. An approver (by the
 * lever's roles) approves or rejects. Kept in this browser, with JSON export and import. Nothing is sent.
 */
import Link from "next/link";
import { useRef, useState } from "react";
import type { CampaignMeasure } from "@/lib/agent/types";
import { decide, type Decision, decisionOutcome, type DecisionLog as Log, exportLog, importLog, roleProblem } from "@/lib/strategy/decisions";
import type { StrategyModel } from "@/lib/strategy/types";
import { PlanView } from "./options-memo";
import { useApp } from "./providers";
import { Badge } from "./ui";

const eur = (v: number) => `${v < 0 ? "−\u2060" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("nl-NL")}`;
const BTN = "rounded-xl border border-line px-3.5 py-2 text-[13.5px] text-muted hover:text-fg disabled:opacity-40";
const STATUS = { proposed: "warn", approved: "brand", rejected: "neutral" } as const;

/** One decision in full: the reason, the prediction, the plan, and approving it. */
export function DecisionDetail({ d, log, model, measures, onChange }: { d: Decision; log: Log; model: StrategyModel; measures: CampaignMeasure[]; onChange: (log: Log) => void }) {
  const { role } = useApp();
  const [message, setMessage] = useState<string | null>(null);
  const blocked = roleProblem(model, d.option.leverId, role, "approve");
  const people = d.plan.audience.reduce((s, a) => s + a.reached + a.heldOut, 0);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS[d.status]}>{d.status}</Badge>
        {d.evidence.grade && <Badge>{d.evidence.grade}</Badge>}
        <span className="text-[13px] text-faint">
          {d.createdAt.slice(0, 10)} · proposed by {d.proposedBy}
          {d.decidedBy ? ` · ${d.status} by ${d.decidedBy} on ${d.decidedAt?.slice(0, 10)}` : ""} · {d.modelVersion}
        </span>
      </div>
      <p className="mt-3 text-[14px] text-fg/90">
        <b>Why:</b> {d.reason}
      </p>
      <p className="mt-1 text-[13.5px] text-muted">
        Prediction: net {eur(d.prediction.low)} to {eur(d.prediction.high)} (central {eur(d.prediction.point)}).{" "}
        {d.alternatives.length ? `Alternatives: ${d.alternatives.map((a) => `${a.label} (${a.verdict === "dont" ? "don't do it" : a.verdict === "test_first" ? "test first" : "roll out"})`).join(", ")}.` : ""}
        {d.evidence.confounded.length ? ` Left out as confounded: ${d.evidence.confounded.join("; ")}.` : ""}
      </p>
      <Outcome d={d} measures={measures} today={new Date().toISOString().slice(0, 10)} />
      <div className="mt-3">
        <PlanView plan={d.plan} />
      </div>
      <p className="mt-2 text-[13px] text-muted">The forecast does not count this plan. It is read against the people held out on {d.plan.review}.</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {d.status === "proposed" &&
          (["approved", "rejected"] as const).map((v) => (
            <button
              key={v}
              type="button"
              disabled={!!blocked}
              className={v === "approved" ? "min-h-10 rounded-xl bg-fg px-3.5 text-[13.5px] font-bold text-paper disabled:opacity-40" : `${BTN} min-h-10`}
              onClick={() => {
                const r = decide(window.localStorage, log, model, d.id, role, v);
                setMessage(r.error ?? null);
                onChange(r.log);
              }}
            >
              {v === "approved" ? "Approve" : "Reject"}
            </button>
          ))}
        {d.status !== "rejected" && people > 0 && (
          <Link href={`/audiences?decision=${encodeURIComponent(d.id)}`} className="inline-flex min-h-10 items-center rounded-xl border-2 border-fg bg-yellow px-3.5 text-[13.5px] font-bold text-fg">
            Open the {people.toLocaleString("nl-NL")} customers
          </Link>
        )}
        {d.status === "proposed" && blocked && <span className="text-[13px] text-faint">{blocked}</span>}
        {message && <span className="text-[13px] text-fg">{message}</span>}
      </div>
    </div>
  );
}

/** Take the decision log out of this browser, or bring one in. */
export function LogTools({ log, onChange }: { log: Log; onChange: (log: Log) => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const download = () => {
    const blob = new Blob([exportLog(log)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "decision-log.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={BTN} disabled={!log.decisions.length} onClick={download}>
        Export decisions
      </button>
      <button type="button" className={BTN} onClick={() => file.current?.click()}>
        Import decisions
      </button>
      <input
        ref={file}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const r = importLog(window.localStorage, log, await f.text());
          onChange(r.log);
          setMessage(r.error ?? `Imported ${r.added} decision${r.added === 1 ? "" : "s"}.`);
          e.target.value = "";
        }}
      />
      <span className="text-[13px] text-faint">Plan and approve only: nothing is sent, and decisions stay in this browser.</span>
      {message && <span className="text-[13px] text-fg">{message}</span>}
    </div>
  );
}

function Outcome({ d, measures, today }: { d: Decision; measures: CampaignMeasure[]; today: string }) {
  const o = decisionOutcome(d, measures, today);
  if (!o) return null;
  if (o.state === "due") return <p className="mt-2 text-[13px] font-bold text-fg">Review due since {d.plan.review}: no campaign of this lever was measured here yet.</p>;
  const m = o.measure;
  const read = `${m.name} (${m.from} to ${m.to}): ${m.diff.toFixed(3)} ${m.metric} (${m.low.toFixed(3)} to ${m.high.toFixed(3)}) against a ${Math.round((100 * m.heldOut) / (m.treated + m.heldOut))}% holdout, ${m.verdict.replace("_", " ")}.`;
  if (o.state === "earlier") return <p className="mt-2 rounded-xl border-2 border-line p-2.5 text-[13px] text-fg/90"><b>Measured here before:</b> {read}</p>;
  return (
    <p className="mt-2 rounded-xl border-2 border-fg p-2.5 text-[13px] text-fg/90">
      <b>Outcome against prediction:</b> {read}
      {o.net ? ` Net ${eur(o.net.point)} (${eur(o.net.low)} to ${eur(o.net.high)}) against a predicted ${eur(d.prediction.point)}, ${o.inRange ? "inside" : "outside"} the predicted range.` : ""}
    </p>
  );
}
