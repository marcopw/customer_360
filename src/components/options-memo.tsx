"use client";

/**
 * Options on /strategy/plan (issue #41, slice 3.2): the options memo for one country, as the signed-in
 * role. It asks the same governed operator as Ask ("What should we do to grow net revenue in …?"), from
 * this browser's approved model when there is one.
 */
import { useEffect, useState } from "react";
import type { AgentAnswer, OptionLine } from "@/lib/agent/types";
import { campaignPlan, type CampaignPlan, type DecisionLog, loadLog, logDecision, roleProblem } from "@/lib/strategy/decisions";
import type { Role } from "@/lib/ontology/types";
import type { StrategyModel } from "@/lib/strategy/types";
import { Badge } from "./ui";
import { useApp } from "./providers";

const eur = (v: number) =>
  `${v < 0 ? "−\u2060" : ""}€ ${Math.abs(Math.round(v)).toLocaleString("nl-NL")}`;
export const VERDICT: Record<
  OptionLine["verdict"],
  { label: string; tone: "brand" | "warn" | "neutral" }
> = {
  roll_out: { label: "Roll out", tone: "brand" },
  test_first: { label: "Test first", tone: "warn" },
  dont: { label: "Don't do it", tone: "neutral" },
};

/** The options memo for one country, asked as Ask would: again when the country, role or model changes. */
export function useOptions(country: string, proposer: Role) {
  const { post } = useApp();
  const [state, setState] = useState<{ country: string; answer: AgentAnswer | null; error: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    setState(null);
    post<AgentAnswer>("/api/ask", { question: `What should we do to grow net revenue in ${country}?`, engine: "deterministic", proposer })
      .then((answer) => live && setState({ country, answer, error: null }))
      .catch((e) => live && setState({ country, answer: null, error: e instanceof Error ? e.message : "Request failed" }));
    return () => {
      live = false;
    };
    // post changes identity with the role and model, which should rerun the memo
  }, [country, post, proposer]);
  return { busy: state === null, answer: state?.answer ?? null, error: state?.error ?? null, lines: state?.answer?.options ?? [] };
}

