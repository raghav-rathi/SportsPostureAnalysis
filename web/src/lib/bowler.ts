/**
 * The current bowler (spec 5): stored in localStorage `spa.v6.bowler`. Every bowler-scoped page reads it
 * and the switcher changes it. When nothing valid is stored, the first bowler in the list is current.
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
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

/**
 * Bowlers that hold only sample balls (the seeded "Sample bowler"). The bowler list does not flag them all,
 * so they are found from the library: samples are seeded first, so the oldest page holds them, and a
 * bowler counts as a sample bowler only when they have no real balls at all.
 */
export function useSampleBowlerIds() {
  const bowlers = useBowlers();
  const ids = (bowlers.data ?? []).map((b) => b.id).join(",");
  const q = useQuery({
    queryKey: ["library", "sample-bowlers", ids],
    enabled: bowlers.isSuccess,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const flagged = new Set((bowlers.data ?? []).filter((b) => b.is_sample).map((b) => b.id));
      const oldest = await api.library({ include_samples: true, sort: "oldest", limit: 50 });
      const candidates = [...new Set(oldest.items.filter((c) => c.is_sample).map((c) => c.bowler_id))].filter((id) => !flagged.has(id));
      const real = await Promise.all(candidates.map((id) => api.library({ bowler_id: id, include_samples: false, limit: 1 })));
      candidates.forEach((id, i) => real[i].total === 0 && flagged.add(id));
      return [...flagged];
    },
  });
  const set = new Set(q.data ?? []);
  return {
    isSample: (b: Pick<BowlerSummary, "id" | "is_sample">) => b.is_sample === true || set.has(b.id),
    isLoading: bowlers.isLoading || q.isLoading,
    bowlers: bowlers.data ?? [],
    error: bowlers.error ?? q.error,
  };
}
