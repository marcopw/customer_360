import Link from "next/link";
import { eur, fixed, num } from "@/lib/money";
import type { BriefItem, WeeklyBrief } from "@/lib/strategy/brief";
import type { LearnedItem } from "@/lib/strategy/learned";
import { DATASET, countrySentence } from "@/lib/dataset/config";
import { LINK } from "./strategy-parts";

const fmt = (unit: BriefItem["unit"], v: number) => (unit === "eur" ? (Math.abs(v) >= 10000 ? eur(v) : eur(v, 2)) : unit === "ratio" ? fixed(v, 2) : num(v, 0));
const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const country = (code: string) => {
  const c = DATASET.countries.find((x) => x.code === code);
  return c ? countrySentence(c) : code;
};
const where = (i: BriefItem) => (i.scope === "All" ? "all countries" : country(i.scope));

function sentence(i: BriefItem): string {
  if (i.kind === "data_quality") return `${i.label} delivered no rows on ${i.gapDays!.map(dateLabel).join(", ")}. Numbers for this week are incomplete; read the rest with care.`;
  const range = `${fmt(i.unit, Math.max(0, i.low))} to ${fmt(i.unit, i.high)}`;
  const also = i.alsoIn.length ? ` Also outside its range in ${new Intl.ListFormat("en-GB").format(i.alsoIn.map(country))}.` : "";
  return `${i.label} was ${fmt(i.unit, i.value)} in ${where(i)}, ${i.direction} its normal range of ${range} from the 8 weeks before.${also}`;
}

/** What was unusual in the last complete week (issue #20, slice 6): at most three, each opening the box in the driver tree. */
export function UnusualWeek({ brief }: { brief: WeeklyBrief }) {
  return (
    <section aria-labelledby="week-title">
      <h2 id="week-title" className="text-[19px] font-bold text-fg">Unusual in the week of {dateLabel(brief.week)} to {dateLabel(brief.weekEnd)}</h2>
      <p className="mt-1 text-[14px] text-muted">
        {brief.items.length === 0
          ? `All ${brief.checks} checks are inside their normal range.`
          : `${brief.outside} of ${brief.checks} checks are outside their normal range.${brief.outside > brief.items.length ? ` The ${brief.items.length} largest are shown.` : ""}`}
      </p>
      {brief.items.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y-2 border-fg text-[15px] leading-snug text-fg">
          {brief.items.map((i) => (
            <li key={`${i.kind}-${i.nodeId}-${i.scope}`} className="flex flex-col gap-1 py-3 md:flex-row md:items-baseline md:justify-between md:gap-6">
              <p className="max-w-[760px]">{sentence(i)}</p>
              <Link href={i.nodeId ? `/strategy/tree?node=${i.nodeId}&scope=${i.scope}&weeks=4` : "/quality"} className={`${LINK} shrink-0 text-[14px]`}>
                {i.nodeId ? "Open in the driver tree" : "Open data quality"}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const VERDICT: Record<string, string> = { roll_out: "roll out", test_first: "test first", dont: "don't do it" };
const RESULT: Record<LearnedItem["verdict"], string> = { worked: "It worked", no_effect: "No effect", inconclusive: "Inconclusive", hurt: "It hurt" };
const range = (r: { low: number; point: number; high: number }) => `${eur(r.point)} (${eur(r.low)} to ${eur(r.high)})`;

/** What we learned (issue #56, slice 4.5): campaigns that reached their review date, and what changed in the options. */
export function Learned({ items }: { items: LearnedItem[] }) {
  return (
    <section aria-labelledby="learned-title">
      <h2 id="learned-title" className="text-[19px] font-bold text-fg">What we learned</h2>
      <ul className="mt-3 divide-y divide-line border-y-2 border-fg">
        {items.map((i) => (
          <li key={i.campaignId} className="py-3 text-[15px] leading-snug text-fg">
            <p>
              <b>{RESULT[i.verdict]}:</b> the {i.name}{i.country ? "" : " in every country"} reached its review date on {dateLabel(i.review)}. Against a {i.heldOutPct}% random holdout it moved {i.metric} by {fixed(i.diff, 3)} ({fixed(i.low, 3)} to {fixed(i.high, 3)})
              {i.net ? `, a net margin after cost of ${range(i.net)}` : ""}.
            </p>
            {i.change && i.change.before && i.change.after && (
              <p className="mt-2 text-[14px] text-muted">
                {i.change.before.verdict === i.change.after.verdict
                  ? `The options memo still says ${VERDICT[i.change.after.verdict]} for the ${i.change.label.toLowerCase()}${i.country ? ` in ${i.country}` : ""}.`
                  : `The options memo for ${i.country ?? "every country"} moved the ${i.change.label.toLowerCase()} from ${VERDICT[i.change.before.verdict]}${i.change.before.net ? ` (central ${eur(i.change.before.net.point)}, from past uses elsewhere)` : ""} to ${VERDICT[i.change.after.verdict]}${i.change.after.net ? ` (central ${eur(i.change.after.net.point)}, from this test)` : ""}.`}{" "}
                <Link href={`/strategy/plan?view=options${i.country ? `&country=${encodeURIComponent(i.country)}` : ""}`} className="font-bold text-fg underline decoration-2 underline-offset-4 hover:text-pink">Open the options</Link>
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
