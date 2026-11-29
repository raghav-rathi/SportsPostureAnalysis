import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type {
  BallMarkRequest,
  DeliveryDetail,
  DeliveryPatchRequest,
  EventEditRequest,
  NoteCreateRequest,
  RadarReading,
  RecomputeRequest,
  ShareCreateRequest,
  TelestratorShape,
} from "../types";
import { qk } from "./keys";

/** Everything that lists or summarises balls. */
function invalidateBallLists(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: qk.library.all });
  qc.invalidateQueries({ queryKey: qk.sessions.all });
  qc.invalidateQueries({ queryKey: qk.overview });
  qc.invalidateQueries({ queryKey: qk.bowlers.all });
  qc.invalidateQueries({ queryKey: qk.squad });
}

/** Ball detail is large and changes only through mutations, so it stays fresh for 5 minutes. */
export function useDelivery(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.deliveries.detail(id ?? ""),
    queryFn: ({ signal }) => api.deliveries.get(id!, signal),
    enabled: !!id,
    staleTime: 5 * 60_000,
  });
}

export function useBaseline(id: string | null | undefined, n = 10) {
  return useQuery({
    queryKey: qk.deliveries.baseline(id ?? "", n),
    queryFn: () => api.deliveries.baseline(id!, n),
    enabled: !!id,
    staleTime: 5 * 60_000,
  });
}

export function useBallSuggest(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.deliveries.ballSuggest(id ?? ""),
    queryFn: () => api.deliveries.ballSuggest(id!),
    enabled: !!id && enabled,
    staleTime: Infinity,
  });
}

export function useNotes(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.deliveries.notes(id ?? ""),
    queryFn: () => api.deliveries.notes(id!),
    select: (d) => d.notes,
    enabled: !!id,
  });
}

export function usePatchDelivery(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DeliveryPatchRequest) => api.deliveries.update(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
      invalidateBallLists(qc);
    },
  });
}

/** Soft delete (restorable). Pair with `useRestoreDelivery` for the Undo toast. */
export function useDeleteDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hard = false }: { id: string; hard?: boolean }) => api.deliveries.remove(id, hard),
    onSuccess: (_d, { id }) => {
      qc.removeQueries({ queryKey: qk.deliveries.detail(id) });
      qc.invalidateQueries({ queryKey: qk.deleted });
      invalidateBallLists(qc);
    },
  });
}

export function useRestoreDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deliveries.restore(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deleted });
      invalidateBallLists(qc);
    },
  });
}

function storeDetail(qc: QueryClient, id: string, detail: DeliveryDetail) {
  qc.setQueryData(qk.deliveries.detail(id), detail);
  qc.invalidateQueries({ queryKey: ["deliveries", "baseline", id] });
  invalidateBallLists(qc);
}

export function useRecompute(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RecomputeRequest) => api.deliveries.recompute(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
      qc.invalidateQueries({ queryKey: ["deliveries", "baseline", id] });
      invalidateBallLists(qc);
    },
  });
}

/** Answer the slow-motion prompt: the server recomputes at the confirmed capture rate. */
export function useConfirmFps(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (captureFps: number) => api.deliveries.confirmFps(id, captureFps),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
      qc.invalidateQueries({ queryKey: ["deliveries", "baseline", id] });
      invalidateBallLists(qc);
    },
  });
}

/** Event review save: the server recomputes and returns the new detail. */
export function useEditEvents(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: EventEditRequest) => api.deliveries.editEvents(id, body),
    onSuccess: (detail) => storeDetail(qc, id, detail),
  });
}

export function useMarkBall(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BallMarkRequest) => api.deliveries.markBall(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
      invalidateBallLists(qc);
    },
  });
}

export function useClearBall(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.deliveries.clearBall(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
      invalidateBallLists(qc);
    },
  });
}

export function useAddNote(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NoteCreateRequest) => api.deliveries.addNote(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.notes(id) });
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
    },
  });
}

export function useRemoveNote(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) => api.deliveries.removeNote(id, noteId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.notes(id) });
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
    },
  });
}

export function useUploadVoiceover(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { media: Blob; frame_idx?: number | null; body?: string; duration_s?: number | null; onProgress?: (f: number) => void }) =>
      api.deliveries.uploadVoiceover(id, args.media, { frame_idx: args.frame_idx, body: args.body, duration_s: args.duration_s }, args.onProgress),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.notes(id) });
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
    },
  });
}

export function useSaveAnnotations(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (annotations: TelestratorShape[]) => api.deliveries.saveAnnotations(id, annotations),
    onSuccess: (res) => {
      qc.setQueryData<DeliveryDetail>(qk.deliveries.detail(id), (prev) => (prev ? { ...prev, annotations: res.annotations } : prev));
    },
  });
}

export function useShareDelivery(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ShareCreateRequest) => api.deliveries.share(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) }),
  });
}

export function useRevokeShare(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => api.share.revoke(token),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) }),
  });
}

export function useAskCoach(id: string) {
  return useMutation({ mutationFn: (question: string) => api.deliveries.askCoach(id, question) });
}

export function useExportReel(id: string) {
  return useMutation({ mutationFn: () => api.deliveries.exportReel(id) });
}

export function useSharedBall(token: string | null | undefined) {
  return useQuery({
    queryKey: qk.share(token ?? ""),
    queryFn: () => api.share.get(token!),
    enabled: !!token,
    staleTime: 5 * 60_000,
  });
}

export function useSetRadar(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RadarReading) => api.deliveries.setRadar(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
      qc.invalidateQueries({ queryKey: ["field-log"] });
    },
  });
}

/** The user's radar field log (Honesty page): n, bias, MAE, SD and speed range. */
export function useFieldLog(bowlerId: string | null | undefined) {
  return useQuery({
    queryKey: qk.fieldLog(bowlerId ?? ""),
    queryFn: () => api.fieldLog(bowlerId),
    staleTime: 60_000,
  });
}
