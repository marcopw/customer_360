"use client";

import clsx from "clsx";
import { BookOpenCheck, Boxes, Database, FlaskConical, GitMerge, Home, Info, LayoutGrid, Layers, Menu, MessageSquareText, Network, Gauge, GitFork, ListChecks, ShieldCheck, SlidersHorizontal, Upload, Sparkles, SquareTerminal, Target, Users, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { GROUPS, SCREENS, questionById, screenFor } from "@/lib/architecture";
import type { Role } from "@/lib/ontology/types";
import { REPO_URL } from "@/lib/site";
import { useApp } from "./providers";
import { RouteBar } from "./route-bar";

const ICONS: Record<string, LucideIcon> = {
  "/today": Home,
  "/about": Info,
  "/architecture": LayoutGrid,
  "/strategy": Gauge,
  "/strategy/tree": GitFork,
  "/strategy/plan": ListChecks,
  "/strategy/setup": SlidersHorizontal,
  "/import": Upload,
  "/sources": Database,
  "/models": Layers,
  "/sql": SquareTerminal,
  "/quality": BookOpenCheck,
  "/resolution": GitMerge,
  "/customers": Users,
  "/audiences": Target,
  "/ontology": Boxes,
  "/graph": Network,
  "/ask": MessageSquareText,
  "/evals": FlaskConical,
  "/governance": ShieldCheck,
};

/** The menu is generated from the application description in src/lib/architecture.ts. */
const NAV = [
  { group: "", items: SCREENS.filter((s) => s.group === "start") },
  ...GROUPS.map((g) => ({ group: g.label, items: SCREENS.filter((s) => s.group === g.id) })),
].map((g) => ({ group: g.group, items: g.items.map((s) => ({ href: s.href, label: s.label, icon: ICONS[s.href] ?? Home })) }));

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const { role, setRole, ontology, versions, setActiveId } = useApp();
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

  const nav = (
    <nav className="flex flex-col gap-6" aria-label="Main">
      {NAV.map((g) => (
        <div key={g.group || "home"}>
          {g.group && <p className="mb-2 px-3 text-[11px] font-bold uppercase tracking-[0.16em] text-muted">{g.group}</p>}
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => {
              const active = it.href === screenFor(path)?.href;
              const Icon = it.icon;
              return (
                <li key={it.href}>
                  <Link
                    href={it.href}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "flex items-center gap-2.5 rounded-full px-3 py-2 max-lg:min-h-11 text-[14px] font-bold transition",
                      active ? "bg-fg text-paper" : "text-fg hover:bg-yellow/60",
                    )}
                  >
                    <Icon size={16} strokeWidth={2.25} className={active ? "text-pink" : ""} aria-hidden />
                    {it.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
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
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 rounded-full border-2 border-fg bg-[#ffb3dc] px-3 py-1.5 text-[12.5px] font-bold text-fg">
              <Sparkles size={14} aria-hidden />
              <span className="hidden sm:inline">Ontology</span>
              <select value={ontology.id} onChange={(e) => setActiveId(e.target.value)} className="bg-transparent font-bold text-fg outline-none" aria-label="Active ontology version">
                {versions.map((v) => (
                  <option key={v.id} value={v.id} className="bg-panel">
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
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
          <AnswersLine path={path} />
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
          <span className="block text-[11.5px] font-medium text-muted">Customer 360 Engine · Kestrel Outdoor B.V.</span>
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

/** Tells a visitor who lands on any page which business question it answers. */
function AnswersLine({ path }: { path: string }) {
  const screen = screenFor(path);
  if (!screen || screen.answers.length === 0) return null;
  return (
    <p className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-muted">
      <span className="font-bold uppercase tracking-[0.12em] text-fg">Answers</span>
      {screen.answers.map((id) => (
        <Link key={id} href={`/about#${id.toLowerCase()}`} className="hover:text-fg hover:underline">
          <span className="mr-1 rounded-full bg-yellow px-1.5 py-0.5 text-[11.5px] font-bold text-fg">{id}</span>
          {questionById(id).question}
        </Link>
      ))}
    </p>
  );
}
