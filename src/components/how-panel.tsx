"use client";

/** "How this works": the same quiet button on every screen, with the explanation behind it (ADR 0061). */
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { How } from "@/lib/how";
import { REPO_URL } from "@/lib/site";
import { LevelPicker } from "./level-picker";

const LINK = "flex min-h-11 items-center font-bold text-fg underline decoration-2 underline-offset-4 hover:text-brand";

export function HowPanel({ how }: { how: How }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const back = opener.current;
    closer.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      back?.focus({ preventScroll: true });
    };
  }, [open]);
  const parts = [["What is hard", how.hard], ["How it is solved", how.solved], ["Proof", how.proof], ["In a larger company", how.larger]];
  return (
    <>
      <button ref={opener} type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="min-h-11 shrink-0 rounded-xl border-2 border-fg px-4 text-[14px] font-bold text-fg hover:bg-yellow/60">
        How this works
      </button>
      {open && (
        <aside aria-label="How this works" className="fixed inset-y-0 right-0 z-40 w-full overflow-y-auto border-l-[3px] border-fg bg-panel p-6 pb-44 sm:w-[420px]">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[20px] font-bold text-fg">How this works</h2>
            <button ref={closer} type="button" onClick={() => setOpen(false)} aria-label="Close" className="flex size-11 items-center justify-center rounded-xl text-fg hover:bg-yellow/60">
              <X size={20} aria-hidden />
            </button>
          </div>
          <dl className="mt-4 flex flex-col gap-5">
            {parts.map(([k, v]) => v && (
              <div key={k}>
                <dt className="text-[15px] font-bold text-fg">{k}</dt>
                <dd className="mt-1 text-[15px] leading-relaxed text-muted">{v}</dd>
              </div>
            ))}
          </dl>
          {how.levels && <div className="mt-5"><LevelPicker /></div>}
          <div className="mt-5 border-t-2 border-line pt-3 text-[15px]">
            <a href={`${REPO_URL}/blob/main/${how.code}`} target="_blank" rel="noreferrer" className={LINK}>Read the code</a>
            <a href={`${REPO_URL}/blob/main/docs/adr/${how.adr}.md`} target="_blank" rel="noreferrer" className={LINK}>Why it was built this way</a>
          </div>
        </aside>
      )}
    </>
  );
}
