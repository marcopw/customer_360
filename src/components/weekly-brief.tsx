import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { eur, fixed, num } from "@/lib/money";
import type { BriefItem, WeeklyBrief } from "@/lib/strategy/brief";
import { DATASET, countrySentence } from "@/lib/dataset/config";

const fmt = (unit: BriefItem["unit"], v: number) => (unit === "eur" ? (Math.abs(v) >= 10000 ? eur(v) : eur(v, 2)) : unit === "ratio" ? fixed(v, 2) : num(v, 0));
const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const country = (code: string) => {
  const c = DATASET.countries.find((x) => x.code === code);
  return c ? countrySentence(c) : code;
};
const where = (i: BriefItem) => (i.scope === "All" ? "all countries" : country(i.scope));
const INK = ["bg-pink", "bg-teal", "bg-yellow"];

function sentence(i: BriefItem): string {
  if (i.kind === "data_quality") return `${i.label} delivered no rows on ${i.gapDays!.map(dateLabel).join(", ")}. Numbers for this week are incomplete; read the rest with care.`;
  const range = `${fmt(i.unit, Math.max(0, i.low))} to ${fmt(i.unit, i.high)}`;
  const also = i.alsoIn.length ? ` Also outside its range in ${i.alsoIn.map(country).join(" and ")}.` : "";
  return `${i.label} was ${fmt(i.unit, i.value)} in ${where(i)}, ${i.direction} its normal range of ${range} from the 8 weeks before.${also}`;
}

/** Home page weekly brief (issue #20, slice 6): exceptions only, at most three, each opening the box in the driver tree. */
export function WeeklyBriefCard({ brief }: { brief: WeeklyBrief }) {
  return (
    <section aria-labelledby="brief-title" className="rounded-[22px] border-2 border-fg bg-panel p-6 md:p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="inline-block -rotate-2 rounded-full bg-fg px-3 py-1 text-[11.5px] font-bold uppercase tracking-[0.16em] text-paper">Weekly brief</p>
          <h2 id="brief-title" className="mt-3 font-display text-[30px] leading-[0.95] text-fg md:text-[38px]">
            Week of {dateLabel(brief.week)} to {dateLabel(brief.weekEnd)}
            <span className="text-pink">.</span>
          </h2>
        </div>
        <p className="max-w-[420px] text-[14px] font-medium leading-snug text-muted">
          {brief.items.length === 0
            ? `All ${brief.checks} checks are inside their normal range. Nothing needs a look this week.`
            : `${brief.outside} of ${brief.checks} checks are outside their normal range. ${brief.outside > brief.items.length ? `The ${brief.items.length} largest are shown.` : ""}`}
        </p>
      </div>
      {brief.items.length > 0 && (
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {brief.items.map((i, k) => {
            const href = i.nodeId ? `/strategy?node=${i.nodeId}&scope=${i.scope}&weeks=4` : "/quality";
            return (
              <li key={`${i.kind}-${i.nodeId}-${i.scope}`} className="flex flex-col rounded-[16px] border-2 border-fg bg-paper p-5">
                <div className="flex items-center gap-2">
                  <span className={`inline-block h-3 w-3 rounded-full border-2 border-fg ${INK[k % 3]}`} aria-hidden />
                  <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">
                    {i.kind === "data_quality" ? "Data quality" : i.direction === "above" ? "Unusually high" : "Unusually low"}
                  </span>
                </div>
                <p className="mt-3 text-[16px] font-medium leading-snug text-fg">{sentence(i)}</p>
                <Link href={href} className="mt-auto inline-flex items-center gap-1.5 pt-4 text-[14px] font-bold text-fg underline decoration-2 underline-offset-4 hover:text-pink">
                  {i.nodeId ? "Open in the driver tree" : "Open data quality"} <ArrowRight size={14} aria-hidden />
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
