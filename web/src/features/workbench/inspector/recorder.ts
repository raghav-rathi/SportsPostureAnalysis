/**
 * Voice-over lessons and voice notes (spec 8.4.5). A lesson records the stage canvas (`[data-stage-canvas]`,
 * which already composites the video frame, skeleton and drawings) with `captureStream()`, plus the microphone,
 * into a WebM with `MediaRecorder`. A voice note records the microphone only. Recording can be paused and
 * resumed. The recorder lives outside React so it keeps running while the user switches tabs or presses R.
 */
import { useSyncExternalStore } from "react";

export type RecordingKind = "lesson" | "voice";

export type RecorderState =
  | { phase: "idle" }
  | { phase: "starting"; kind: RecordingKind }
  | { phase: "recording" | "paused"; kind: RecordingKind; startedAt: number; elapsedMs: number }
  | { phase: "stopped"; kind: RecordingKind; blob: Blob; url: string; durationS: number }
  | { phase: "error"; kind: RecordingKind; message: string };

let state: RecorderState = { phase: "idle" };
const listeners = new Set<() => void>();
const set = (next: RecorderState) => {
  state = next;
  listeners.forEach((l) => l());
};

let recorder: MediaRecorder | null = null;
let streams: MediaStream[] = [];
let chunks: Blob[] = [];
let activeMs = 0;
let resumedAt = 0;
let ticker = 0;
/** Bumped by resetRecording so a start still waiting on the mic prompt knows it was cancelled. */
let generation = 0;
let startTimer = 0;

const VIDEO_TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

export function recordingSupport(kind: RecordingKind): string | null {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return "This browser cannot record. Try a current Chrome, Edge, Firefox or Safari.";
  if (!navigator.mediaDevices?.getUserMedia) return "The microphone is only available on a secure page (https or localhost).";
  if (kind === "lesson" && typeof HTMLCanvasElement.prototype.captureStream !== "function") return "This browser cannot record the video stage.";
  return null;
}

/** The stage canvas FE1's VideoStage marks for recording. */
export function findStageCanvas(): HTMLCanvasElement | null {
  return document.querySelector<HTMLCanvasElement>("canvas[data-stage-canvas]");
}

function stopTracks() {
  for (const s of streams) s.getTracks().forEach((t) => t.stop());
  streams = [];
  window.clearInterval(ticker);
}

function micError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Microphone access was blocked. Allow the microphone for this site in the browser settings, then try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found. Plug one in or pick one in the system settings.";
  if (name === "NotReadableError") return "The microphone is busy in another app.";
  return err instanceof Error ? err.message : "The microphone could not be opened.";
}

function elapsed(): number {
  return activeMs + (recorder?.state === "recording" ? performance.now() - resumedAt : 0);
}

export async function startRecording(kind: RecordingKind): Promise<void> {
  if (state.phase === "recording" || state.phase === "paused" || state.phase === "starting") return;
  if (state.phase === "stopped") URL.revokeObjectURL(state.url);
  const unsupported = recordingSupport(kind);
  if (unsupported) return set({ phase: "error", kind, message: unsupported });
  set({ phase: "starting", kind });
  const gen = generation;

  let canvasStream: MediaStream | null = null;
  if (kind === "lesson") {
    const canvas = findStageCanvas();
    if (!canvas) return set({ phase: "error", kind, message: "The video stage is not on screen. Switch the stage to Video, then record." });
    canvasStream = canvas.captureStream(30);
    streams.push(canvasStream);
  }
  let mic: MediaStream;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    if (gen !== generation) return;
    stopTracks();
    return set({ phase: "error", kind, message: micError(err) });
  }
  if (gen !== generation) {
    // Cancelled (or the ball changed) while the permission prompt was open.
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  streams.push(mic);
  const tracks = [...(canvasStream?.getVideoTracks() ?? []), ...mic.getAudioTracks()];
  const combined = new MediaStream(tracks);
  const mimeType = (kind === "lesson" ? VIDEO_TYPES : AUDIO_TYPES).find((t) => MediaRecorder.isTypeSupported(t));
  try {
    recorder = new MediaRecorder(combined, mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : undefined);
  } catch (err) {
    stopTracks();
    return set({ phase: "error", kind, message: err instanceof Error ? err.message : "Recording could not start." });
  }
  chunks = [];
  activeMs = 0;
  const rec = recorder;
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  rec.onstop = () => {
    const type = (rec.mimeType || mimeType || (kind === "lesson" ? "video/webm" : "audio/webm")).split(";")[0];
    const blob = new Blob(chunks, { type });
    chunks = [];
    stopTracks();
    recorder = null;
    if (blob.size === 0) return set({ phase: "error", kind, message: "Nothing was recorded. Try again." });
    set({ phase: "stopped", kind, blob, url: URL.createObjectURL(blob), durationS: Math.round(activeMs / 100) / 10 });
  };
  rec.onerror = () => {
    stopTracks();
    recorder = null;
    set({ phase: "error", kind, message: "Recording stopped unexpectedly." });
  };
  rec.start(1000);
  resumedAt = performance.now();
  const startedAt = Date.now();
  set({ phase: "recording", kind, startedAt, elapsedMs: 0 });
  ticker = window.setInterval(() => {
    if (state.phase === "recording" || state.phase === "paused") set({ ...state, elapsedMs: elapsed() });
  }, 250);
}

export function pauseRecording() {
  if (recorder?.state !== "recording" || state.phase !== "recording") return;
  recorder.pause();
  activeMs += performance.now() - resumedAt;
  set({ ...state, phase: "paused", elapsedMs: activeMs });
}

export function resumeRecording() {
  if (recorder?.state !== "paused" || state.phase !== "paused") return;
  recorder.resume();
  resumedAt = performance.now();
  set({ ...state, phase: "recording" });
}

export function stopRecording() {
  if (!recorder || recorder.state === "inactive") return;
  if (recorder.state === "recording") activeMs += performance.now() - resumedAt;
  recorder.stop();
}

/** Start a lesson after a delay (to let the video stage mount). resetRecording cancels it. */
export function startLessonSoon(delayMs: number) {
  window.clearTimeout(startTimer);
  startTimer = window.setTimeout(() => void startRecording("lesson"), delayMs);
}

/** Drop a finished or failed recording, or abandon a live or starting one (leaving the ball). */
export function resetRecording() {
  generation++;
  window.clearTimeout(startTimer);
  if (recorder && recorder.state !== "inactive") {
    recorder.onstop = null;
    recorder.stop();
  }
  recorder = null;
  chunks = [];
  stopTracks();
  if (state.phase === "stopped") URL.revokeObjectURL(state.url);
  set({ phase: "idle" });
}

export function toggleLessonRecording() {
  if (state.phase === "recording") pauseRecording();
  else if (state.phase === "paused") resumeRecording();
  else if (state.phase === "idle" || state.phase === "error") void startRecording("lesson");
}

export function useRecorder(): RecorderState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state
  );
}

export function formatClock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
