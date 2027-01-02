"use client";

import { ArrowUp, Bot, ChevronDown, Cpu, ShieldAlert, Sparkles, User } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { pendingQuestion } from "@/lib/agent/follow-up";
import { type Recall, recall, recalledTurn, recallKind } from "@/lib/agent/recall";
import type { UnverifiedAnswer } from "@/lib/agent/llm/unverified";
import type { AgentAnswer, CheckedSql, EngineId } from "@/lib/agent/types";
import { requirementIssueUrl } from "@/lib/site";
import { eur, num, pct } from "@/lib/money";
import { canRender, ChartOrTable } from "./answer-chart";
import { ROUTES } from "@/lib/routes";
import { useApp } from "./providers";
import { Badge, Table } from "./ui";

interface Turn {
  id: number;
  question: string;
  answer?: AgentAnswer;
  error?: string;
  /** A question about an earlier answer, answered from that answer without a new query (ADR 0045). */
  recalled?: { question: string; recall: Recall; by?: string } | "none";
  ontologyLabel: string;
}

const KIND_TONE: Record<string, "brand" | "violet" | "good" | "warn" | "neutral"> = {
  metric: "brand",
  segment: "violet",
  property: "neutral",
  relation: "neutral",
  class: "neutral",
  ranking: "good",
  policy: "warn",
};

const fmtValue = (a: AgentAnswer) =>
  a.value === undefined ? null : a.unit === "eur" ? eur(a.value, a.value % 1 ? 2 : 0) : a.unit === "pct" ? pct(a.value) : a.unit === "number" ? a.value.toFixed(2) : num(a.value);

