"use client";

import clsx from "clsx";
import { ChevronDown, Database, Gauge, Home, Info, Menu, MessageSquareText, ShieldCheck, Target, Users, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { MENU, menuAt, SCREENS, screenFor } from "@/lib/architecture";
import type { Role } from "@/lib/ontology/types";
import { REPO_URL } from "@/lib/site";
import { LevelNotice, LevelPicker } from "./level-picker";
import { useApp } from "./providers";
import { RouteBar } from "./route-bar";

const ICONS: Record<string, LucideIcon> = {
  "/today": Home,
  "/customers": Users,
  "/audiences": Target,
  "/strategy": Gauge,
  "/ask": MessageSquareText,
  "/quality": Database,
  "/about": Info,
};

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const { role, setRole } = useApp();
  const menuScroll = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);

  // While the phone menu is open only the menu scrolls, not the page behind it.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const opener = openButton.current;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    closeButton.current?.focus({ preventScroll: true });
    menuScroll.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });

    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const desktop = window.matchMedia("(min-width: 64rem)"); // Tailwind lg: the sidebar takes over
    document.addEventListener("keydown", onKey);
    desktop.addEventListener("change", close);
    return () => {
      root.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", close);
      opener?.focus({ preventScroll: true });
    };
  }, [open]);

  const at = menuAt(path);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const nav = (
    <nav aria-label="Main">
      <ul className="flex flex-col gap-1">
        {MENU.map((e) => {
          const here = at?.entry === e;
          const Icon = ICONS[e.href] ?? Home;
          const expanded = toggled[e.href] ?? here;
          const current = here && !e.children;
          return (
            <li key={e.href}>
              <div className={clsx("flex items-center rounded-xl transition", current ? "bg-fg text-paper" : here && !at.child ? "bg-yellow text-fg" : "text-fg hover:bg-yellow/60")}>
                <Link href={e.href} onClick={() => setOpen(false)} aria-current={current ? "page" : undefined} className="flex min-h-11 flex-1 items-center gap-2.5 whitespace-nowrap pl-3 text-[15px] font-bold">
                  <Icon size={17} strokeWidth={2.25} className={current ? "text-pink" : ""} aria-hidden />
                  {e.label}
                </Link>
                {e.children && (
                  <button type="button" onClick={() => setToggled((t) => ({ ...t, [e.href]: !expanded }))} aria-expanded={expanded} aria-label={`${expanded ? "Close" : "Open"} ${e.label}`} className="flex size-11 items-center justify-center rounded-xl">
                    <ChevronDown size={17} className={clsx("transition", expanded && "rotate-180")} aria-hidden />
                  </button>
                )}
              </div>
              {e.children && expanded && (
                <ul className="mb-2 ml-[22px] mt-0.5 flex flex-col gap-0.5 border-l-2 border-line pl-2.5">
                  {e.children.map((c) => {
                    const on = here && at?.child?.href === c.href;
                    return (
                      <li key={c.href}>
                        <Link href={c.href} onClick={() => setOpen(false)} aria-current={on ? "page" : undefined} className={clsx("flex min-h-9 items-center rounded-lg px-3 text-[14px] max-lg:min-h-11", on ? "bg-fg font-bold text-paper" : "font-medium text-fg hover:bg-yellow/60")}>
                          {c.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );

  // The cover is a page for visitors, outside the app.
  if (path === "/") return <>{children}</>;

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r-[3px] border-fg bg-ink px-4 py-6 lg:flex">
        <Brand />
        <div className="mt-8 flex-1 overflow-y-auto scrollbar-thin">{nav}</div>
        <a href={REPO_URL} className="mt-4 flex items-center gap-2 rounded-full border-2 border-fg px-3 py-2 text-[13px] font-bold text-fg hover:bg-yellow" target="_blank" rel="noreferrer">
          <GithubMark /> Source on GitHub
        </a>
      </aside>

      {open && (
        <div role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-40 flex flex-col bg-ink lg:hidden">
          <div className="flex shrink-0 items-center justify-between border-b-[3px] border-fg px-4 py-3">
            <Brand onClick={() => setOpen(false)} />
            <button ref={closeButton} onClick={() => setOpen(false)} aria-label="Close menu" className="flex size-11 items-center justify-center rounded-lg text-muted hover:text-fg">
              <X size={20} />
            </button>
          </div>
          <div ref={menuScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-5 pb-10">
            {nav}
            <a href={REPO_URL} className="mt-6 flex min-h-11 items-center gap-2 rounded-full border-2 border-fg px-3 py-2 text-[13px] font-bold text-fg hover:bg-yellow" target="_blank" rel="noreferrer">
              <GithubMark /> Source on GitHub
            </a>
          </div>
        </div>
      )}

      <div className="lg:pl-64" inert={open}>
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b-[3px] border-fg bg-ink/95 px-4 py-3 backdrop-blur md:px-8">
          <button ref={openButton} className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:text-fg lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <div className="lg:hidden">
            <Brand compact />
          </div>
          <p className="hidden text-[14px] text-muted sm:block">Sample company: Kestrel Outdoor</p>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <LevelNotice />
            <label className="flex items-center gap-2 rounded-full border-2 border-fg bg-[#9fe6ec] px-3 py-1.5 text-[12.5px] font-bold text-fg">
              <ShieldCheck size={14} aria-hidden />
              <span className="hidden sm:inline">Viewing as</span>
              <select value={role} onChange={(e) => setRole(e.target.value as Role)} className="bg-transparent font-bold text-fg outline-none" aria-label="Role">
                <option value="analyst" className="bg-panel">Analyst</option>
                <option value="marketer" className="bg-panel">Marketer</option>
                <option value="steward" className="bg-panel">Data steward</option>
              </select>
            </label>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-8 md:px-8 md:py-10">
          {at?.child?.tabs && <Tabs tabs={at.child.tabs} path={path} />}
          {children}
        </main>
        <footer className="mx-auto max-w-[1400px] px-4 pb-10 text-[12px] font-medium text-muted md:px-8">
          All data is synthetic and generated from a fixed seed. Kestrel Outdoor B.V. is a fictional company. MIT licensed.
        </footer>
        <Suspense>
          <RouteBar />
        </Suspense>
      </div>
    </div>
  );
}

function Brand({ compact, onClick }: { compact?: boolean; onClick?: () => void }) {
  return (
    <Link href="/today" onClick={onClick} className="flex items-center gap-2.5 px-2">
      <svg width="34" height="30" viewBox="0 0 34 30" aria-hidden>
        <circle cx="12" cy="13" r="10" fill="#ff48b0" style={{ mixBlendMode: "multiply" }} />
        <circle cx="21" cy="11" r="9" fill="#00a7b5" style={{ mixBlendMode: "multiply" }} />
        <circle cx="18" cy="21" r="7" fill="#ffd23f" style={{ mixBlendMode: "multiply" }} />
      </svg>
      {!compact && (
        <span className="leading-tight">
          <span className="block font-display text-[17px] text-fg">
            one customer<span className="text-pink">.</span>
          </span>
          <span className="block text-[11.5px] font-medium text-muted">Customer 360 Engine</span>
        </span>
      )}
    </Link>
  );
}

function GithubMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/** The screens that share one menu entry. */
function Tabs({ tabs, path }: { tabs: string[]; path: string }) {
  const here = screenFor(path)?.href;
  return (
    <>
      <nav aria-label="Definitions" className="mb-5 flex flex-wrap gap-1 border-b-2 border-fg">
        {tabs.map((href) => (
          <Link key={href} href={href} aria-current={href === here ? "page" : undefined} className={clsx("flex min-h-11 items-center rounded-t-xl px-3 sm:px-4 text-[14.5px] font-bold", href === here ? "bg-fg text-paper" : "text-fg hover:bg-yellow/60")}>
            {SCREENS.find((x) => x.href === href)!.label}
          </Link>
        ))}
      </nav>
      <LevelPicker />
    </>
  );
}
