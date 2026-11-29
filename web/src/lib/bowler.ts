/**
 * The current bowler (spec 5): stored in localStorage `spa.v6.bowler`. Every bowler-scoped page reads it
 * and the switcher changes it. When nothing valid is stored, the first bowler in the list is current.
 */
import { persistedStore } from "./storage";
import { useBowlers } from "./queries/bowlers";
import type { BowlerSummary } from "./types";

export const currentBowlerStore = persistedStore<string | null>(
  "spa.v6.bowler",
  null,
  (raw) => raw || null,
  (value) => value
);

export const setCurrentBowlerId = (id: string | null) => currentBowlerStore.set(id);

export interface CurrentBowler {
  bowler: BowlerSummary | null;
  bowlerId: string | null;
  bowlers: BowlerSummary[];
  isLoading: boolean;
  error: unknown;
  setBowlerId: (id: string | null) => void;
}

export function useCurrentBowler(): CurrentBowler {
  const stored = currentBowlerStore.use();
  const q = useBowlers();
  const bowlers = q.data ?? [];
  const bowler = bowlers.find((b) => b.id === stored) ?? bowlers[0] ?? null;
  return {
    bowler,
    bowlerId: bowler?.id ?? null,
    bowlers,
    isLoading: q.isLoading,
    error: q.error,
    setBowlerId: setCurrentBowlerId,
  };
}
