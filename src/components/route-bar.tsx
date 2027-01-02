"use client";

/** What to do on this step of a short route. Shown only to a visitor who started one on the cover (ADR 0059). */
import { X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ROUTES, stepAt, stepHref } from "@/lib/routes";
import { useApp } from "./providers";

const BTN = "inline-flex min-h-11 items-center rounded-xl border-2 border-fg px-4 text-[14px] font-bold text-fg";

export function RouteBar() {
  const path = usePathname();
  const query = useSearchParams();
  const { setRole } = useApp();
  const [id, setId] = useState<string | null>(null);
  const asked = query.get("route");
  // The route stays while the visitor clicks around, also on links that don't carry it.
  useEffect(() => {
    const r = ROUTES.find((x) => x.id === asked);
    if (!r) return;
    setId(r.id);
    setRole(r.role);
  }, [asked, setRole]);
  const route = ROUTES.find((r) => r.id === id);
  if (!route) return null;
  const at = stepAt(route, path, query);
  const last = at === route.steps.length - 1;
  return (
    <>
      <div className="h-36 sm:h-24" aria-hidden />
      <aside aria-label="Short route" className="fixed inset-x-0 bottom-0 z-50 border-t-[3px] border-fg bg-yellow px-4 py-3 md:px-8 lg:left-64">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <p className="min-w-0 flex-1 basis-72 text-[14.5px] leading-snug text-fg" aria-live="polite">
            <b>{at === null ? route.title : `${at + 1} of ${route.steps.length}`}.</b> {at === null ? "You left the route. Look around, or pick it up again." : route.steps[at].text}
          </p>
          {at === null ? (
            <Link href={stepHref(route, 0)} className={`${BTN} bg-panel`}>Back to the route</Link>
          ) : last ? (
            <Link href="/#routes" className={`${BTN} bg-panel`}>Choose another route</Link>
          ) : (
            !route.steps[at].byHand && <Link href={stepHref(route, at + 1)} className={`${BTN} bg-fg text-paper`}>Next</Link>
          )}
          <button type="button" onClick={() => setId(null)} aria-label="Stop this route" className="flex size-11 items-center max-sm:ml-auto justify-center rounded-xl text-fg">
            <X size={20} aria-hidden />
          </button>
        </div>
      </aside>
    </>
  );
}
