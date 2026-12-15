"use client";

import { Download, Undo2 } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { Role } from "@/lib/ontology/types";
import { Badge } from "./ui";

/**
 * The audit trail for manual decisions by data stewards: data quality reviews and match reviews.
 * Held in this tab's memory only, by design: the showcase collects no visitor data, and a reload
 * starts clean. In production this would be an append-only table with the user's identity.
 */
export type DecisionArea = "quality" | "matching";

export interface Decision {
  id: string;
  at: string;
  role: Role;
  area: DecisionArea;
  /** What the decision is about: a check id, a profile id, a rule id. */
  target: string;
  targetLabel: string;
  action: string;
  /** Human-readable before and after, for the audit trail. */
  before: string;
  after: string;
  reason: string;
  payload: Record<string, unknown>;
  undone?: boolean;
}

interface DecisionsState {
  decisions: Decision[];
  active: Decision[];
  add: (d: Omit<Decision, "id" | "at">) => Decision;
  undo: (id: string) => void;
}

const Ctx = createContext<DecisionsState | null>(null);

export function DecisionsProvider({ children }: { children: React.ReactNode }) {
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const add = useCallback((d: Omit<Decision, "id" | "at">) => {
    const full: Decision = { ...d, id: `D-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString() };
    setDecisions((prev) => [full, ...prev]);
    return full;
  }, []);
  const undo = useCallback((id: string) => setDecisions((prev) => prev.map((d) => (d.id === id ? { ...d, undone: true } : d))), []);
  const value = useMemo(() => ({ decisions, active: decisions.filter((d) => !d.undone), add, undo }), [decisions, add, undo]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDecisions() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDecisions must be used inside <DecisionsProvider>");
  return v;
}

const ACTION_LABEL: Record<string, string> = {
  threshold: "Threshold changed",
  severity: "Severity changed",
  exception: "Accepted as exception",
  fix_request: "Fix request drafted",
  unmatch: "Record split off",
  merge: "Profiles merged",
  confirm: "Cluster confirmed",
  rule: "Match rule changed",
};

/** The audit trail table, shared by the data quality and entity resolution pages. */
export function DecisionLog({ area }: { area?: DecisionArea }) {
  const { decisions, undo } = useDecisions();
  const list = area ? decisions.filter((d) => d.area === area) : decisions;
  const download = () => {
    const blob = new Blob([JSON.stringify(list, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "kestrel-decisions.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="flex-1 text-[12.5px] text-muted">Kept in this browser tab only and cleared on reload. Nothing is sent to a server.</p>
        {list.length > 0 && (
          <button type="button" onClick={download} className="inline-flex items-center gap-1.5 rounded-full border-2 border-fg/30 px-3 py-1 text-[12.5px] font-bold text-fg hover:border-fg">
            <Download size={13} aria-hidden /> Export JSON
          </button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="rounded-xl border-2 border-dashed border-fg/25 px-3 py-4 text-center text-[13px] text-muted">No decisions yet. Open a check or a profile to review it.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((d) => (
            <li key={d.id} className={`rounded-xl border-[1.5px] px-3 py-2 text-[12.5px] ${d.undone ? "border-line opacity-60" : "border-fg/30 bg-panel"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={d.area === "quality" ? "brand" : "violet"}>{d.area === "quality" ? "Quality" : "Matching"}</Badge>
                <span className="font-bold text-fg">{ACTION_LABEL[d.action] ?? d.action}</span>
                <span className="font-mono text-faint">{d.targetLabel}</span>
                {d.undone && <Badge>Undone</Badge>}
                <span className="ml-auto text-faint">
                  {new Date(d.at).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · {d.role}
                </span>
                {!d.undone && (
                  <button type="button" onClick={() => undo(d.id)} aria-label={`Undo ${ACTION_LABEL[d.action] ?? d.action}`} className="rounded p-1 text-faint hover:text-fg">
                    <Undo2 size={13} />
                  </button>
                )}
              </div>
              <p className="mt-1 text-muted">
                <span className="text-faint">Before</span> {d.before} <span className="text-faint">· After</span> <span className="text-fg">{d.after}</span>
              </p>
              {d.reason && <p className="mt-0.5 italic text-muted">“{d.reason}”</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
