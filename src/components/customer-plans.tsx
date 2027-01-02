"use client";

/** The plans this customer is in, and whether they get the action or are held out (ADR 0057, 0058). */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ProfileLite } from "@/lib/profile/types";
import { planAudience } from "@/lib/strategy/audience";
import { type Decision, loadLog } from "@/lib/strategy/decisions";
import { activeModel, loadStore } from "@/lib/strategy/drafts";
import { day } from "@/lib/strategy/goal-words";
import type { StrategyModel } from "@/lib/strategy/types";
import { useApp } from "./providers";
import { LINK } from "./strategy-parts";
import { Badge, Card } from "./ui";

export function CustomerPlans({ id, shippedModel }: { id: string; shippedModel: StrategyModel }) {
  const { post } = useApp();
  const [plans, setPlans] = useState<{ decisions: Decision[]; model: StrategyModel } | null>(null);
  const [rows, setRows] = useState<ProfileLite[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    try {
      const open = loadLog(window.localStorage).decisions.filter((d) => d.status !== "rejected");
      setPlans({ decisions: open, model: activeModel(loadStore(window.localStorage)) ?? shippedModel });
    } catch {
      setPlans({ decisions: [], model: shippedModel });
    }
  }, [shippedModel]);
  const wanted = !!plans?.decisions.length;
  // Who is held out is drawn over everyone in the plan, so the whole list is needed, and only then.
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    post<{ rows: ProfileLite[] }>("/api/customers")
      .then((d) => live && setRows(d.rows))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [wanted, post]);
  const mine = useMemo(
    () => (plans && rows ? plans.decisions.flatMap((d) => { const group = planAudience(rows, d, plans.model).get(id); return group ? [{ d, group }] : []; }) : []),
    [plans, rows, id],
  );
  // Most visitors have no plans yet: an empty card would only push the profile down.
  if (!wanted) return null;
  return (
    <Card title="Plans for this customer" subtitle="From the decisions in this browser.">
      {failed ? (
        <p className="text-[15px] text-fg">The customer list could not be read, so I can&apos;t say which plans this customer is in. Reload the page to try again.</p>
      ) : !rows ? (
        <div className="h-16 animate-pulse rounded-xl bg-panel-2/60" role="status" aria-label="Looking up the plans" />
      ) : !mine.length ? (
        <p className="text-[15px] text-fg">This customer is in none of your plans. <Link href="/strategy/plan" className={LINK}>Open the plan</Link></p>
      ) : (
        <ul className="grid gap-3">
          {mine.map(({ d, group }) => (
            <li key={d.id} className="rounded-[16px] border-2 border-fg bg-paper p-4 text-[15px] leading-snug text-fg">
              <p className="flex flex-wrap items-center gap-2">
                <b>{d.option.label}</b>
                <Badge tone={group === "held_out" ? "warn" : "good"}>{group === "held_out" ? "Held out" : "Gets it"}</Badge>
                <Badge>{d.status === "approved" ? "Approved" : "Waiting for approval"}</Badge>
              </p>
              <p className="mt-2">
                {group === "held_out"
                  ? `Held out at random from ${day(d.plan.start)} to ${day(d.plan.review)}. Leave this customer out of this action, or the result can't be measured.`
                  : `Gets this action from ${day(d.plan.start)}. The result is read on ${day(d.plan.review)}.`}{" "}
                <Link href={`/audiences?decision=${encodeURIComponent(d.id)}`} className={LINK}>See everyone in this plan</Link>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
