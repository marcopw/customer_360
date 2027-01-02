import type { Metadata } from "next";
import Link from "next/link";
import { num, pct } from "@/components/ui";
import { ROUTES, stepHref } from "@/lib/routes";
import { getEvalRuns, getImpact } from "@/lib/server/artifacts";
import { REPO_URL } from "@/lib/site";

export const metadata: Metadata = { title: { absolute: "Customer 360 Engine · Kestrel Outdoor B.V." } };

const INKS = ["bg-pink", "bg-teal", "bg-yellow"];
const PRINT = { mixBlendMode: "multiply" } as const;

/** The cover (ADR 0059): one screen for a visitor, outside the app. Every figure is read from the pipeline. */
export default function CoverPage() {
  const impact = getImpact();
  const runs = getEvalRuns();
  const first = runs[0];
  const last = runs[runs.length - 1];
  return (
    <main className="relative mx-auto flex min-h-screen max-w-[1400px] flex-col justify-between gap-9 overflow-hidden px-5 py-7 md:px-12 md:py-9">
      <svg viewBox="0 0 620 560" aria-hidden className="pointer-events-none absolute -right-28 -top-24 w-[62%] max-w-[620px] max-md:opacity-25 md:-right-10 md:-top-8 md:w-[46%]">
        <circle cx="230" cy="260" r="210" fill="#ff48b0" style={PRINT} />
        <circle cx="400" cy="220" r="180" fill="#00a7b5" style={PRINT} />
        <circle cx="330" cy="390" r="130" fill="#ffd23f" style={PRINT} />
      </svg>
      <p className="relative font-display text-[18px] text-fg">one customer</p>
      <div className="relative flex max-w-[660px] flex-col gap-6">
        <h1 className="font-display text-[42px] leading-[0.98] text-fg md:text-[68px]">
          {num(impact.identityRecords)} customer records. {num(impact.truePersons)} real people.
        </h1>
        <p className="max-w-[520px] text-[18px] font-medium leading-snug text-fg md:text-[20px]">
          Kestrel Outdoor sells outdoor gear in three countries. This is the app its team uses to know its customers, plan campaigns and ask questions.
        </p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link href="/today" className="inline-flex min-h-[52px] items-center rounded-[10px] bg-fg px-5 text-[17px] font-bold text-paper hover:bg-pink hover:text-fg">
            Open the app
          </Link>
          <Link href="/architecture" className="text-[16px] font-bold text-fg underline decoration-2 underline-offset-4 hover:text-brand">
            How it is built
          </Link>
        </div>
      </div>
      <section id="routes" aria-labelledby="routes-title" className="relative">
        <h2 id="routes-title" className="text-[17px] font-bold text-fg">Or take a short route</h2>
        <ul className="mt-3 grid gap-4 md:grid-cols-3">
          {ROUTES.map((r, i) => (
            <li key={r.id} className="flex">
              <Link href={stepHref(r, 0)} className="riso-card flex w-full flex-col gap-2.5 rounded-2xl p-5 text-fg hover:bg-yellow/40">
                <span aria-hidden className={`h-3.5 w-11 rounded-full ${INKS[i]}`} />
                <span className="font-display text-[20px] leading-[1.12]">{r.title}</span>
                <span className="text-[15px] leading-snug text-muted">{r.blurb}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <p className="relative max-w-[860px] text-[15px] leading-relaxed text-muted">
        The same assistant goes from {pct(first.score, 0)} to {pct(last.score, 0)} right answers on {last.total} test questions once the business agrees what its words mean. Kestrel and its customers are fictional; the app is{" "}
        <a href={REPO_URL} className="font-bold text-fg underline underline-offset-4">open source</a>, built by Marco.
      </p>
    </main>
  );
}
