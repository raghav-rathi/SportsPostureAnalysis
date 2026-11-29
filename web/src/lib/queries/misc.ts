import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { BowlingArm, FromScanRequest, FuseDualRequest, Job } from "../types";
import { qk } from "./keys";

/** Engine health, polled every 30 s for the status dot. */
export function useHealth() {
  return useQuery({
    queryKey: qk.health,
    queryFn: () => api.health(),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });
}

export function useOverview() {
  return useQuery({ queryKey: qk.overview, queryFn: () => api.overview(), staleTime: 30_000 });
}

/** Metric dictionary: static per server version. */
export function useDictionary(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: qk.dictionary, queryFn: () => api.dictionary(), staleTime: Infinity, enabled: options.enabled ?? true });
}

export function useArchetypes(arm: BowlingArm = "right") {
  return useQuery({ queryKey: qk.archetypes(arm), queryFn: () => api.archetypes(arm), staleTime: Infinity });
}

export function useCompare(a: string | null | undefined, b: string | null | undefined) {
  return useQuery({
    queryKey: qk.compare(a ?? "", b ?? ""),
    queryFn: () => api.compare(a!, b!),
    enabled: !!a && !!b && a !== b,
    staleTime: 5 * 60_000,
  });
}

const FINISHED: Job["status"][] = ["done", "failed", "cancelled"];

/**
 * Poll a job every second until it finishes. When it reaches "done", lists that include its balls are refreshed.
 */
export function useJob(jobId: string | null | undefined) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: qk.jobs.detail(jobId ?? ""),
    queryFn: async () => {
      const job = await api.jobs.get(jobId!);
      if (job.status === "done") {
        qc.invalidateQueries({ queryKey: qk.library.all });
        qc.invalidateQueries({ queryKey: qk.sessions.all });
        qc.invalidateQueries({ queryKey: qk.overview });
        qc.invalidateQueries({ queryKey: qk.bowlers.all });
      }
      return job;
    },
    enabled: !!jobId,
    staleTime: 0,
    refetchInterval: (query) => (query.state.data && FINISHED.includes(query.state.data.status) ? false : 1000),
  });
}

export function useCancelJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api.jobs.cancel(jobId),
    onSuccess: (job) => qc.setQueryData(qk.jobs.detail(job.id), job),
  });
}

export function useFromScan(bowlerId: string) {
  return useMutation({ mutationFn: (body: FromScanRequest) => api.uploads.fromScan(bowlerId, body) });
}

export function useFuseDual(sessionId: string) {
  return useMutation({ mutationFn: (body: FuseDualRequest) => api.sessions.fuseDual(sessionId, body) });
}
