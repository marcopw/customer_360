"use client";

/** The exact customers of one decision on the plan board, with the people held out at random (ADR 0057). */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ProfileLite } from "@/lib/profile/types";
import { type Group, planAudience } from "@/lib/strategy/audience";
import type { TreeArtifact } from "@/lib/strategy/tree";
import type { StrategyModel } from "@/lib/strategy/types";
import { useApp } from "./providers";
import { LINK, Loading } from "./strategy-parts";
import { Badge, Card, eur, num, Pill, Stat, Table } from "./ui";
import { useStrategy } from "./use-strategy";

const PAGE = 20;
const GROUP: Record<Group, string> = { reached: "Gets it", held_out: "Held out" };

export function PlanAudience({ id, shipped, shippedModel }: { id: string; shipped: TreeArtifact; shippedModel: StrategyModel }) {
  const { post, role, ontology } = useApp();
  const s = useStrategy(shipped, shippedModel);
  const [rows, setRows] = useState<ProfileLite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Group | "all">("all");
  const [page, setPage] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    post<{ rows: ProfileLite[] }>("/api/customers")
      .then((d) => live && setRows(d.rows))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Request failed"));
    return () => {
      live = false;
    };
  }, [post]);
  const d = s.log.decisions.find((x) => x.id === id);
  const view = useMemo(() => {
    if (!rows || !d) return null;
    const groups = planAudience(rows, d, s.model);
    const people = rows.filter((r) => groups.has(r.id)).sort((a, b) => b.clv - a.clv);
    // One person in two running plans makes both tests harder to read.
    const others = s.log.decisions.filter((x) => x.id !== d.id && x.status === "approved" && x.plan.start < d.plan.review && d.plan.start < x.plan.review).map((x) => planAudience(rows, x, s.model));
    return { groups, people, shared: people.filter((p) => others.some((o) => o.has(p.id))).length, noEmail: people.filter((p) => !p.email).length };
  }, [rows, d, s.model, s.log.decisions]);

  if (error) return <p className="text-[14px] text-fg">{error}</p>;
  if (!s.ready || !rows) return <Loading label="Loading the customers of this plan" />;
  if (!d || !view)
    return (
      <p className="text-[15px] text-fg">
        This plan is not in this browser. Decisions are kept where they were made, and travel as an export. <Link href="/strategy/plan" className={LINK}>Open the plan</Link>
      </p>
    );
  const { groups, people } = view;
  const heldOut = people.filter((p) => groups.get(p.id) === "held_out").length;
  const planned = d.plan.audience.reduce((n, a) => n + a.reached + a.heldOut, 0);
  const email = s.model.levers.find((l) => l.id === d.plan.leverId)?.sizing?.unit !== "pct";
  const listed = show === "all" ? people : people.filter((p) => groups.get(p.id) === show);
  const pages = Math.max(1, Math.ceil(listed.length / PAGE));
  const k = Number(ontology.policies.find((p) => p.kind === "min_group_size" && p.roles.includes(role))?.params?.k ?? 0);
  const consent = ontology.policies.some((p) => p.kind === "consent_for_activation" && p.roles.includes(role));
  const blocked =
    d.status !== "approved" ? "The file is available once the plan is approved." : !consent ? "The active ontology has no consent policy for your role. Switch to Level 3." : people.length < k ? `Groups under ${k} people cannot be exported, so nobody can be singled out.` : null;
  const download = () => {
    const file = `plan-${d.id}.csv`;
    const csv = ["customer_id,group,country", ...people.map((p) => `${p.id},${groups.get(p.id)},${p.country ?? ""}`)].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setSaved(`Downloaded ${file} with ${num(people.length)} customers.`);
  };
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="rounded-2xl border-2 border-fg bg-yellow px-4 py-3 text-[15px] text-fg">
        <b>{d.option.label}, {d.plan.audience.map((a) => a.country).join(" and ")}.</b> {d.status === "approved" ? "Approved" : d.status === "rejected" ? "Rejected" : "Waiting for approval"}. Runs from {d.plan.start}, read on {d.plan.review}.{" "}
        <Link href="/strategy/plan?view=decisions" className="font-bold underline underline-offset-4">Back to the plan</Link> · <Link href="/audiences" className="font-bold underline underline-offset-4">Build another audience</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Customers in the plan" value={num(people.length)} sub={people.length === planned ? "Exactly as planned" : `${num(planned)} when it was planned`} />
        <Stat label="Get it" value={num(people.length - heldOut)} sub={d.plan.size} tone="brand" />
        <Stat label="Held out at random" value={num(heldOut)} sub="They get nothing, and show what would have happened anyway" />
      </div>
      {(view.shared > 0 || (email && view.noEmail > 0)) && (
        <ul className="list-disc rounded-2xl border-2 border-fg px-4 py-3 pl-8 text-[14px] text-fg">
          {view.shared > 0 && <li>{num(view.shared)} of them are also in another approved plan that runs at the same time. That makes both harder to read.</li>}
          {email && view.noEmail > 0 && <li>{num(view.noEmail)} gave consent but have no email address, so the message cannot reach them. They are in both groups alike.</li>}
        </ul>
      )}
      <Card
        title={`Who is in it (${num(listed.length)})`}
        subtitle="Drawn from the decision itself, so this list is the same each time you open it. Personal data is masked for your role."
        action={
          <div className="flex flex-wrap gap-1.5">
            {(["all", "reached", "held_out"] as const).map((g) => (
              <Pill key={g} active={show === g} onClick={() => (setShow(g), setPage(0))}>{g === "all" ? "Everyone" : GROUP[g]}</Pill>
            ))}
          </div>
        }
      >
        <Table
          dense
          columns={["Profile", "Name", "Country", "Segment", "Lifetime value", "Group"]}
          rows={listed.slice(page * PAGE, page * PAGE + PAGE).map((r) => [
            <Link key="id" href={`/customers/${r.id}`} className={`${LINK} whitespace-nowrap`}>{r.id}</Link>,
            r.name,
            r.country,
            r.segment,
            eur(r.clv),
            <Badge key="g" tone={groups.get(r.id) === "reached" ? "brand" : "neutral"}>{GROUP[groups.get(r.id)!]}</Badge>,
          ])}
        />
        {pages > 1 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
            <span>{num(page * PAGE + 1)} to {num(Math.min(listed.length, page * PAGE + PAGE))} of {num(listed.length)}</span>
            <span className="flex gap-1.5">
              <Pill active={false} onClick={() => setPage(Math.max(0, page - 1))}>Previous</Pill>
              <Pill active={false} onClick={() => setPage(Math.min(pages - 1, page + 1))}>Next</Pill>
            </span>
          </div>
        )}
        <button type="button" onClick={download} disabled={blocked !== null} className="mt-5 min-h-11 rounded-xl bg-fg px-4 text-[14px] font-bold text-paper disabled:opacity-40">
          Export both groups as CSV
        </button>
        <p className="mt-2 text-[13px] text-muted" role="status">{saved ?? blocked ?? "The file holds customer IDs and their group, no contact details. Keep the held-out group out of every other campaign."}</p>
      </Card>
    </div>
  );
}
