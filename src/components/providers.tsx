"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Ontology, Role } from "@/lib/ontology/types";
import { DEFAULT_ONTOLOGY, SHIPPED_VERSIONS } from "@/lib/ontology/versions";
import { activeModel, loadStore } from "@/lib/strategy/drafts";
import { DecisionsProvider } from "./decisions";

interface AppState {
  role: Role;
  setRole: (r: Role) => void;
  ontology: Ontology;
  versions: Ontology[];
  customIds: string[];
  setActiveId: (id: string) => void;
  saveCustom: (o: Ontology) => void;
  deleteCustom: (id: string) => void;
  post: <T>(url: string, body?: Record<string, unknown>) => Promise<T>;
}

const Ctx = createContext<AppState | null>(null);
const KEY_CUSTOM = "c360.ontologies";
const KEY_ACTIVE = "c360.activeOntology";
const KEY_ROLE = "c360.role";

export function Providers({ children }: { children: React.ReactNode }) {
  const [role, setRoleState] = useState<Role>("analyst");
  const [custom, setCustom] = useState<Ontology[]>([]);
  const [activeId, setActive] = useState<string>(DEFAULT_ONTOLOGY.id);

  useEffect(() => {
    try {
      const c = JSON.parse(localStorage.getItem(KEY_CUSTOM) ?? "[]") as Ontology[];
      setCustom(Array.isArray(c) ? c : []);
      setActive(localStorage.getItem(KEY_ACTIVE) ?? DEFAULT_ONTOLOGY.id);
      const r = localStorage.getItem(KEY_ROLE) as Role | null;
      if (r) setRoleState(r);
    } catch {
      /* first visit or private mode */
    }
  }, []);

  const versions = useMemo(() => [...SHIPPED_VERSIONS, ...custom], [custom]);
  const ontology = versions.find((v) => v.id === activeId) ?? DEFAULT_ONTOLOGY;

  const setActiveId = useCallback((id: string) => {
    setActive(id);
    localStorage.setItem(KEY_ACTIVE, id);
  }, []);
  const setRole = useCallback((r: Role) => {
    setRoleState(r);
    localStorage.setItem(KEY_ROLE, r);
  }, []);
  const saveCustom = useCallback(
    (o: Ontology) => {
      setCustom((prev) => {
        const next = [...prev.filter((x) => x.id !== o.id), o];
        localStorage.setItem(KEY_CUSTOM, JSON.stringify(next));
        return next;
      });
      setActiveId(o.id);
    },
    [setActiveId],
  );
  const deleteCustom = useCallback(
    (id: string) => {
      setCustom((prev) => {
        const next = prev.filter((x) => x.id !== id);
        localStorage.setItem(KEY_CUSTOM, JSON.stringify(next));
        return next;
      });
      if (activeId === id) setActiveId(DEFAULT_ONTOLOGY.id);
    },
    [activeId, setActiveId],
  );
  const post = useCallback(
    async <T,>(url: string, body: Record<string, unknown> = {}): Promise<T> => {
      // Questions run on this browser's Studio-approved strategy model when one is active (ADR 0029).
      const strategy = url === "/api/ask" && typeof window !== "undefined" ? activeModel(loadStore(window.localStorage)) : null;
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ontology, role, ...(strategy ? { strategy } : {}), ...body }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
      return json as T;
    },
    [ontology, role],
  );

  const value = useMemo(
    () => ({ role, setRole, ontology, versions, customIds: custom.map((c) => c.id), setActiveId, saveCustom, deleteCustom, post }),
    [role, setRole, ontology, versions, custom, setActiveId, saveCustom, deleteCustom, post],
  );
  return (
    <Ctx.Provider value={value}>
      <DecisionsProvider>{children}</DecisionsProvider>
    </Ctx.Provider>
  );
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside <Providers>");
  return v;
}
