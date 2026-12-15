import clsx from "clsx";
import type { ReactNode } from "react";

export function PageHeader({ eyebrow, title, lead, children }: { eyebrow: string; title: ReactNode; lead: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div className="max-w-3xl">
        <p className="mb-4 inline-block -rotate-2 rounded-full bg-fg px-3 py-1 text-[12px] font-bold uppercase tracking-[0.16em] text-paper">{eyebrow}</p>
        <h1 className="font-display text-4xl leading-[0.95] text-fg md:text-[56px]">
          {title}
          <span className="text-pink">.</span>
        </h1>
        <p className="mt-4 text-[17px] font-medium leading-snug text-muted">{lead}</p>
      </div>
      {children && <div className="flex shrink-0 flex-wrap gap-2">{children}</div>}
    </header>
  );
}

export function Card({ className, children, title, subtitle, action }: { className?: string; children: ReactNode; title?: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <section className={clsx("riso-card rounded-[24px] p-5", className)}>
      {(title || action) && (
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            {title && <h2 className="text-[16px] font-bold text-fg">{title}</h2>}
            {subtitle && <p className="mt-1 text-[13px] leading-relaxed text-muted">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const STAT_CHIP = { good: "bg-s6", bad: "bg-s8", warn: "bg-yellow", brand: "bg-pink", none: "bg-teal" } as const;

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "good" | "bad" | "warn" | "brand" }) {
  return (
    <div className="riso-card relative overflow-hidden rounded-[24px] p-5">
      <span aria-hidden className={clsx("absolute -right-6 -top-6 h-20 w-20 rounded-full opacity-90 mix-blend-multiply", STAT_CHIP[tone ?? "none"])} />
      <p className="relative text-[12px] font-bold uppercase tracking-wider text-muted">{label}</p>
      <p className={clsx("relative mt-2 font-display text-[34px] leading-none tabular-nums", tone === "bad" ? "text-s8" : "text-fg")}>
        {value}
      </p>
      {sub && <p className="relative mt-2 text-[13px] font-medium leading-snug text-muted">{sub}</p>}
    </div>
  );
}

const BADGE = {
  neutral: "border-fg/25 bg-panel-2 text-fg",
  good: "border-fg bg-[#9fe3c0] text-fg",
  warn: "border-fg bg-yellow text-fg",
  bad: "border-fg bg-[#ff9aa6] text-fg",
  brand: "border-fg bg-[#ffb3dc] text-fg",
  violet: "border-fg bg-[#cdb8ef] text-fg",
} as const;

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: keyof typeof BADGE; className?: string }) {
  return <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border-[1.5px] px-2 py-0.5 text-[11.5px] font-bold", BADGE[tone], className)}>{children}</span>;
}

export function StatusDot({ status }: { status: "pass" | "warn" | "fail" }) {
  const label = status === "pass" ? "Pass" : status === "warn" ? "Warning" : "Fail";
  const icon = status === "pass" ? "✓" : status === "warn" ? "!" : "✕";
  return <Badge tone={status === "pass" ? "good" : status === "warn" ? "warn" : "bad"}>{`${icon} ${label}`}</Badge>;
}

export function Table({ columns, rows, className, dense }: { columns: ReactNode[]; rows: ReactNode[][]; className?: string; dense?: boolean }) {
  return (
    <div className={clsx("scrollbar-thin overflow-x-auto rounded-2xl border-2 border-fg bg-panel", className)}>
      <table className="w-full text-left text-[13px]">
        <thead className="bg-fg text-[11.5px] uppercase tracking-wider text-paper">
          <tr>
            {columns.map((c, i) => (
              <th key={i} className={clsx("whitespace-nowrap px-3 font-bold", dense ? "py-2" : "py-2.5")}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-yellow/25">
              {r.map((c, j) => (
                <td key={j} className={clsx("px-3 align-top text-fg", dense ? "py-1.5" : "py-2.5")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pill({ active, onClick, children }: { active?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "rounded-full border-2 px-3 py-1 text-[13px] font-bold transition",
        active ? "border-fg bg-fg text-paper" : "border-fg/30 bg-panel text-fg hover:border-fg",
      )}
    >
      {children}
    </button>
  );
}

export function Meter({ value, tone = "brand" }: { value: number; tone?: "brand" | "good" | "warn" | "bad" }) {
  const color = { brand: "bg-pink", good: "bg-s6", warn: "bg-yellow", bad: "bg-s8" }[tone];
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full border-[1.5px] border-fg bg-panel" role="meter" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className={clsx("h-full rounded-full", color)} style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </div>
  );
}

export const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
export const gbp = (x: number) => `£${Math.round(x).toLocaleString("en-GB")}`;
export const num = (x: number) => x.toLocaleString("en-GB");
