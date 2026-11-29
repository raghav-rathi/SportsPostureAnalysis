import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { BowlerCreateRequest, BowlerPatchRequest } from "../types";
import { qk } from "./keys";

export function useBowlers() {
  return useQuery({
    queryKey: qk.bowlers.list(),
    queryFn: () => api.bowlers.list(),
    select: (d) => d.bowlers,
    staleTime: 60_000,
  });
}

export function useBowler(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.bowlers.detail(id ?? ""),
    queryFn: () => api.bowlers.get(id!),
    select: (d) => d.bowler,
    enabled: !!id,
    staleTime: 60_000,
  });
}

/** Progress for every metric, newest first (cursor paging). */
export function useProgress(bowlerId: string | null | undefined, q: { cursor?: string; limit?: number } = {}) {
  return useQuery({
    queryKey: qk.bowlers.progress(bowlerId ?? "", q),
    queryFn: () => api.bowlers.progress(bowlerId!, q),
    enabled: !!bowlerId,
    staleTime: 60_000,
  });
}

export function useSpellAnalytics(bowlerId: string | null | undefined, sessionId: string | null | undefined) {
  return useQuery({
    queryKey: qk.bowlers.spell(bowlerId ?? "", sessionId ?? ""),
    queryFn: () => api.bowlers.spellAnalytics(bowlerId!, sessionId!),
    enabled: !!bowlerId && !!sessionId,
    staleTime: 60_000,
  });
}

export function useCreateBowler() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BowlerCreateRequest) => api.bowlers.create(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.bowlers.all });
      qc.invalidateQueries({ queryKey: qk.overview });
      qc.invalidateQueries({ queryKey: qk.squad });
    },
  });
}

export function useUpdateBowler(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BowlerPatchRequest) => api.bowlers.update(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.bowlers.all });
      qc.invalidateQueries({ queryKey: qk.overview });
      qc.invalidateQueries({ queryKey: qk.squad });
      qc.invalidateQueries({ queryKey: qk.workload.bowler(id) });
    },
  });
}

export function useDeleteBowler() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, confirmName }: { id: string; confirmName: string }) => api.bowlers.remove(id, confirmName),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.bowlers.all });
      qc.invalidateQueries({ queryKey: qk.overview });
      qc.invalidateQueries({ queryKey: qk.squad });
      qc.invalidateQueries({ queryKey: qk.library.all });
    },
  });
}
