import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { LibraryQuery, SessionCreateRequest, SessionPatchRequest } from "../types";
import { qk } from "./keys";

/** Library list; keeps the previous page on screen while filters change. */
export function useLibrary(query: LibraryQuery, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.library.list(query),
    queryFn: () => api.library(query),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

export function useSessions() {
  return useQuery({
    queryKey: qk.sessions.list(),
    queryFn: () => api.sessions.list(),
    select: (d) => d.sessions,
  });
}

export function useSessionSummary(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.sessions.summary(id ?? ""),
    queryFn: () => api.sessions.summary(id!),
    enabled: !!id,
    staleTime: 60_000,
  });
}

export function useCreateSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SessionCreateRequest) => api.sessions.create(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.sessions.all });
      qc.invalidateQueries({ queryKey: qk.library.all });
    },
  });
}

export function usePatchSession(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SessionPatchRequest) => api.sessions.update(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.sessions.all });
      qc.invalidateQueries({ queryKey: qk.library.all });
      qc.invalidateQueries({ queryKey: qk.overview });
    },
  });
}

/** Soft delete; cascades to the session's balls. */
export function useDeleteSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.sessions.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.sessions.all });
      qc.invalidateQueries({ queryKey: qk.library.all });
      qc.invalidateQueries({ queryKey: qk.overview });
      qc.invalidateQueries({ queryKey: qk.deleted });
      qc.invalidateQueries({ queryKey: qk.squad });
    },
  });
}

export function useDeleted() {
  return useQuery({ queryKey: qk.deleted, queryFn: () => api.deleted() });
}
