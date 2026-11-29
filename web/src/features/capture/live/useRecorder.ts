import { useCallback, useEffect, useRef, useState } from "react";

const MIME_PREFS = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

function pickMime(): string {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  return MIME_PREFS.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
}

export const recorderSupported = () => typeof MediaRecorder !== "undefined";

/** Why a recording ended: the user pressed Stop, it neared the upload limit, or the camera dropped. */
export type StopReason = "user" | "limit" | "camera";

export interface Recording {
  blob: Blob;
  durationS: number;
  ext: "mp4" | "webm";
  reason: StopReason;
}

export interface RecorderOptions {
  videoBitsPerSecond: number;
  /** The recorder stops itself once the recording reaches this many bytes. */
  maxBytes: number;
}

/**
 * MediaRecorder around one stream. Every finished recording, whether stopped by the user, by the size cap
 * or by the camera dropping, is handed to `onDone`. `elapsed()` reads the recording clock (seconds).
 */
export function useRecorder(onDone: (r: Recording | null) => void) {
  const rec = useRef<MediaRecorder | null>(null);
  const startedAt = useRef(0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const [recording, setRecording] = useState(false);
  const [bytes, setBytes] = useState(0);

  const elapsed = useCallback(() => (rec.current && startedAt.current ? (performance.now() - startedAt.current) / 1000 : 0), []);

  const start = useCallback((stream: MediaStream, opts: RecorderOptions) => {
    const mime = pickMime();
    const r = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: opts.videoBitsPerSecond });
    // Fold each chunk into one Blob as it arrives, so the browser can keep the parts off the JS heap.
    let acc: Blob | null = null;
    let size = 0;
    let reason: StopReason = "user";
    let finished = false;
    const track = stream.getVideoTracks()[0];
    const stopFor = (why: StopReason) => {
      if (r.state === "inactive") return;
      reason = why;
      r.stop();
    };
    const onEnded = () => stopFor("camera");
    const finish = () => {
      if (finished) return;
      finished = true;
      track?.removeEventListener("ended", onEnded);
      const durationS = startedAt.current ? (performance.now() - startedAt.current) / 1000 : 0;
      const type = r.mimeType || acc?.type || "video/webm";
      const blob = acc ? new Blob([acc], { type }) : null;
      acc = null;
      if (rec.current === r) {
        rec.current = null;
        startedAt.current = 0;
        setRecording(false);
      }
      doneRef.current(blob?.size ? { blob, durationS, ext: type.includes("mp4") ? "mp4" : "webm", reason } : null);
    };
    r.ondataavailable = (e) => {
      if (!e.data.size) return;
      acc = acc ? new Blob([acc, e.data]) : e.data;
      size += e.data.size;
      setBytes(size);
      if (size >= opts.maxBytes) stopFor("limit");
    };
    r.onstop = finish;
    r.onerror = () => {
      reason = "camera";
      if (r.state === "inactive") finish();
    };
    track?.addEventListener("ended", onEnded);
    r.start(1000);
    rec.current = r;
    startedAt.current = performance.now();
    setBytes(0);
    setRecording(true);
  }, []);

  /** Asks the recorder to stop; the take arrives through `onDone`. */
  const stop = useCallback(() => {
    const r = rec.current;
    if (r && r.state !== "inactive") r.stop();
  }, []);

  useEffect(
    () => () => {
      const r = rec.current;
      rec.current = null;
      if (r && r.state !== "inactive") {
        r.onstop = null;
        r.ondataavailable = null;
        r.stop();
      }
    },
    []
  );

  return { recording, bytes, start, stop, elapsed };
}
