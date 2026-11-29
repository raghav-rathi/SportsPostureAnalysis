import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { PlanLogRequest, PlanUpdateRequest, WorkloadLogRequest } from "../types";
import { qk } from "./keys";

export function useWorkload(bowlerId: string | null | undefined) {
  return useQuery({
    queryKey: qk.workload.bowler(bowlerId ?? ""),
    queryFn: () => api.workload.get(bowlerId!),
    enabled: !!bowlerId,
    staleTime: 30_000,
  });
}

export function useLogWorkload(bowlerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: WorkloadLogRequest) => api.workload.log(bowlerId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.workload.bowler(bowlerId) });
      qc.invalidateQueries({ queryKey: qk.overview });
      qc.invalidateQueries({ queryKey: qk.squad });
    },
  });
}

/** Also the Undo for a fresh log. */
export function useDeleteWorkload(bowlerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (logId: string) => api.workload.remove(bowlerId, logId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.workload.bowler(bowlerId) });
      qc.invalidateQueries({ queryKey: qk.overview });
      qc.invalidateQueries({ queryKey: qk.squad });
    },
  });
}

export function usePlan(bowlerId: string | null | undefined) {
  return useQuery({
    queryKey: qk.plan.bowler(bowlerId ?? ""),
    queryFn: () => api.plan.get(bowlerId!),
    enabled: !!bowlerId,
  });
}

export function useUpdatePlan(bowlerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PlanUpdateRequest) => api.plan.update(bowlerId, body),
    onSuccess: (plan) => {
      qc.setQueryData(qk.plan.bowler(bowlerId), plan);
      qc.invalidateQueries({ queryKey: qk.squad });
      qc.invalidateQueries({ queryKey: qk.overview });
    },
  });
}

export function useLogDrill(bowlerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PlanLogRequest) => api.plan.log(bowlerId, body),
    onSuccess: (plan) => qc.setQueryData(qk.plan.bowler(bowlerId), plan),
  });
}

/** The drill library is static content. */
export function useDrills() {
  return useQuery({ queryKey: qk.drills, queryFn: () => api.drills(), staleTime: Infinity });
}

export function useSquad() {
  return useQuery({ queryKey: qk.squad, queryFn: () => api.squad(), staleTime: 60_000 });
}
