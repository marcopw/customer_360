"use client";

import clsx from "clsx";
import { ArrowRight, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { fixed, pct } from "@/lib/money";
import { evaluateClusters, weightToProb } from "@/lib/resolution/cluster";
import { defaultRules, describeRules, NO_MANUAL, resolve, scorePairs, type Edge, type ManualOps, type MatchRules } from "@/lib/resolution/rules";
import { DecisionLog, useDecisions, type Decision } from "./decisions";
import { useApp } from "./providers";
import { Badge, Card, num, Pill, Table } from "./ui";
import { Metric, PairExplorer, SOURCE, Waterfall, type LinkagePayload } from "./viz/resolution-explorer";

const KIND: Record<Edge["kind"], string> = { score: "Fuzzy score", hard_email: "Hard rule: same email", hard_phone: "Hard rule: same phone", manual: "Manual merge" };

/** Rules and manual operations implied by the steward's active decisions, oldest first. */
function fromDecisions(decisions: Decision[], base: MatchRules): { rules: MatchRules; manual: ManualOps; confirmed: Set<string> } {
  const ordered = decisions.filter((d) => d.area === "matching").reverse();
  let rules = base;
  const manual: ManualOps = { splits: [], mustLink: [] };
  const confirmed = new Set<string>();
  for (const d of ordered) {
    if (d.action === "rule") rules = d.payload.rules as MatchRules;
    if (d.action === "unmatch") manual.splits.push({ group: d.payload.group as number[], rest: d.payload.rest as number[] });
    if (d.action === "merge") manual.mustLink.push([Number(d.payload.a), Number(d.payload.b)]);
    if (d.action === "confirm") for (const k of d.payload.records as string[]) confirmed.add(k);
  }
  return { rules, manual, confirmed };
}

interface ClusterView {
  id: number;
  members: number[];
  edges: Edge[];
  weakest: number;
  label: string;
  name: string;
  hard: boolean;
  manual: boolean;
  chain: boolean;
  people: number;
  confirmed: boolean;
}

export function MatchWorkbench() {
  const { post, role } = useApp();
  const { active, add } = useDecisions();
  const [data, setData] = useState<LinkagePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<MatchRules | null>(null);
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState<"review" | "all" | "decided">("review");
  const [q, setQ] = useState("");
  const [showTruth, setShowTruth] = useState(false);
  const [open, setOpen] = useState<number | null>(null); // anchor record index

  useEffect(() => {
    post<LinkagePayload>("/api/linkage")
      .then((d) => {
        setData(d);
        // /resolution?profile=K-… opens that profile's records
        const at = new URLSearchParams(window.location.search).get("profile");
        const i = at ? d.records.findIndex((r) => r.profile === at) : -1;
        if (i >= 0) setOpen(i);
      })
      .catch((e: Error) => setError(e.message));
  }, [post, role]);

  const ids = useMemo(() => data?.comparisons.map((c) => c.id) ?? [], [data]);
  const labels = useMemo(() => Object.fromEntries(data?.comparisons.map((c) => [c.id, c.label]) ?? []), [data]);
  const priorBits = data ? Math.log2(data.prior / (1 - data.prior)) : 0;
  const base = useMemo(() => (data ? defaultRules(data.threshold, ids) : null), [data, ids]);
  const conflict = useMemo(() => {
    if (!data) return () => false;
    const n = data.nameTokens;
    return (a: string, b: string) => data.conflicts[Number(a.slice(1)) * n + Number(b.slice(1))] === "1";
  }, [data]);
  const state = useMemo(() => (base ? fromDecisions(active, base) : null), [active, base]);

  useEffect(() => {
    if (state && draft === null) setDraft(state.rules);
  }, [state, draft]);

  const run = useMemo(() => {
    if (!data || !state) return null;
    return (rules: MatchRules, manual: ManualOps) => {
      const scored = scorePairs(data.pairs, data.bayesFactors, priorBits, ids, rules);
      const res = resolve(data.records.length, scored, rules, data.guards, conflict, manual);
      return { scored, res, metrics: evaluateClusters(res.clusterOf, data.truth, rules.threshold, res.blocked) };
    };
  }, [data, state, priorBits, ids, conflict]);

  const applied = useMemo(() => (run && state ? run(state.rules, state.manual) : null), [run, state]);
  const preview = useMemo(() => (run && draft && state ? run(draft, state.manual) : null), [run, draft, state]);
  const pipeline = useMemo(() => (run && base ? run(base, NO_MANUAL).metrics : null), [run, base]);

  const clusters = useMemo<ClusterView[]>(() => {
    if (!data || !applied || !state) return [];
    const members = new Map<number, number[]>();
    applied.res.clusterOf.forEach((c, i) => members.set(c, [...(members.get(c) ?? []), i]));
    const edgesOf = new Map<number, Edge[]>();
    for (const e of applied.res.edges) {
      const c = applied.res.clusterOf[e.a];
      edgesOf.set(c, [...(edgesOf.get(c) ?? []), e]);
    }
    const direct = new Set(applied.scored.filter((s) => s.w >= state.rules.threshold || s.hard).map((s) => `${s.a}|${s.b}`));
    const out: ClusterView[] = [];
    for (const [id, m] of members) {
      const edges = edgesOf.get(id) ?? [];
      const profiles = new Map<string, number>();
      for (const i of m) {
        const p = data.records[i].profile;
        if (p) profiles.set(p, (profiles.get(p) ?? 0) + 1);
      }
      const label = [...profiles.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? data.records[m[0]].key;
      // chain: some pair of members has no direct candidate pair at or above the threshold
      let chain = false;
      outer: for (let x = 0; x < m.length && m.length <= 12; x++)
        for (let y = x + 1; y < m.length; y++)
          if (!direct.has(`${m[x]}|${m[y]}`) && !direct.has(`${m[y]}|${m[x]}`)) {
            chain = true;
            break outer;
          }
      out.push({
        id,
        members: m,
        edges,
        weakest: edges.length ? Math.min(...edges.map((e) => e.w)) : Infinity,
        label,
        name: data.records[m[0]].name,
        hard: edges.some((e) => e.kind.startsWith("hard")),
        manual: edges.some((e) => e.kind === "manual") || state.manual.splits.some((sp) => m.some((i) => sp.group.includes(i) || sp.rest.includes(i))),
        chain,
        people: new Set(m.map((i) => data.truth[i]).filter(Boolean)).size,
        confirmed: m.every((i) => state.confirmed.has(data.records[i].key)),
      });
    }
    // a profile split in two keeps its id on the larger part; the other part is a new profile
    const seen = new Set<string>();
    for (const c of [...out].sort((x, y) => y.members.length - x.members.length)) {
      if (seen.has(c.label)) c.label = `New, split from ${c.label}`;
      else seen.add(c.label);
    }
    return out;
  }, [data, applied, state]);

  const shown = useMemo(() => {
    if (!state) return [];
    const t = state.rules.threshold;
    const needle = q.trim().toLowerCase();
    return clusters
      .filter((c) => c.members.length > 1 || c.manual)
      .filter((c) => {
        if (needle) return c.label.toLowerCase().includes(needle) || c.members.some((i) => `${data!.records[i].key} ${data!.records[i].name}`.toLowerCase().includes(needle));
        if (filter === "decided") return c.manual || c.confirmed;
        if (filter === "review") return !c.confirmed && (c.weakest < t + 6 || c.chain || c.hard || c.manual);
        return true;
      })
      .sort((a, b) => Number(b.manual) - Number(a.manual) || a.weakest - b.weakest || b.members.length - a.members.length);
  }, [clusters, filter, q, state, data]);

  if (error) return <p className="text-[13px] text-s8">{error}</p>;
  if (!data || !applied || !preview || !draft || !state || !pipeline) return <div className="h-80 animate-pulse rounded-xl bg-panel-2/40" aria-label="Loading linkage data" />;

  const steward = role === "steward";
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.rules);
  const applyRules = () => {
    add({ role, area: "matching", target: "rules", targetLabel: "match rules", action: "rule", before: describeRules(state.rules, labels), after: describeRules(draft, labels), reason: reason.trim(), payload: { rules: draft } });
    setReason("");
  };
  const m = preview.metrics;
  const a = applied.metrics;
  const openCluster = open !== null ? clusters.find((c) => c.members.includes(open)) ?? null : null;

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Match rules"
        subtitle="Hard rules link records whatever the score; fuzzy rules decide which comparisons add evidence and where the threshold sits; guardrails veto merges. Changes preview live below and only take effect when a data steward applies them."
      >
        <div className="grid gap-5 lg:grid-cols-3">
          <fieldset className="rounded-2xl border-2 border-fg/25 p-4">
            <legend className="px-1 text-[13px] font-bold text-fg">Hard rules</legend>
            <Toggle label="Same email address" help="Exact match after lower-casing and trimming" on={draft.hardEmail} set={(v) => setDraft({ ...draft, hardEmail: v })} />
            <Toggle label="Same phone number" help="Exact match in E.164 format" on={draft.hardPhone} set={(v) => setDraft({ ...draft, hardPhone: v })} />
            <p className="mt-2 text-[12px] leading-snug text-muted">Hard rules still respect the guardrails, so a family sharing one email address is not fused.</p>
          </fieldset>
          <fieldset className="rounded-2xl border-2 border-fg/25 p-4">
            <legend className="px-1 text-[13px] font-bold text-fg">Fuzzy rules</legend>
            <label htmlFor="thr" className="flex items-center gap-2 text-[13px] text-fg">
              Threshold <span className="font-mono">{draft.threshold} bits</span>
              <span className="text-[12px] text-muted">({pct(weightToProb(draft.threshold), draft.threshold > 10 ? 3 : 1)})</span>
            </label>
            <input id="thr" type="range" min={-6} max={30} step={1} value={draft.threshold} onChange={(e) => setDraft({ ...draft, threshold: Number(e.target.value) })} className="mt-1 w-full accent-[#e5218f]" />
            <div className="mt-2 grid grid-cols-2 gap-x-3">
              {data.comparisons.map((c) => (
                <Toggle key={c.id} small label={c.label} on={draft.use[c.id] !== false} set={(v) => setDraft({ ...draft, use: { ...draft.use, [c.id]: v } })} />
              ))}
            </div>
          </fieldset>
          <fieldset className="rounded-2xl border-2 border-fg/25 p-4">
            <legend className="px-1 text-[13px] font-bold text-fg">Guardrails</legend>
            <Toggle label="Different birth dates" help="Never merge clusters with conflicting dates of birth" on={draft.guardDob} set={(v) => setDraft({ ...draft, guardDob: v })} />
            <Toggle label="Clashing first names" help="Never merge 'Jan' and 'Pieter' even at the same address" on={draft.guardFirstName} set={(v) => setDraft({ ...draft, guardFirstName: v })} />
          </fieldset>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Metric label="Precision" value={pct(m.precision, 1)} hint={delta(m.precision, a.precision, "applied")} />
          <Metric label="Recall" value={pct(m.recall, 1)} hint={delta(m.recall, a.recall, "applied")} />
          <Metric label="F1" value={pct(m.f1, 1)} hint={delta(m.f1, a.f1, "applied")} strong />
          <Metric label="Profiles" value={num(m.clusters)} hint={`${num(m.truePersons)} real people`} />
          <Metric label="Wrongly fused" value={String(m.overMerged)} hint="Profiles holding two or more people" warn={m.overMerged > 5} />
          <Metric label="Merges blocked" value={String(m.mergesBlocked)} hint="Vetoed by a guardrail" />
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          {steward ? (
            <>
              <label className="flex min-w-[280px] flex-1 flex-col gap-1 text-[13px] text-fg">
                Reason, for the audit trail
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why change the rules?" className="rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 outline-none focus:border-fg" />
              </label>
              <button type="button" disabled={!dirty || reason.trim().length < 3} onClick={applyRules} className="rounded-xl bg-fg px-4 py-2 text-[13.5px] font-semibold text-paper hover:bg-pink hover:text-fg disabled:opacity-40">
                Apply rules
              </button>
              <button type="button" disabled={!dirty} onClick={() => setDraft(state.rules)} className="rounded-xl border-2 border-fg/30 px-4 py-2 text-[13.5px] font-semibold text-fg disabled:opacity-40">
                Discard changes
              </button>
            </>
          ) : (
            <p className="text-[13px] text-muted">You can try rules here; only a data steward can apply them. Switch your role in the top bar.</p>
          )}
          {dirty && <Badge tone="warn">Preview, not applied</Badge>}
        </div>
      </Card>

      <Card title="Pairs under these rules" subtitle="Every candidate pair re-scored live with the rules above.">
        <PairExplorer data={data} weights={preview.scored.map((s) => s.w)} threshold={draft.threshold} use={draft.use} />
      </Card>

      <Card
        title="Matched entities"
        subtitle={`Every profile built from more than one record, with the links that joined it. ${num(a.clusters)} profiles under the applied rules and decisions (F1 ${pct(a.f1, 1)}; the pipeline had ${pct(pipeline.f1, 1)}). Riskiest first: weak links, chains and hard-rule links.`}
        action={
          <label className="flex items-center gap-2 whitespace-nowrap text-[12.5px] text-muted">
            <input type="checkbox" checked={showTruth} onChange={(e) => setShowTruth(e.target.checked)} className="accent-[#e5218f]" /> Show answer key
          </label>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Pill active={filter === "review"} onClick={() => setFilter("review")}>
            Needs review
          </Pill>
          <Pill active={filter === "all"} onClick={() => setFilter("all")}>
            All merged ({num(clusters.filter((c) => c.members.length > 1).length)})
          </Pill>
          <Pill active={filter === "decided"} onClick={() => setFilter("decided")}>
            Decided
          </Pill>
          <label className="relative ml-auto">
            <span className="sr-only">Find a profile or record</span>
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, K-id or record key" className="w-56 rounded-full border-2 border-fg/30 bg-panel py-1.5 pl-8 pr-2 text-[13px] text-fg outline-none focus:border-fg" />
          </label>
        </div>
        <Table
          dense
          className="max-h-[520px]"
          columns={["Profile", "Records", "Weakest link", "Joined by", "Status", ...(showTruth ? ["Answer key"] : []), ""]}
          rows={shown.slice(0, 120).map((c) => [
            <div key="p">
              <span className="font-mono text-[12px] text-fg">{c.label}</span>
              <span className="block text-[12px] text-muted">{c.name}</span>
            </div>,
            <div key="r" className="text-[12px]">
              <span className="tabular-nums text-fg">{c.members.length}</span>{" "}
              <span className="text-muted">{[...new Set(c.members.map((i) => SOURCE[data.records[i].source]))].join(", ")}</span>
            </div>,
            <span key="w" className={clsx("font-mono text-[12px]", c.weakest < state.rules.threshold + 4 ? "text-s8" : "text-fg")}>
              {Number.isFinite(c.weakest) ? `${fixed(c.weakest, 1)} bits` : c.members.length > 1 ? "manual" : "–"}
            </span>,
            <div key="k" className="flex flex-wrap gap-1">
              {[...new Set(c.edges.map((e) => e.kind))].map((k) => (
                <Badge key={k} tone={k === "manual" ? "violet" : k === "score" ? "neutral" : "warn"}>
                  {KIND[k]}
                </Badge>
              ))}
              {c.chain && <Badge tone="warn">Chain</Badge>}
            </div>,
            <span key="s">{c.confirmed ? <Badge tone="good">✓ Confirmed</Badge> : c.manual ? <Badge tone="violet">Changed</Badge> : <Badge>Automatic</Badge>}</span>,
            ...(showTruth ? [<span key="t" className={clsx("text-[12px]", c.people > 1 ? "font-bold text-s8" : "text-muted")}>{c.people > 1 ? `${c.people} people` : "1 person"}</span>] : []),
            <button key="o" type="button" onClick={() => setOpen(c.members[0])} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border-2 border-fg px-2.5 py-0.5 text-[12px] font-bold text-fg hover:bg-yellow">
              Review <ArrowRight size={12} aria-hidden />
            </button>,
          ])}
        />
        <p className="mt-2 text-[12px] text-faint">
          {shown.length > 120 ? `Showing 120 of ${num(shown.length)}. Search to narrow down. ` : ""}A chain means some records in the profile never matched each other directly, only through a third record.
        </p>
      </Card>

      <Card title="Decisions" subtitle="Every rule change, split, merge and confirmation, newest first. Undo one and the profiles recalculate.">
        <DecisionLog area="matching" />
      </Card>

      {openCluster && (
        <ClusterDrawer
          data={data}
          cluster={openCluster}
          scored={applied.scored}
          rules={state.rules}
          clusterOf={applied.res.clusterOf}
          priorBits={priorBits}
          steward={steward}
          showTruth={showTruth}
          onClose={() => setOpen(null)}
          onDecide={(d) => {
            add({ role, area: "matching", ...d });
            if (d.action === "unmatch") setOpen((d.payload.rest as number[])[0] ?? null);
          }}
          onOpen={(i) => setOpen(i)}
        />
      )}
    </div>
  );
}

function delta(now: number, then: number, what: string) {
  const d = (now - then) * 100;
  if (Math.abs(d) < 0.05) return `same as ${what}`;
  return `${d > 0 ? "+" : ""}${fixed(d, 1)} points vs ${what}`;
}

function Toggle({ label, help, on, set, small }: { label: string; help?: string; on: boolean; set: (v: boolean) => void; small?: boolean }) {
  return (
    <label className={clsx("flex cursor-pointer items-start gap-2", small ? "py-0.5 text-[12.5px]" : "py-1 text-[13px]")}>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="mt-0.5 accent-[#e5218f]" />
      <span>
        <span className="text-fg">{label}</span>
        {help && <span className="block text-[11.5px] leading-snug text-muted">{help}</span>}
      </span>
    </label>
  );
}

function ClusterDrawer({
  data,
  cluster,
  scored,
  rules,
  clusterOf,
  priorBits,
  steward,
  showTruth,
  onClose,
  onDecide,
  onOpen,
}: {
  data: LinkagePayload;
  cluster: ClusterView;
  scored: ReturnType<typeof scorePairs>;
  rules: MatchRules;
  clusterOf: Int32Array;
  priorBits: number;
  steward: boolean;
  showTruth: boolean;
  onClose: () => void;
  onDecide: (d: Omit<Decision, "id" | "at" | "role" | "area">) => void;
  onOpen: (record: number) => void;
}) {
  const [reason, setReason] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [why, setWhy] = useState<number | null>(null);
  const [mergeQ, setMergeQ] = useState("");
  const inCluster = useMemo(() => new Set(cluster.members), [cluster]);
  useEffect(() => setPicked(new Set()), [cluster]);
  const split = (group: number[]) => {
    const rest = cluster.members.filter((i) => !group.includes(i));
    onDecide({
      target: cluster.label,
      targetLabel: `${group.length} record${group.length > 1 ? "s" : ""} out of ${cluster.label}`,
      action: "unmatch",
      before: `one profile of ${cluster.members.length} records`,
      after: `${group.map((i) => data.records[i].key).join(", ")} in a new profile`,
      reason: reason.trim(),
      payload: { group, rest, keys: group.map((i) => data.records[i].key) },
    });
    setReason("");
    setPicked(new Set());
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const nearMisses = useMemo(
    () =>
      scored
        .filter((s) => inCluster.has(s.a) !== inCluster.has(s.b) && s.w >= rules.threshold - 10)
        .sort((x, y) => y.w - x.w)
        .slice(0, 8),
    [scored, inCluster, rules.threshold],
  );
  const mergeHits = useMemo(() => {
    const n = mergeQ.trim().toLowerCase();
    if (n.length < 3) return [];
    const seen = new Set<number>();
    const out: number[] = [];
    data.records.forEach((r, i) => {
      if (out.length >= 6 || inCluster.has(i) || seen.has(clusterOf[i])) return;
      if (`${r.profile ?? ""} ${r.key} ${r.name}`.toLowerCase().includes(n)) {
        seen.add(clusterOf[i]);
        out.push(i);
      }
    });
    return out;
  }, [mergeQ, data.records, inCluster, clusterOf]);

  const rec = (i: number) => data.records[i];
  const ok = reason.trim().length >= 3;
  const otherLabel = (i: number) => rec(i).profile ?? rec(i).key;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-labelledby="cluster-title">
      <button type="button" aria-label="Close review" className="absolute inset-0 bg-fg/30" onClick={onClose} />
      <div className="relative h-full w-full max-w-[880px] overflow-y-auto border-l-[3px] border-fg bg-paper p-6 pb-44 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <p className="text-[12px] font-bold uppercase tracking-wider text-muted">Match review</p>
            <h2 id="cluster-title" className="mt-1 font-display text-2xl leading-tight text-fg">
              {cluster.label} · {cluster.name}
            </h2>
            <p className="mt-1 text-[13px] text-muted">
              {cluster.members.length} records joined by {cluster.edges.length} links{cluster.chain ? ", partly through a chain" : ""}.{" "}
              {/^K-\d+$/.test(cluster.label) && (
                <Link href={`/customers/${cluster.label}`} className="font-bold text-fg underline decoration-pink decoration-2 underline-offset-2">
                  Open profile
                </Link>
              )}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full border-2 border-fg p-1.5 text-fg hover:bg-yellow" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {showTruth && (
          <p className={clsx("mt-3 rounded-xl border-2 px-3 py-2 text-[13px]", cluster.people > 1 ? "border-fg bg-[#ff9aa6] text-fg" : "border-fg/30 text-muted")}>
            Answer key: {cluster.people > 1 ? `these records belong to ${cluster.people} different people. A split is the right call.` : "all records belong to one person."}
          </p>
        )}

        <h3 className="mt-6 text-[15px] font-bold text-fg">Records</h3>
        <Table
          dense
          className="mt-2"
          columns={["", "Record", "Name", "Email", "Phone", "Postcode", "Birth date", ...(showTruth ? ["Person"] : [])]}
          rows={cluster.members.map((i) => [
            steward && cluster.members.length > 1 ? (
              <input
                key="s"
                type="checkbox"
                aria-label={`Select ${rec(i).key}`}
                checked={picked.has(i)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(i);
                  else next.delete(i);
                  setPicked(next);
                }}
                className="accent-[#e5218f]"
              />
            ) : (
              <span key="s" />
            ),
            <div key="k">
              <span className="whitespace-nowrap font-mono text-[11.5px] text-fg">{rec(i).key}</span>
              <span className="block text-[11px] text-muted">{SOURCE[rec(i).source]}</span>
            </div>,
            <span key="n" className="whitespace-nowrap text-[12px]">{rec(i).name || "–"}</span>,
            <span key="e" className="font-mono text-[11.5px]">{rec(i).email ?? "–"}</span>,
            <span key="p" className="font-mono text-[11.5px]">{rec(i).phone ?? "–"}</span>,
            <span key="z" className="whitespace-nowrap font-mono text-[11.5px]">{rec(i).postcode ?? "–"}</span>,
            <span key="d" className="whitespace-nowrap font-mono text-[11.5px]">{rec(i).dob ?? "–"}</span>,
            ...(showTruth ? [<span key="t" className="font-mono text-[11px] text-muted">{data.truth[i] ?? "–"}</span>] : []),
          ])}
        />
        {!data.steward && <p className="mt-1 text-[12px] text-muted">Personal data is masked for your role.</p>}

        <h3 className="mt-6 text-[15px] font-bold text-fg">Why they matched</h3>
        <ul className="mt-2 flex flex-col gap-1.5">
          {cluster.edges.map((e, k) => (
            <li key={k} className="rounded-xl border-[1.5px] border-fg/25 bg-panel px-3 py-2 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-fg">{rec(e.a).key}</span>
                <span className="text-faint">with</span>
                <span className="font-mono text-fg">{rec(e.b).key}</span>
                <Badge tone={e.kind === "manual" ? "violet" : e.kind === "score" ? "neutral" : "warn"}>{KIND[e.kind]}</Badge>
                {Number.isFinite(e.w) && <span className="font-mono text-muted">{fixed(e.w, 1)} bits</span>}
                {e.pair !== null && (
                  <button type="button" onClick={() => setWhy(why === e.pair ? null : e.pair)} className="ml-auto text-[12px] font-bold text-fg underline decoration-pink decoration-2 underline-offset-2">
                    {why === e.pair ? "Hide evidence" : "Show evidence"}
                  </button>
                )}
              </div>
              {why === e.pair && e.pair !== null && <Waterfall priorBits={priorBits} pair={data.pairs[e.pair]} bf={data.bayesFactors} comparisons={data.comparisons} use={rules.use} />}
            </li>
          ))}
        </ul>

        {steward ? (
          <>
            <h3 className="mt-6 text-[15px] font-bold text-fg">Decide</h3>
            <label className="mt-2 flex flex-col gap-1 text-[13px] text-fg">
              Reason, for the audit trail (needed for every action)
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="For example: different birth dates on the loyalty card and the CRM" className="rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 outline-none focus:border-fg" />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!ok || cluster.confirmed}
                onClick={() => {
                  onDecide({ target: cluster.label, targetLabel: cluster.label, action: "confirm", before: "automatic", after: `confirmed, ${cluster.members.length} records`, reason: reason.trim(), payload: { records: cluster.members.map((i) => rec(i).key) } });
                  setReason("");
                }}
                className="rounded-xl bg-fg px-4 py-2 text-[13px] font-semibold text-paper hover:bg-pink hover:text-fg disabled:opacity-40"
              >
                {cluster.confirmed ? "Confirmed" : "Confirm this profile"}
              </button>
              <button
                type="button"
                disabled={!ok || picked.size === 0 || picked.size === cluster.members.length}
                onClick={() => split([...picked])}
                className="rounded-xl border-2 border-fg px-4 py-2 text-[13px] font-semibold text-fg hover:bg-[#ff9aa6] disabled:opacity-40"
              >
                Split {picked.size || ""} selected into a new profile
              </button>
              <span className="self-center text-[12.5px] text-muted">Tick the records that belong to someone else in the table above.</span>
            </div>

            <h3 className="mt-6 text-[15px] font-bold text-fg">Merge another profile into this one</h3>
            {nearMisses.length > 0 && (
              <>
                <p className="mt-1 text-[12.5px] text-muted">Closest candidates that were kept apart:</p>
                <ul className="mt-1 flex flex-col gap-1.5">
                  {nearMisses.map((s) => {
                    const other = inCluster.has(s.a) ? s.b : s.a;
                    const mine = other === s.a ? s.b : s.a;
                    return (
                      <li key={s.i} className="flex flex-wrap items-center gap-2 rounded-xl border-[1.5px] border-fg/25 bg-panel px-3 py-1.5 text-[12.5px]">
                        <span className="font-mono text-fg">{otherLabel(other)}</span>
                        <span className="text-muted">{rec(other).name}</span>
                        <span className="text-faint">{SOURCE[rec(other).source]}</span>
                        <span className="font-mono text-muted">{fixed(s.w, 1)} bits</span>
                        <button type="button" onClick={() => onOpen(other)} className="ml-auto text-[12px] font-bold text-fg underline decoration-pink decoration-2 underline-offset-2">
                          View
                        </button>
                        <button
                          type="button"
                          disabled={!ok}
                          onClick={() => {
                            onDecide({ target: cluster.label, targetLabel: `${otherLabel(other)} into ${cluster.label}`, action: "merge", before: "two profiles", after: `one profile (${rec(mine).key} with ${rec(other).key})`, reason: reason.trim(), payload: { a: mine, b: other } });
                            setReason("");
                          }}
                          className="rounded-full border-2 border-fg px-2.5 py-0.5 text-[12px] font-bold text-fg hover:bg-yellow disabled:opacity-40"
                        >
                          Merge
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <label className="relative mt-3 block">
              <span className="sr-only">Find a profile to merge</span>
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
              <input value={mergeQ} onChange={(e) => setMergeQ(e.target.value)} placeholder="Or search by name, K-id or record key" className="w-full rounded-full border-2 border-fg/30 bg-panel py-1.5 pl-8 pr-2 text-[13px] text-fg outline-none focus:border-fg" />
            </label>
            {mergeHits.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1.5">
                {mergeHits.map((i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl border-[1.5px] border-fg/25 bg-panel px-3 py-1.5 text-[12.5px]">
                    <span className="font-mono text-fg">{otherLabel(i)}</span>
                    <span className="text-muted">{rec(i).name}</span>
                    <span className="text-faint">{SOURCE[rec(i).source]}</span>
                    <button
                      type="button"
                      disabled={!ok}
                      onClick={() => {
                        onDecide({ target: cluster.label, targetLabel: `${otherLabel(i)} into ${cluster.label}`, action: "merge", before: "two profiles", after: `one profile (${rec(cluster.members[0]).key} with ${rec(i).key})`, reason: reason.trim(), payload: { a: cluster.members[0], b: i } });
                        setReason("");
                        setMergeQ("");
                      }}
                      className="ml-auto rounded-full border-2 border-fg px-2.5 py-0.5 text-[12px] font-bold text-fg hover:bg-yellow disabled:opacity-40"
                    >
                      Merge
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-[12px] text-muted">A manual merge overrides the guardrails; a split overrides every rule and every merge. Both stay until you undo them in the decision log.</p>
          </>
        ) : (
          <p className="mt-6 rounded-xl border-2 border-dashed border-fg/30 px-3 py-2 text-[13px] text-muted">Only data stewards can split, merge or confirm profiles. Switch your role to Data steward in the top bar.</p>
        )}
      </div>
    </div>
  );
}
