/**
 * Planned bowling days per bowler. The plan endpoint stores focus, drills and rep logs; planned days are a
 * local-first schedule kept on this device (`spa.v6.plannedDays`), checked against the workload guideline.
 */
import { isoLocalDate } from "../../lib/format";
import { persistedStore } from "../../lib/storage";

type PlannedMap = Record<string, string[]>;

const store = persistedStore<PlannedMap>(
  "spa.v6.plannedDays",
  {},
  (raw) => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object") return {};
      const out: PlannedMap = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (Array.isArray(v)) out[k] = v.filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d));
      }
      return out;
    } catch {
      return {};
    }
  },
  (value) => JSON.stringify(value)
);

export function usePlannedDays(bowlerId: string): [Set<string>, (date: string) => void] {
  const map = store.use();
  const days = new Set(map[bowlerId] ?? []);
  const toggle = (date: string) =>
    store.set((prev) => {
      const cur = new Set(prev[bowlerId] ?? []);
      if (cur.has(date)) cur.delete(date);
      else cur.add(date);
      // Keep the last 8 weeks only.
      const cutoff = isoLocalDate(Date.now() - 56 * 86_400_000);
      return { ...prev, [bowlerId]: [...cur].filter((d) => d >= cutoff).sort() };
    });
  return [days, toggle];
}

/** Monday-first week containing `date`, as seven local ISO dates. */
export function weekOf(date: Date = new Date()): string[] {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return Array.from({ length: 7 }, (_, i) => isoLocalDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i)));
}

/** The seven local days ending today (oldest first). */
export function last7Days(today: Date = new Date()): string[] {
  return Array.from({ length: 7 }, (_, i) => isoLocalDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i)));
}
