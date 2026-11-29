/**
 * Studio v7 learn hooks: the action guide, the guided ball review, Your eye (self-checks) and the next step.
 *
 * The keys live under the overview prefix (see `qk.learn`), so a new ball, a recompute or a plan change refreshes
 * them with the overview. A self-check or a finished review refreshes the review, the guide and the next step.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { BallReview, BowlingArm, SelfCheckAnswer } from "../types";
import { qk } from "./keys";

/** The guide's teaching content never changes at runtime; with a bowler, `latest` follows their balls. */
export function useGuide(bowlerId?: string | null, arm?: BowlingArm | null) {
  return useQuery({
    queryKey: qk.learn.guide(bowlerId ?? null, arm ?? null),
    queryFn: () => api.learn.guide({ bowler_id: bowlerId, arm }),
    staleTime: bowlerId ? 30_000 : Infinity,
  });
}

export function useReview(deliveryId: string | null | undefined) {
  return useQuery({
    queryKey: qk.learn.review(deliveryId ?? ""),
    queryFn: () => api.deliveries.review(deliveryId!),
    enabled: !!deliveryId,
  });
}

export function useNextStep(bowlerId: string | null | undefined) {
  return useQuery({
    queryKey: qk.learn.nextStep(bowlerId ?? ""),
    queryFn: () => api.bowlers.nextStep(bowlerId!),
    enabled: !!bowlerId,
  });
}

export function useReviewDone(deliveryId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.deliveries.reviewDone(deliveryId),
    onSuccess: (res) => {
      qc.setQueryData<BallReview>(qk.learn.review(deliveryId), (prev) => (prev ? { ...prev, reviewed_at: res.reviewed_at } : prev));
      qc.invalidateQueries({ queryKey: qk.learn.all });
    },
  });
}

/** Your eye: record the user's own observation. It never changes a measurement or a verdict. */
export function useSetCheck(deliveryId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ checkpointId, answer }: { checkpointId: string; answer: SelfCheckAnswer }) =>
      api.deliveries.setCheck(deliveryId, checkpointId, answer),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.learn.all }),
  });
}

export function useClearCheck(deliveryId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (checkpointId: string) => api.deliveries.clearCheck(deliveryId, checkpointId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.learn.all }),
  });
}
