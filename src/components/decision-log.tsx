"use client";

/**
 * Decisions tab of /strategy (issue #41, slice 3.5): the options people picked, with the reason they
 * typed, the alternatives, the evidence, the prediction and the campaign plan. An approver (by the
 * lever's roles) approves or rejects. Kept in this browser, with JSON export and import. Nothing is sent.
 */
import clsx from "clsx";
import { useRef, useState } from "react";
import { decide, type DecisionLog as Log, exportLog, importLog, roleProblem } from "@/lib/strategy/decisions";
import type { StrategyModel } from "@/lib/strategy/types";
import { PlanView } from "./options-memo";
import { useApp } from "./providers";
import { Badge } from "./ui";

const eur = (v: number) => `${v < 0 ? "−" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("nl-NL")}`;
const BTN = "rounded-xl border border-line px-3.5 py-2 text-[13.5px] text-muted hover:text-fg disabled:opacity-40";
const STATUS = { proposed: "warn", approved: "brand", rejected: "neutral" } as const;

export function DecisionLog({ log, model, onChange }: { log: Log; model: StrategyModel; onChange: (log: Log) => void }) {
  const { role } = useApp();
  const [message, setMessage] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const kv = () => window.localStorage;
  const download = () => {
    const blob = new Blob([exportLog(log)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "decision-log.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="riso-card min-w-0 space-y-4 rounded-[22px] p-5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN} disabled={!log.decisions.length} onClick={download}>
          Export JSON
        </button>
        <button type="button" className={BTN} onClick={() => file.current?.click()}>
          Import JSON
        </button>
        <input
          ref={file}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const r = importLog(kv(), log, await f.text());
            onChange(r.log);
            setMessage(r.error ?? `Imported ${r.added} decision${r.added === 1 ? "" : "s"}.`);
            e.target.value = "";
          }}
        />
        <span className="text-[12.5px] text-faint">Plan and approve only: nothing is sent. The log lives in this browser. You are {role}.</span>
      </div>
      {message && <p className="text-[13px] text-fg">{message}</p>}
      {!log.decisions.length && <p className="text-[14px] text-muted">No decisions yet. Pick an option on the Options tab to log one.</p>}
      <ol className="space-y-3">
        {log.decisions.map((d) => {
          const blocked = roleProblem(model, d.option.leverId, role, "approve");
          return (
            <li key={d.id} className={clsx("rounded-2xl border-2 p-4", d.status === "proposed" ? "border-fg" : "border-line")}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={STATUS[d.status]}>{d.status}</Badge>
                <span className="font-bold text-fg">
                  {d.option.verdict === "test_first" ? "Test" : "Roll out"} {d.option.label.toLowerCase()} in {d.country}
                </span>
                {d.evidence.grade && <Badge>{d.evidence.grade}</Badge>}
                <span className="text-[12.5px] text-faint">
                  {d.createdAt.slice(0, 10)} · proposed by {d.proposedBy}
                  {d.decidedBy ? ` · ${d.status} by ${d.decidedBy} on ${d.decidedAt?.slice(0, 10)}` : ""} · {d.modelVersion}
                </span>
              </div>
              <p className="mt-2 text-[13.5px] text-fg/90">
                <b>Why:</b> {d.reason}
              </p>
              <p className="mt-1 text-[13px] text-muted">
                Prediction: net {eur(d.prediction.low)} to {eur(d.prediction.high)} (central {eur(d.prediction.point)}).{" "}
                {d.alternatives.length ? `Alternatives: ${d.alternatives.map((a) => `${a.label} (${a.verdict === "dont" ? "don't do it" : a.verdict === "test_first" ? "test first" : "roll out"})`).join(", ")}.` : ""}
                {d.evidence.confounded.length ? ` Left out as confounded: ${d.evidence.confounded.join("; ")}.` : ""}
              </p>
              <div className="mt-3">
                <PlanView plan={d.plan} />
              </div>
              {d.status === "proposed" && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {(["approved", "rejected"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      disabled={!!blocked}
                      className={v === "approved" ? "rounded-xl bg-fg px-3.5 py-2 text-[13.5px] font-bold text-paper disabled:opacity-40" : BTN}
                      onClick={() => {
                        const r = decide(kv(), log, model, d.id, role, v);
                        if (r.error) setMessage(r.error);
                        onChange(r.log);
                      }}
                    >
                      {v === "approved" ? "Approve" : "Reject"}
                    </button>
                  ))}
                  {blocked && <span className="text-[12.5px] text-faint">{blocked}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
