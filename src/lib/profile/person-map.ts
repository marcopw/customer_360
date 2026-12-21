/** Maps a true person to the golden profile that holds their records. Shared by exposures and the causal eval. */
import type { Profile } from "./types";

export function personToProfile(profiles: Profile[], recordToPerson: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of profiles) {
    for (const r of p.records) {
      const person = recordToPerson[r.key];
      if (person && !map.has(person)) map.set(person, p.id);
    }
    for (const person of p.truthPersons) if (!map.has(person)) map.set(person, p.id);
  }
  return map;
}
