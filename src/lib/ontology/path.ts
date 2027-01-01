import type { Ontology } from "./types";

/** Shortest relation path from one class to another (relations are traversable both ways). */
export function relationPath(o: Ontology, from: string, to: string): string[] | null {
  if (from === to) return [];
  const queue: { cls: string; path: string[] }[] = [{ cls: from, path: [] }];
  const seen = new Set([from]);
  while (queue.length) {
    const { cls, path } = queue.shift()!;
    for (const r of o.relations) {
      const next = r.from === cls ? r.to : r.to === cls ? r.from : null;
      if (!next || seen.has(next)) continue;
      if (!o.classes.some((c) => c.id === next)) continue;
      const np = [...path, r.id];
      if (next === to) return np;
      seen.add(next);
      queue.push({ cls: next, path: np });
    }
  }
  return null;
}
