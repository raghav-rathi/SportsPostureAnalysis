import { useCallback, useEffect, useRef, useState } from "react";

export interface CameraFailure {
  reason: string;
  fix: string;
}

export type CameraStatus = "idle" | "starting" | "live" | "error";

function cameraFailure(err: unknown): CameraFailure {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia)
    return {
      reason: "This browser cannot open a camera here.",
      fix: "Open the studio over a secure link or on this computer, or film with your phone's camera app and choose Upload a clip.",
    };
  if (name === "NotAllowedError" || name === "SecurityError")
    return { reason: "Camera access was blocked.", fix: "Allow the camera for this site in your browser settings, then press Start camera again." };
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return { reason: "No camera was found on this device.", fix: "Plug in a camera, or film with your phone's camera app and choose Upload a clip." };
  if (name === "NotReadableError" || name === "AbortError")
    return { reason: "Another app is using the camera.", fix: "Close other apps or tabs that use the camera, then try again." };
  return { reason: "The camera could not start.", fix: "Try again, or film with your phone's camera app and choose Upload a clip." };
}

/**
 * One camera stream with a device picker. The camera starts only on `start()` (a user action), and stops
 * when the component unmounts or `stop()` is called.
 */
export function useCamera() {
  const [status, setStatus] = useState<CameraStatus>("idle");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [failure, setFailure] = useState<CameraFailure | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // Bumped by every open, stop and unmount so a permission prompt that resolves late is thrown away.
  const openSeq = useRef(0);
  const unmounted = useRef(false);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const open = useCallback(async (id: string | null) => {
    const seq = ++openSeq.current;
    setStatus("starting");
    setFailure(null);
    stopTracks();
    setStream(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" } }),
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 60 },
        },
      });
      if (seq !== openSeq.current || unmounted.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = s;
      setStream(s);
      setStatus("live");
      const active = s.getVideoTracks()[0]?.getSettings().deviceId ?? id;
      setDeviceId(active ?? null);
      const all = await navigator.mediaDevices.enumerateDevices();
      if (seq !== openSeq.current || unmounted.current) return;
      setDevices(all.filter((d) => d.kind === "videoinput"));
      s.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (streamRef.current !== s) return;
        setStatus("error");
        setFailure({ reason: "The camera stopped.", fix: "It may have been unplugged or taken by another app. Press Start camera again." });
      });
    } catch (err) {
      if (seq !== openSeq.current || unmounted.current) return;
      setStatus("error");
      setFailure(cameraFailure(err));
    }
  }, []);

  const start = useCallback(() => open(deviceId), [open, deviceId]);
  const switchTo = useCallback((id: string) => open(id), [open]);
  const stop = useCallback(() => {
    openSeq.current += 1;
    stopTracks();
    setStream(null);
    setStatus("idle");
  }, []);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      openSeq.current += 1;
      stopTracks();
    };
  }, []);

  const settings = stream?.getVideoTracks()[0]?.getSettings() ?? null;
  return { status, stream, failure, devices, deviceId, settings, start, stop, switchTo };
}

/** Real frames per second shown by a playing video element (requestVideoFrameCallback when available). */
export function useMeasuredFps(video: HTMLVideoElement | null, active: boolean): number | null {
  const [fps, setFps] = useState<number | null>(null);
  useEffect(() => {
    if (!video || !active) {
      setFps(null);
      return;
    }
    let frames = 0;
    let since = performance.now();
    let lastTime = -1;
    let handle = 0;
    let stopped = false;
    const tick = () => {
      const now = performance.now();
      if (now - since >= 1000) {
        setFps(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
    };
    const rvfc = (video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
    if (rvfc) {
      const onFrame = () => {
        if (stopped) return;
        frames += 1;
        tick();
        handle = rvfc.call(video, onFrame);
      };
      handle = rvfc.call(video, onFrame);
      return () => {
        stopped = true;
        (video as HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void }).cancelVideoFrameCallback?.(handle);
      };
    }
    const loop = () => {
      if (stopped) return;
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        frames += 1;
      }
      tick();
      handle = requestAnimationFrame(loop);
    };
    handle = requestAnimationFrame(loop);
    return () => {
      stopped = true;
      cancelAnimationFrame(handle);
    };
  }, [video, active]);
  return fps;
}
