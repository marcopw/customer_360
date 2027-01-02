"use client";

import { DEFAULT_ONTOLOGY } from "@/lib/ontology/versions";
import { useApp } from "./providers";

/** Which definitions the app works with. Only on the screens where comparing them means something (ADR 0060). */
export function LevelPicker() {
  const { ontology, versions, setActiveId } = useApp();
  return (
    <label className="mb-5 flex w-fit max-w-full flex-wrap items-center gap-2 text-[14px] text-muted">
      Definitions in use
      <select value={ontology.id} onChange={(e) => setActiveId(e.target.value)} className="h-11 max-w-full rounded-xl border-2 border-fg bg-panel px-3 font-bold text-fg">
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Anywhere else, other definitions than the standard ones change the answers, so the app says so and offers the way back. */
export function LevelNotice() {
  const { ontology, setActiveId } = useApp();
  if (ontology.id === DEFAULT_ONTOLOGY.id) return null;
  return (
    <button type="button" onClick={() => setActiveId(DEFAULT_ONTOLOGY.id)} className="min-h-11 rounded-xl border-2 border-fg bg-yellow px-3 text-left text-[13px] font-bold leading-tight text-fg">
      {ontology.label.split(" · ")[0]} definitions. Back to standard
    </button>
  );
}
