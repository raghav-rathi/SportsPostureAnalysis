/**
 * Drawings for one ball: local state with undo and redo, saved through the annotations API after a short
 * pause, with a visible save state. The server copy seeds the state; local edits win until saved.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../../../lib/api";
import { useSaveAnnotations } from "../../../lib/queries";
import type { TelestratorShape } from "../../../lib/types";

export type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

const SAVE_DELAY_MS = 800;
const HISTORY_LIMIT = 100;

export interface DrawingsApi {
  drawings: TelestratorShape[];
  setDrawings: (next: TelestratorShape[]) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  clearFrame: (frame: number) => void;
  togglePin: (id: string) => void;
  saveState: SaveState;
  saveError: string | null;
  retry: () => void;
}

export function useDrawings(id: string, serverDrawings: TelestratorShape[] | undefined): DrawingsApi {
  const save = useSaveAnnotations(id);
  const [drawings, setLocal] = useState<TelestratorShape[]>(() => serverDrawings ?? []);
  const [past, setPast] = useState<TelestratorShape[][]>([]);
  const [future, setFuture] = useState<TelestratorShape[][]>([]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const latestRef = useRef(drawings);
  latestRef.current = drawings;
  const saveRef = useRef(save.mutateAsync);
  saveRef.current = save.mutateAsync;

  // A new ball, or a server copy arriving while nothing local is pending, resets the state.
  useEffect(() => {
    setPast([]);
    setFuture([]);
    dirtyRef.current = false;
    setSaveState("idle");
    setLocal(serverDrawings ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    if (!dirtyRef.current && serverDrawings) setLocal(serverDrawings);
  }, [serverDrawings]);

  const flush = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const snapshot = latestRef.current;
    setSaveState("saving");
    try {
      await saveRef.current(snapshot);
      if (latestRef.current === snapshot) {
        dirtyRef.current = false;
        setSaveState("saved");
      }
      setSaveError(null);
    } catch (err) {
      setSaveState("error");
      setSaveError(errorMessage(err));
    }
  }, []);

  const schedule = useCallback(() => {
    dirtyRef.current = true;
    setSaveState("pending");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }, [flush]);

  // Save pending edits when leaving the ball.
  useEffect(
    () => () => {
      if (timerRef.current !== null && dirtyRef.current) {
        window.clearTimeout(timerRef.current);
        void saveRef.current(latestRef.current).catch(() => undefined);
      }
    },
    [id]
  );

  const setDrawings = useCallback(
    (next: TelestratorShape[]) => {
      const before = latestRef.current;
      setPast((p) => [...p.slice(-HISTORY_LIMIT + 1), before]);
      setFuture([]);
      latestRef.current = next;
      setLocal(next);
      schedule();
    },
    [schedule]
  );

  const undo = useCallback(() => {
    if (!past.length) return;
    const prev = past[past.length - 1];
    const current = latestRef.current;
    setFuture((fu) => [current, ...fu]);
    setPast(past.slice(0, -1));
    latestRef.current = prev;
    setLocal(prev);
    schedule();
  }, [past, schedule]);

  const redo = useCallback(() => {
    if (!future.length) return;
    const next = future[0];
    const current = latestRef.current;
    setPast((p) => [...p, current]);
    setFuture(future.slice(1));
    latestRef.current = next;
    setLocal(next);
    schedule();
  }, [future, schedule]);

  const clearFrame = useCallback(
    (frame: number) => setDrawings(latestRef.current.filter((s) => !(s.frame === frame && !s.pinned_all_frames))),
    [setDrawings]
  );

  const togglePin = useCallback(
    (shapeId: string) =>
      setDrawings(latestRef.current.map((s) => (s.id === shapeId ? { ...s, pinned_all_frames: !s.pinned_all_frames } : s))),
    [setDrawings]
  );

  return {
    drawings,
    setDrawings,
    undo,
    redo,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    clearFrame,
    togglePin,
    saveState,
    saveError,
    retry: () => void flush(),
  };
}
