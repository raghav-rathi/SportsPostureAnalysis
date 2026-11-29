import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useBowlers } from "../../lib/queries";
import type { BowlerSummary } from "../../lib/types";

/**
 * Bowlers that hold only sample balls (the seeded "Sample bowler"). The bowler list does not flag them,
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
