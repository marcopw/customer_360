"use client";

import { useEffect, useMemo, useState } from "react";
import { type DecisionLog, loadLog } from "@/lib/strategy/decisions";
import { activeModel, type DraftStore, loadStore } from "@/lib/strategy/drafts";
import type { TreeArtifact } from "@/lib/strategy/tree";
import type { StrategyModel } from "@/lib/strategy/types";

export async function fetchPreview(model: StrategyModel): Promise<{ tree?: TreeArtifact; issues?: string[]; error?: string }> {
  const res = await fetch("/api/strategy/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model }) });
  return res.json().catch(() => ({ error: "Preview failed" }));
}

/** What every strategy screen reads: this browser's approved model when there is one, else the shipped one, and the decision log. */
export function useStrategy<T extends Pick<TreeArtifact, "goal">>(shipped: T, shippedModel: StrategyModel) {
  const [drafts, setDrafts] = useState<DraftStore>({ drafts: [], activeId: null });
  const [log, setLog] = useState<DecisionLog>({ decisions: [] });
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState<{ id: string; tree: TreeArtifact | null } | null>(null);
  useEffect(() => {
    try {
      setDrafts(loadStore(window.localStorage));
      setLog(loadLog(window.localStorage));
    } catch {
      // private mode: the shipped model is shown
    }
    setLoaded(true);
  }, []);
  const active = useMemo(() => activeModel(drafts), [drafts]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    fetchPreview(active)
      .catch(() => ({ tree: undefined }))
      .then((r) => live && setPreview({ id: active.id, tree: r.tree ?? null }));
    return () => {
      live = false;
    };
  }, [active]);
  const current = active && preview?.id === active.id ? preview : null;
  return {
    drafts,
    setDrafts,
    log,
    setLog,
    active,
    model: active ?? shippedModel,
    tree: ((current?.tree as unknown as T | null | undefined) ?? shipped) as T,
    /** False while this browser's own model is read and computed, so no screen shows the shipped goal as if it were yours. */
    ready: loaded && (!active || current !== null),
    /** The approved model could not be computed: the figures shown are the shipped model's. */
    failed: !!active && current !== null && current.tree === null,
  };
}

/** The strategy of a screen that has the whole tree. */
export type StrategyState = ReturnType<typeof useStrategy<TreeArtifact>>;
