import { useCallback, useEffect, useRef, useState } from "react";

const MIME_PREFS = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

function pickMime(): string {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  return MIME_PREFS.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
}

export const recorderSupported = () => typeof MediaRecorder !== "undefined";

export interface Recording {
  blob: Blob;
  durationS: number;
  ext: "mp4" | "webm";
}

/** MediaRecorder around one stream. `elapsed()` reads the recording clock (seconds) for ball marks. */
export function useRecorder() {
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const [recording, setRecording] = useState(false);

  const elapsed = useCallback(() => (rec.current && startedAt.current ? (performance.now() - startedAt.current) / 1000 : 0), []);

  const start = useCallback((stream: MediaStream) => {
    const mime = pickMime();
    chunks.current = [];
    const r = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 10_000_000 } : undefined);
    r.ondataavailable = (e) => {
      if (e.data.size) chunks.current.push(e.data);
    };
    r.start(1000);
    rec.current = r;
    startedAt.current = performance.now();
    setRecording(true);
  }, []);

  const stop = useCallback(
    () =>
      new Promise<Recording | null>((resolve) => {
        const r = rec.current;
        if (!r || r.state === "inactive") {
          resolve(null);
          return;
        }
        const durationS = (performance.now() - startedAt.current) / 1000;
        r.onstop = () => {
          const type = r.mimeType || chunks.current[0]?.type || "video/webm";
          const blob = new Blob(chunks.current, { type });
          chunks.current = [];
          rec.current = null;
          startedAt.current = 0;
          setRecording(false);
          resolve(blob.size ? { blob, durationS, ext: type.includes("mp4") ? "mp4" : "webm" } : null);
        };
        r.stop();
      }),
    []
  );

  useEffect(
    () => () => {
      if (rec.current && rec.current.state !== "inactive") rec.current.stop();
    },
    []
  );

  return { recording, start, stop, elapsed };
}