export function OptionDetail({ line: l, ...rest }: Parameters<typeof PickOption>[0]) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={VERDICT[l.verdict].tone}>{VERDICT[l.verdict].label}</Badge>
        {l.size && <span className="text-[13px] text-muted">{l.size}</span>}
        {l.grade && <Badge>{l.grade}</Badge>}
      </div>
      {l.net && (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[13.5px] sm:grid-cols-4">
          {[
            ["Net, low to high", `${eur(l.net.low)} to ${eur(l.net.high)}`],
            ["Central", eur(l.net.point)],
            ["Cost", eur(l.cost ?? 0)],
            ["Reach", l.reach ? `${l.reach.toLocaleString("nl-NL")} customers` : "every order"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-faint">{k}</dt>
              <dd className="font-bold text-fg">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-3 text-[14px] leading-relaxed text-fg/90">{l.reason}</p>
      {l.verdict !== "dont" && <PickOption line={l} {...rest} />}
      <p className="mt-3 text-[12.5px] text-faint">
        Over the next 3 months. Net value is contribution at the model&apos;s gross margin less the lever&apos;s cost. Ranges come from past uses and are estimates. A test needs enough customers to tell its effect from zero (80% power, 5%
        significance); evidence that overlapped another event in the same country does not count.
      </p>
    </div>
  );
}

/**
 * Under an option: its full test design (slice 3.3), and picking it (slice 3.5): the campaign plan and
 * the reason, logged as a proposed decision that waits for an approver on the board.
 */
function PickOption({ line, others, country, model, asOf, onLogged, proposer }: { proposer: Role; line: OptionLine; others: OptionLine[]; country: string; model: StrategyModel; asOf: string; onLogged: (log: DecisionLog) => void }) {
  const { post, role } = useApp();
  const [design, setDesign] = useState<AgentAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const loadDesign = async () => {
    if (design) return design;
    setBusy(true);
    try {
      const a = await post<AgentAnswer>("/api/ask", { question: `Design a test for the ${line.label.toLowerCase()} in ${country}`, engine: "deterministic", proposer });
      setDesign(a);
      return a;
    } finally {
      setBusy(false);
    }
  };
  const plan: CampaignPlan | null = campaignPlan(line, country, design?.testPlan ?? null, asOf);
  const blocked = roleProblem(model, line.leverId, role, "propose");
  const btn = "mt-3 mr-2 rounded-xl border-[1.5px] border-fg px-3 py-1.5 text-[13px] font-bold text-fg disabled:opacity-50";
  return (
    <div>
      {!design && (
        <button type="button" disabled={busy} className={btn} onClick={() => void loadDesign()}>
          {busy ? "Designing the test…" : "Design the test"}
        </button>
      )}
      {!picking && !blocked && (
        <button type="button" disabled={busy} className={btn} onClick={() => void loadDesign().then(() => setPicking(true))}>
          Pick this option
        </button>
      )}
      {design && <p className="mt-3 rounded-xl bg-panel-2/60 p-3 text-[13.5px] leading-relaxed text-fg/90">{design.text}</p>}
      {picking && (
        <div className="mt-3 space-y-3 rounded-xl border-2 border-fg/20 p-3">
          <p className="font-bold text-fg">Campaign plan</p>
          {plan ? <PlanView plan={plan} /> : <p className="text-[13.5px] text-muted">No campaign plan: this option has no test that can tell its effect.</p>}
          <label className="block text-[13px] text-muted">
            Why this option? The reason goes into the decision log with the alternatives, the evidence and the prediction.
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="mt-1 w-full rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 text-[13.5px] text-fg outline-none focus:border-fg" />
          </label>
          {blocked && <p className="text-[13px] text-[#b4235f]">{blocked}</p>}
          <button
            type="button"
            disabled={!plan || !!blocked || reason.trim().length < 3}
            className="rounded-xl bg-fg px-3.5 py-2 text-[13.5px] font-bold text-paper disabled:opacity-40"
            onClick={() => {
              const kv = window.localStorage;
              const r = logDecision(kv, loadLog(kv), { model, role, country, line, others, reason, plan: plan! });
              if (r.error) return setMessage(r.error);
              onLogged(r.log);
              setPicking(false);
                    }}
          >
            Log the decision
          </button>
        </div>
      )}
      {message && <p className="mt-2 text-[13px] text-fg">{message}</p>}
    </div>
  );
}

export function PlanView({ plan }: { plan: CampaignPlan }) {
  const fmt = (v: number) => (plan.test?.unit === "eur" ? `€ ${v.toLocaleString("nl-NL", { maximumFractionDigits: 2 })}` : v.toLocaleString("nl-NL", { maximumFractionDigits: 3 }));
  return (
    <div className="space-y-2 text-[13px]">
      <table className="w-full text-left">
        <thead className="text-faint">
          <tr>
            <th className="font-normal">Country</th>
            <th className="font-normal">Reached</th>
            <th className="font-normal">Held out at random</th>
          </tr>
        </thead>
        <tbody>
          {plan.audience.map((a) => (
            <tr key={a.country} className="text-fg">
              <td>{a.country}</td>
              <td>{a.reached.toLocaleString("nl-NL")}</td>
              <td>{a.heldOut.toLocaleString("nl-NL")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-fg/90">
        {plan.label} ({plan.size}), {plan.holdoutPct}% held out. Success metric: {plan.metric}. Runs from {plan.start}, review on {plan.review}. Expected net value {eur(plan.expected.low)} to {eur(plan.expected.high)} (central {eur(plan.expected.point)})
        {plan.test ? `; the test expects +${fmt(plan.test.expected)} per customer and can tell ${fmt(plan.test.detectable)} or more.` : "."}
      </p>
    </div>
  );
}