export function AgentChat({ suggestions }: { suggestions: { group: string; questions: string[] }[] }) {
  const { post, ontology, role } = useApp();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [engine, setEngine] = useState<EngineId>("deterministic");
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [honeypot, setHoneypot] = useState("");
  const [busy, setBusy] = useState(false);
  // follow-ups: the last answered plan is sent back with the next question, until the user starts afresh
  const [detached, setDetached] = useState(false);
  const lastAnswered = [...turns].reverse().find((t) => t.answer?.status === "answered" && t.answer.plan);
  const context = !detached && lastAnswered ? lastAnswered : undefined;
  const endRef = useRef<HTMLDivElement>(null);

  const refreshAi = () =>
    fetch("/api/ai-status", { cache: "no-store" })
      .then((r) => r.json())
      .then(setAi)
      .catch(() => setAi(null));
  useEffect(() => {
    void refreshAi();
  }, []);
  const provider = ai?.providers.find((p) => p.id === engine);
  const anyAvailable = ai?.providers.some((p) => p.available);
  // Braces matter: newer browsers return a Promise from scrollIntoView, which React would treat as a cleanup function.
  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns]);

  // Shareable questions: /ask?q=... asks on load, so a link can open on a worked answer.
  // A new ?q= on the open page, as the next step of a route, is asked too.
  const query = useSearchParams();
  const linked = query.get("q");
  // A route is played in its own role, so the question waits until that role is set.
  const routeRole = ROUTES.find((r) => r.id === query.get("route"))?.role;
  const asked = useRef<string | null>(null);
  // Groups the questions of this open page in the question log (ADR 0048). Random, never stored: a reload makes a new one.
  const sessionRef = useRef("");
  const session = () => (sessionRef.current ||= crypto.randomUUID());
  useEffect(() => {
    if (!linked || busy || (routeRole && routeRole !== role) || asked.current === linked) return;
    asked.current = linked;
    void ask(linked.slice(0, 300));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, busy, role, routeRole]);

  const ask = async (question: string, aboutData = false) => {
    const q = question.trim();
    if (!q || busy) return;
    const id = Date.now();
    const kind = aboutData ? null : recallKind(q);
    if (kind) {
      const past = recalledTurn(q, turns);
      setTurns((t) => [...t, { id, question: q, ontologyLabel: ontology.label, recalled: past ? { question: past.question, recall: recall(kind, past.answer) } : "none" }]);
      setInput("");
      return;
    }
    setTurns((t) => [...t, { id, question: q, ontologyLabel: ontology.label }]);
    setInput("");
    setBusy(true);
    try {
      const previous = context ? { question: context.question, plan: context.answer!.plan } : undefined;
      // an unanswered question goes back too, so "yes" has something to refer to
      const pending = pendingQuestion(turns.filter((t) => !t.recalled).map((t) => ({ question: t.question, status: t.answer?.status })));
      const answer = await post<AgentAnswer>("/api/ask", { question: q, engine, challenge: ai?.challenge, website: honeypot, previous, pending, earlier: !aboutData && turns.some((t) => t.answer), session: session() });
      // the model only recognised the question: what it is about is shown from the answer held here
      const past = answer.recall ? recalledTurn(q, turns) : undefined;
      if (past) {
        setTurns((t) => t.map((x) => (x.id === id ? { ...x, recalled: { question: past.question, recall: recall(answer.recall!, past.answer), by: answer.engine === "claude" ? "Claude" : "Mistral" } } : x)));
        void refreshAi();
        return;
      }
      setDetached(false);
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, answer } : x)));
      if (engine !== "deterministic") void refreshAi();
    } catch (e) {
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, error: e instanceof Error ? e.message : "Request failed" } : x)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-h-[560px] min-w-0 flex-col riso-card rounded-[22px]">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <span className="text-[12.5px] text-muted">Engine</span>
          <button type="button" onClick={() => setEngine("deterministic")} className={`inline-flex items-center gap-1.5 rounded-xl border-[1.5px] px-2.5 py-1 text-[12.5px] ${engine === "deterministic" ? "border-fg bg-[#ffb3dc] font-bold text-fg" : "border-line text-muted"}`}>
            <Cpu size={13} aria-hidden /> Ontology parser
          </button>
          {(ai?.providers ?? []).map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={!p.available}
              onClick={() => setEngine(p.id)}
              title={p.available ? `${p.vendor} ${p.model}` : `Not configured: set ${p.keyEnv} on the server to enable`}
              className={`inline-flex items-center gap-1.5 rounded-xl border-[1.5px] px-2.5 py-1 text-[12.5px] disabled:cursor-not-allowed disabled:opacity-50 ${engine === p.id ? "border-fg bg-[#cdb8ef] font-bold text-fg" : "border-line text-muted"}`}
            >
              <Sparkles size={13} aria-hidden /> {p.label}
            </button>
          ))}
          <span className="text-[11.5px] text-faint">
            {provider
              ? `${provider.model} · same tool and policies · ${ai!.budget.requestsLeft} of ${ai!.budget.requestsPerDay} free AI questions left today (shared)`
              : anyAvailable
                ? "Pick a language model to plan through the same validated tool"
                : "Language models are optional; the host adds a server-side API key to enable them"}
          </span>
          <span className="ml-auto flex gap-1.5">
            <Badge tone="violet">{ontology.label.split(" · ")[0]}</Badge>
            <Badge>{role}</Badge>
          </span>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-5 scrollbar-thin" aria-live="polite">
          {turns.length === 0 && (
            <div className="mx-auto max-w-lg py-10 text-center">
              <svg width="120" height="84" viewBox="0 0 120 84" className="mx-auto" aria-hidden>
                <circle cx="44" cy="42" r="34" fill="#ff48b0" style={{ mixBlendMode: "multiply" }} />
                <circle cx="76" cy="38" r="30" fill="#00a7b5" style={{ mixBlendMode: "multiply" }} />
                <circle cx="64" cy="62" r="20" fill="#ffd23f" style={{ mixBlendMode: "multiply" }} />
              </svg>
              <p className="mt-5 font-display text-[26px] leading-tight text-fg">
                Ask about customers in plain English<span className="text-pink">.</span>
              </p>
              <p className="mt-2 text-[14px] font-medium text-muted">
                Every answer shows the plan it ran, the ontology concepts it used and the policies it applied. If a word is not in the ontology, the agent says so instead of guessing.
              </p>
            </div>
          )}
          {turns.map((t) => (
            <div key={t.id} className="space-y-3">
              <div className="flex justify-end gap-2">
                <p className="max-w-[80%] rounded-[22px] rounded-br-md border-2 border-fg bg-[#ffb3dc] font-medium px-4 py-2.5 text-[14px] text-fg">{t.question}</p>
                <User size={18} className="mt-2 shrink-0 text-faint" aria-hidden />
              </div>
              <div className="flex gap-2">
                <Bot size={18} className="mt-2 shrink-0 text-brand" aria-hidden />
                <div className="min-w-0 flex-1">
                  {t.error ? (
                    <p className="rounded-2xl border-2 border-fg bg-[#ff9aa6] px-4 py-3 text-[13.5px] text-s8">{t.error}</p>
                  ) : t.recalled ? (
                    <RecallCard r={t.recalled} askData={busy ? undefined : () => void ask(t.question, true)} />
                  ) : t.answer ? (
                    <AnswerCard
                      a={t.answer}
                      ontologyLabel={t.ontologyLabel}
                      question={t.question}
                      unverified={anyAvailable ? () => post<UnverifiedAnswer>("/api/ask/unverified", { question: t.question, engine, challenge: ai?.challenge, website: honeypot, session: session() }).finally(() => void refreshAi()) : undefined}
                    />
                  ) : (
                    <div className="h-16 w-64 animate-pulse rounded-2xl bg-panel-2/60" aria-label="Thinking" />
                  )}
                </div>
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>

        {context && (
          <div className="flex items-center gap-2 border-t border-line px-4 pt-2 text-[12px] text-muted">
            <span className="truncate">
              {engine === "deterministic" ? "Follow-ups need Claude or Mistral. Last question:" : "Next question can build on:"} <span className="text-fg">“{context.question}”</span>
            </span>
            <button type="button" onClick={() => setDetached(true)} className="shrink-0 rounded-full border border-line px-2 py-0.5 hover:border-fg hover:text-fg">
              New question
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          className="flex items-center gap-2 border-t border-line p-3"
        >
          <input type="text" name="website" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] h-0 w-0 opacity-0" />
          <label htmlFor="q" className="sr-only">
            Your question
          </label>
          <input
            id="q"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="e.g. Which region has the highest average lifetime value?"
            maxLength={engine === "deterministic" ? 500 : (ai?.caps.questionChars ?? 300)}
            className="flex-1 rounded-full border-2 border-fg bg-panel px-5 py-2.5 text-[14px] text-fg outline-none placeholder:text-faint focus:border-fg"
          />
          <button type="submit" disabled={busy || !input.trim()} className="rounded-xl bg-brand p-2.5 text-paper hover:bg-pink hover:text-fg disabled:opacity-40" aria-label="Ask">
            <ArrowUp size={18} />
          </button>
        </form>
        {ai?.questionsLogged && (
          <p className="px-4 pb-3 text-[11.5px] text-faint">Your question and how it was answered are kept to improve Ask. Questions you ask until you reload this page are kept together, without your name or address. Please don&apos;t type personal data.</p>
        )}
      </div>

      <aside className="flex flex-col gap-4">
        {suggestions.map((g) => (
          <div key={g.group} className="riso-card rounded-[22px] p-4">
            <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-faint">{g.group}</p>
            <ul className="flex flex-col gap-1.5">
              {g.questions.map((q) => (
                <li key={q}>
                  <button type="button" onClick={() => ask(q)} disabled={busy} className="w-full rounded-xl border-[1.5px] border-fg/25 bg-panel px-3 py-2 text-left text-[13px] text-muted transition hover:border-fg hover:bg-yellow/40 hover:text-fg disabled:opacity-50">
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </aside>
    </div>
  );
}

interface AiStatus {
  providers: { id: Exclude<EngineId, "deterministic">; label: string; vendor: string; model: string; available: boolean; keyEnv: string }[];
  budget: { requestsLeft: number; requestsPerDay: number; resetsAt: string };
  caps: { questionChars: number; maxCustomers: number };
  challenge: string;
  /** The host keeps the questions asked here, to improve the answers (ADR 0048). */
  questionsLogged?: boolean;
}

function UnverifiedBox({ u }: { u: UnverifiedAnswer }) {
  return (
    <div className="mt-3 rounded-xl border-2 border-fg bg-yellow/70 px-3.5 py-3 text-fg">
      <p className="mb-1 font-display text-[12px] uppercase tracking-wide">Unverified answer · {u.engine === "claude" ? "Claude" : "Mistral"} wrote its own SQL</p>
      <ul className="mb-2 list-disc pl-4 text-[12px]">
        {u.warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
      <p className="text-[13.5px]">{u.text}</p>
      {u.table && u.table.rows.length > 0 && <Table dense className="mt-2 max-h-60" columns={u.table.columns} rows={u.table.rows.map((r) => r.map((c) => c ?? "–"))} />}
      {u.sql && <pre className="mt-2 overflow-x-auto rounded-lg border border-fg/40 bg-paper/70 p-2 font-mono text-[11px] scrollbar-thin">{u.sql}</pre>}
    </div>
  );
}

/** An earlier answer's own words, query or sources. Nothing ran and no model was asked (ADR 0045). */
function RecallCard({ r, askData }: { r: NonNullable<Turn["recalled"]>; askData?: () => void }) {
  if (r === "none") return <p className="rounded-2xl rounded-tl-md border border-line-2 bg-panel-2/50 px-4 py-3 text-[14px] text-fg/90">There is no earlier answer in this chat yet. Ask a question about the customers first.</p>;
  const { parts, table } = r.recall;
  return (
    <div className="space-y-3 rounded-2xl rounded-tl-md border border-line bg-panel-2/40 px-4 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge>Earlier answer</Badge>
        <span className="text-[11.5px] text-faint">{r.by ? `${r.by} recognised the question. The text below is the stored answer` : "No new query, no language model"}</span>
      </div>
      <p className="text-[12.5px] text-muted">
        About your question <span className="text-fg">“{r.question}”</span>
      </p>
      {parts.map((p) => (
        <div key={p.heading}>
          <p className="text-[12.5px] font-medium text-fg">{p.heading}</p>
          {p.code ? (
            <pre className="mt-1 overflow-x-auto rounded-lg border border-line bg-paper/70 p-2 font-mono text-[11px] text-fg scrollbar-thin">{p.text}</pre>
          ) : (
            <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-fg/90">
              <Rich text={p.text} />
            </p>
          )}
        </div>
      ))}
      {table && table.rows.length > 0 && <Table dense className="max-h-72" columns={table.columns} rows={table.rows.map((row) => row.map((c) => c ?? "–"))} />}
      {r.by && (
        <p className="text-[12.5px] text-muted">
          Did you mean the customer data?{" "}
          <button type="button" onClick={askData} disabled={!askData} className="underline hover:text-fg disabled:opacity-50">
            Ask it as a new question
          </button>
        </p>
      )}
    </div>
  );
}

/** What a checked SQL answer rests on: the reading, the definitions, the model's choices and the query (ADR 0043). */
function CheckedSqlBox({ c }: { c: CheckedSql }) {
  return (
    <div className="mt-3 space-y-2 rounded-xl border-[1.5px] border-fg/40 bg-panel px-3.5 py-3 text-[12.5px] text-muted">
      <p>
        <span className="font-medium text-fg">Read as:</span> {c.reading}
      </p>
      {c.otherReading && (
        <p>
          <span className="font-medium text-fg">It could also mean:</span> {c.otherReading}
        </p>
      )}
      {c.definitions.length > 0 && (
        <div>
          <p className="font-medium text-fg">Definitions from the ontology</p>
          <ul className="list-disc pl-4">
            {c.definitions.map((d) => (
              <li key={d.term}>
                <span className="text-fg">{d.label}:</span> {d.meaning}
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.choices.length > 0 && (
        <div>
          <p className="font-medium text-fg">Choices the model made</p>
          <ul className="list-disc pl-4">
            {c.choices.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {c.dates.length > 0 && (
        <p>
          <span className="font-medium text-fg">Dates used:</span> {c.dates.join(", ")}
        </p>
      )}
      <details>
        <summary className="cursor-pointer underline">Show the SQL</summary>
        <pre className="mt-1.5 overflow-x-auto rounded-lg border border-line bg-paper/70 p-2 font-mono text-[11px] text-fg scrollbar-thin">{c.sql}</pre>
      </details>
      <p className="text-[11.5px] text-faint">A model wrote this SQL. The server filled in the definitions, checked the joins and columns, and worked out the percentages. It is less certain than a fixed plan, so check the reading and the choices.</p>
    </div>
  );
}

function AbstainActions({ a, question, ontologyLabel, unverified }: { a: AgentAnswer; question: string; ontologyLabel: string; unverified?: () => Promise<UnverifiedAnswer> }) {
  const [u, setU] = useState<UnverifiedAnswer | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [error, setError] = useState("");
  const issue = requirementIssueUrl({
    question,
    ontology: ontologyLabel,
    engine: a.engine,
    reason: a.text,
    missing: [...(a.unknownTerms ?? []), ...(a.unplannedTerms ?? []), ...(a.planProblems ?? [])],
  });
  const run = async () => {
    if (!unverified) return;
    setState("busy");
    try {
      setU(await unverified());
      setState("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
      setState("error");
    }
  };
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <a href={issue} target="_blank" rel="noreferrer" className="rounded-full border-[1.5px] border-fg px-2.5 py-1 hover:bg-yellow">
          Propose as a requirement
        </a>
        {unverified && !u && (
          <button type="button" onClick={run} disabled={state === "busy"} className="rounded-full border-[1.5px] border-fg bg-yellow px-2.5 py-1 hover:brightness-95 disabled:opacity-60">
            {state === "busy" ? "Writing SQL…" : "Try an unverified SQL answer"}
          </button>
        )}
      </div>
      <p className="mt-1 text-[11.5px] text-faint">Proposals open a GitHub issue in your own account; this site does not keep them.</p>
      {state === "error" && <p className="mt-1 text-[12.5px] text-warn">{error}</p>}
      {u && <UnverifiedBox u={u} />}
    </div>
  );
}

function AnswerCard({ a, ontologyLabel, question, unverified }: { a: AgentAnswer; ontologyLabel: string; question: string; unverified?: () => Promise<UnverifiedAnswer> }) {
  const [open, setOpen] = useState(false);
  const v = fmtValue(a);
  const tableNode =
    a.table && a.table.rows.length > 0 ? (
      <Table
        dense
        className="max-h-72"
        columns={a.table.columns}
        rows={a.table.rows.map((r) =>
          r.map((c, i) =>
            i === 0 && typeof c === "string" && /^K-\d{5}$/.test(c) ? (
              <Link key={i} href={`/customers/${c}`} className="font-mono text-[12px] text-brand hover:underline">
                {c}
              </Link>
            ) : (
              (c ?? "–")
            ),
          ),
        )}
      />
    ) : null;
  return (
    <div className={`rounded-2xl rounded-tl-md border px-4 py-3 ${a.status === "refused" ? "border-warn/40 bg-warn/5" : a.status === "abstained" ? "border-line-2 bg-panel-2/50" : "border-line bg-panel-2/40"}`}>
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
        {a.status === "answered" && <Badge tone="good">✓ Answered</Badge>}
        {a.checkedSql && <Badge tone="violet">Checked SQL</Badge>}
        {a.evidence && <Badge tone="neutral">{a.evidence.grade}</Badge>}
        {a.status === "abstained" && <Badge>? Abstained</Badge>}
        {a.status === "refused" && (
          <Badge tone="warn">
            <ShieldAlert size={12} aria-hidden /> Refused by policy
          </Badge>
        )}
        <span className="text-[11.5px] text-faint">
          {a.engine === "deterministic" ? "Ontology parser" : `${a.engine === "claude" ? "Claude" : "Mistral"}${a.model ? ` (${a.model})` : ""}`} · {ontologyLabel.split(" · ")[0]} · {a.latencyMs ?? 0} ms
        </span>
      </div>
      {a.notice && <p className="mb-2 rounded-lg border-[1.5px] border-fg bg-yellow px-2.5 py-1.5 text-[12.5px] text-fg">{a.notice}</p>}
      {v && a.status === "answered" && <p className="font-display text-3xl tabular-nums text-fg">{v}</p>}
      <p className="whitespace-pre-line text-[14px] leading-relaxed text-fg/90">
        <Rich text={a.text} />
      </p>
      {a.plan?.intent === "goal" && (
        <p className="mt-1.5 text-[14px]">
          <Link href="/strategy" className="font-bold text-fg underline decoration-pink decoration-2 underline-offset-4 hover:text-brand">Open the scorecard</Link>
        </p>
      )}
      {a.fixedText && (
        <details className="mt-1.5 text-[12.5px] text-muted">
          <summary className="cursor-pointer underline">Show the operators&apos; own words</summary>
          <p className="mt-1 text-fg/80">{a.fixedText}</p>
        </details>
      )}
      {a.modelText && (
        <details className="mt-1.5 text-[12.5px] text-muted">
          <summary className="cursor-pointer underline">Show what {a.engine === "mistral" ? "Mistral" : a.engine === "claude" ? "Claude" : "the model"} wrote (not used as the answer)</summary>
          <p className="mt-1 whitespace-pre-line text-fg/80">
            <Rich text={a.modelText} />
          </p>
        </details>
      )}
      {a.followUpOf && (
        <p className="mb-1 text-[12px] text-muted">
          <span className="font-medium text-fg">Context from the previous answer:</span> {a.followUpOf}.
        </p>
      )}
      {a.executed && (
        <p className="mt-1.5 text-[12.5px] text-muted">
          <span className="font-medium text-fg">Computed:</span> {a.executed}.
        </p>
      )}

      {a.status === "answered" && canRender(a.chart) ? (
        <ChartOrTable a={{ ...a, chart: a.chart }} table={tableNode} />
      ) : (
        tableNode && <div className="mt-3">{tableNode}</div>
      )}
      {a.checkedSql && <CheckedSqlBox c={a.checkedSql} />}
      {a.status === "abstained" && a.unknownTerms && a.unknownTerms.length > 0 && (
        <p className="mt-2 text-[13px] text-muted">
          Unknown to the ontology: {a.unknownTerms.map((u) => `“${u}”`).join(", ")}.{" "}
          <Link href="/ontology" className="text-brand hover:underline">
            Teach it in the Ontology Studio
          </Link>
          .
        </p>
      )}
      {a.status === "abstained" && a.unplannedTerms && a.unplannedTerms.length > 0 && (
        <p className="mt-2 text-[13px] text-muted">
          The limit is the fixed plan, not your ontology: it has no place for {a.unplannedTerms.map((u) => `“${u}”`).join(", ")} in this question.
        </p>
      )}

      {a.status === "abstained" && <AbstainActions a={a} question={question} ontologyLabel={ontologyLabel} unverified={unverified} />}

      {(a.citations.length > 0 || a.policies.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {a.citations.map((c) => (
            <Badge key={c.kind + c.id} tone={KIND_TONE[c.kind] ?? "neutral"}>
              {c.kind}: {c.label}
            </Badge>
          ))}
          {a.policies.map((p) => (
            <Badge key={p} tone="warn">
              policy: {p}
            </Badge>
          ))}
        </div>
      )}

      <button type="button" onClick={() => setOpen(!open)} className="mt-3 inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg" aria-expanded={open}>
        <ChevronDown size={14} className={`transition ${open ? "rotate-180" : ""}`} aria-hidden /> {open ? "Hide" : "Show"} reasoning trace
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <ol className="space-y-1.5 border-l border-line pl-3">
            {a.trace.map((s, i) => (
              <li key={i} className="text-[12.5px]">
                <span className="font-medium text-fg">{s.step}.</span> <span className="text-muted">{s.detail}</span>
              </li>
            ))}
          </ol>
          {a.plan && <pre className="overflow-x-auto rounded-lg border border-line bg-ink/60 p-3 font-mono text-[11.5px] text-muted scrollbar-thin">{JSON.stringify(a.plan, null, 2)}</pre>}
          <p className="text-[11.5px] text-faint">Confidence {Math.round(a.confidence * 100)}%. {a.checkedSql ? "The SQL is checked against the ontology before any data is read." : "The whole plan is checked against the ontology before any data is read, and an answer that leaves out part of the plan is refused."}</p>
        </div>
      )}
    </div>
  );
}

/**
 * Language models answer in Markdown. Shows **bold** and *italic* as such instead of raw asterisks.
 * Text only: no links or HTML are rendered from model output.
 */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^\*\*[^*]+\*\*$/.test(part) ? (
          <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong>
        ) : /^\*[^*]+\*$/.test(part) ? (
          <em key={i}>{part.slice(1, -1)}</em>
        ) : (
          part
        ),
      )}
    </>
  );
}

