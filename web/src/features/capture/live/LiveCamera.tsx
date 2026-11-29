import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Circle, Flag, Square, Trash2, Volume2, VolumeX, X } from "lucide-react";
import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import { Button, Card, IconButton, LinkButton, ProgressBar, Segmented, Select, Switch, Tag, cx } from "../../../ui";
import { href } from "../../../app/router";
import { ApiError, api, batchJobResult, errorMessage, uploadJobResult, type UploadViewHint } from "../../../lib/api";
import { useCurrentBowler } from "../../../lib/bowler";
import { useHealth } from "../../../lib/queries";
import type { BowlerSummary } from "../../../lib/types";
import { CLIP_STEPS, PITCH_OPTIONS, VIEW_HINT_OPTIONS, bowlerPitch, formatBytes, formatClock } from "../shared/constants";
import { CameraPicker, CameraStart } from "../shared/CameraControls";
import { chime, unlockAudio } from "../shared/chime";
import { FailurePanel, JobStatus } from "../shared/JobStatus";
import { BowlerSelect, WithBowler } from "../shared/NeedBowler";
import { useCamera, useMeasuredFps } from "../shared/useCamera";
import { useCaptureLeaveGuard } from "../shared/leaveGuard";
import { AfterAnalysis } from "../upload/AfterAnalysis";
import { MOTION_REGION, MotionMeter } from "./motion";
import { FILL_MAX, FILL_MIN, POSE_HOSTS, framingFrom, loadPoseLandmarker, releasePoseLandmarker, type Framing } from "./pose";
import { requestOrientationPermission, useDeviceLevel } from "./useDeviceLevel";
import { recorderSupported, useRecorder, type Recording } from "./useRecorder";

type RecMode = "single" | "handsfree";
type Trigger = "motion" | "pose";
type Sensitivity = "low" | "medium" | "high";
type Light = "standby" | "ready" | "captured" | "off";

const TICK_MS = 66;
const MARK_COOLDOWN_S = 4;
const SINGLE_MAX_S = 30;
const MAX_MARKS = 60;
const MOTION_K: Record<Sensitivity, number> = { low: 16, medium: 10, high: 6 };
/** Wrist speed (frame heights per second) that counts as the arm coming over after it was above the head. */
const POSE_SPEED = 3;
const POSE_ARM_WINDOW_S = 1.5;
const LEVEL_OK_DEG = 1.5;
/** Set explicitly so file size is predictable: about 60 MB a minute for a clip, 30 MB a minute hands-free. */
const BITRATE: Record<RecMode, number> = { single: 8_000_000, handsfree: 4_000_000 };
/** Used until the studio reports its own upload limit. */
const DEFAULT_MAX_UPLOAD_MB = 512;
/** Stop this far under the server limit, leaving room for the form fields and the last chunk. */
const LIMIT_SHARE = 0.9;

type Take = Recording & { url: string; marks: number[]; kind: RecMode };

type Submit =
  | { kind: "idle" }
  | { kind: "uploading"; progress: number }
  | { kind: "job"; jobId: string; handsfree: boolean }
  | { kind: "error"; message: string; hint: string | null };

const LIGHT: Record<Light, { word: string; dot: string; ring: string }> = {
  standby: { word: "Standby", dot: "bg-ink-3", ring: "border-line-3" },
  ready: { word: "Ready", dot: "bg-positive", ring: "border-positive/60" },
  captured: { word: "Captured", dot: "bg-accent", ring: "border-accent" },
  off: { word: "Framing check off", dot: "bg-ink-4", ring: "border-line-2" },
};

function framingHint(f: Framing | null): string {
  if (!f || !f.present) return "Waiting for a bowler in the frame";
  if (f.fill < FILL_MIN) return "Move closer: the bowler is small in the frame";
  if (f.fill > FILL_MAX || !f.whole) return "Move back: keep the feet and the raised hand in the frame";
  return "Good framing";
}

function LiveCameraFor({ bowler }: { bowler: BowlerSummary }) {
  const cam = useCamera();
  const { bowlers } = useCurrentBowler();
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const live = cam.status === "live";
  const fps = useMeasuredFps(videoEl, live);
  const roll = useDeviceLevel(live);
  const recorder = useRecorder((r) => {
    if (!r) return;
    chime("captured", cfg.current.muted);
    flashCaptured();
    setTake({ ...r, url: URL.createObjectURL(r.blob), marks: marksRef.current, kind: cfg.current.recMode });
  });
  const health = useHealth();
  const maxUploadMb = health.data?.storage?.max_upload_mb ?? DEFAULT_MAX_UPLOAD_MB;
  const maxBytes = maxUploadMb * 1024 * 1024 * LIMIT_SHARE;

  const [recMode, setRecMode] = useState<RecMode>("single");
  const [trigger, setTrigger] = useState<Trigger>("motion");
  const [sensitivity, setSensitivity] = useState<Sensitivity>("medium");
  const [view, setView] = useState<UploadViewHint>("side_on");
  const [bowlerId, setBowlerId] = useState(bowler.id);
  const [pitchM, setPitchM] = useState(bowlerPitch(bowler));
  const [muted, setMuted] = useState(false);
  const [assistOn, setAssistOn] = useState(true);
  const [assist, setAssist] = useState<{ state: "off" | "loading" | "ready" | "failed"; error?: string }>({ state: "off" });
  const [framing, setFraming] = useState<Framing | null>(null);
  const [motion, setMotion] = useState(0);
  const [marks, setMarks] = useState<number[]>([]);
  const marksRef = useRef(marks);
  marksRef.current = marks;
  const [assistTry, setAssistTry] = useState(0);
  const [clock, setClock] = useState(0);
  const [flash, setFlash] = useState(false);
  const [take, setTake] = useState<Take | null>(null);
  const takeRef = useRef(take);
  takeRef.current = take;
  const [submit, setSubmit] = useState<Submit>({ kind: "idle" });
  useCaptureLeaveGuard(
    recorder.recording
      ? "A recording is still running. Leaving stops it and throws it away."
      : take && submit.kind !== "job"
        ? "This recording has not been sent. Leaving throws it away."
        : null
  );

  const landmarker = useRef<PoseLandmarker | null>(null);
  const meter = useRef<MotionMeter | null>(null);
  const abort = useRef<AbortController | null>(null);
  // Mutable loop state, read inside the timer without re-subscribing.
  const loop = useRef({ base: 0, over: 0, lastMark: -999, armedAt: -999, wrist: null as null | { x: number; y: number; t: number }, light: "standby" as Light });
  const cfg = useRef({ recMode, trigger, sensitivity, muted, recording: false });
  cfg.current = { recMode, trigger, sensitivity, muted, recording: recorder.recording };

  useEffect(() => {
    if (videoEl) videoEl.srcObject = cam.stream;
  }, [videoEl, cam.stream]);

  // Lazy-load MediaPipe only once the camera is live and the user has the assistant on.
  useEffect(() => {
    if (!live || !assistOn || landmarker.current) return;
    let alive = true;
    setAssist({ state: "loading" });
    loadPoseLandmarker()
      .then((lm) => {
        if (!alive) return;
        landmarker.current = lm;
        setAssist({ state: "ready" });
      })
      .catch((e) => {
        if (alive) setAssist({ state: "failed", error: errorMessage(e) });
      });
    return () => {
      alive = false;
    };
  }, [live, assistOn, assistTry]);

  useEffect(
    () => () => {
      releasePoseLandmarker();
      if (takeRef.current) URL.revokeObjectURL(takeRef.current.url);
      landmarker.current = null;
      abort.current?.abort();
    },
    []
  );

  const flashCaptured = useCallback(() => {
    setFlash(true);
    window.setTimeout(() => setFlash(false), 1400);
  }, []);

  const addMark = useCallback(
    (t: number) => {
      setMarks((m) => (m.length >= MAX_MARKS ? m : [...m, Math.round(t * 100) / 100]));
      loop.current.lastMark = t;
      chime("mark", cfg.current.muted);
      flashCaptured();
    },
    [flashCaptured]
  );

  // One loop at about 15 Hz: pose framing, motion level and the hands-free triggers.
  useEffect(() => {
    if (!live || !videoEl) return;
    meter.current ??= new MotionMeter();
    meter.current.reset();
    const id = window.setInterval(() => {
      const c = cfg.current;
      const L = loop.current;
      const t = recorder.elapsed();
      let f: Framing | null = null;
      if (landmarker.current && videoEl.readyState >= 2) {
        try {
          f = framingFrom(landmarker.current.detectForVideo(videoEl, performance.now()).landmarks[0]);
        } catch {
          f = null;
        }
        setFraming(f);
      }
      const e = meter.current?.sample(videoEl) ?? null;
      if (e !== null) {
        setMotion(e);
        const thr = Math.max(L.base * 2.5, L.base + MOTION_K[c.sensitivity]);
        const handsfree = c.recording && c.recMode === "handsfree";
        if (e > thr) L.over += 1;
        else {
          L.over = 0;
          L.base = L.base === 0 ? e : L.base * 0.95 + e * 0.05;
        }
        if (handsfree && c.trigger === "motion" && L.over === 2 && t - L.lastMark > MARK_COOLDOWN_S) addMark(t);
      }
      if (f && c.recording && c.recMode === "handsfree" && c.trigger === "pose") {
        if (f.wristAboveHead) L.armedAt = t;
        if (f.wrist && L.wrist) {
          const dt = t - L.wrist.t;
          const aspect = videoEl.videoWidth && videoEl.videoHeight ? videoEl.videoWidth / videoEl.videoHeight : 16 / 9;
          const speed = dt > 0 ? Math.hypot((f.wrist.x - L.wrist.x) * aspect, f.wrist.y - L.wrist.y) / dt : 0;
          if (speed > POSE_SPEED && t - L.armedAt < POSE_ARM_WINDOW_S && t - L.lastMark > MARK_COOLDOWN_S) addMark(t);
        }
        L.wrist = f.wrist ? { ...f.wrist, t } : null;
      }
      if (c.recording) setClock(t);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [live, videoEl, recorder.elapsed, addMark]);

  const ready = !!framing?.present && framing.fill >= FILL_MIN && framing.fill <= FILL_MAX && framing.whole;
  const light: Light = flash ? "captured" : assist.state !== "ready" ? "off" : ready ? "ready" : "standby";
  useEffect(() => {
    if (light === "ready" && loop.current.light !== "ready") chime("ready", muted);
    loop.current.light = light;
  }, [light, muted]);

  const startCamera = () => {
    unlockAudio();
    requestOrientationPermission();
    cam.start();
  };

  const startRecording = () => {
    if (!cam.stream) return;
    unlockAudio();
    setMarks([]);
    setClock(0);
    loop.current.lastMark = -999;
    loop.current.armedAt = -999;
    recorder.start(cam.stream, { videoBitsPerSecond: BITRATE[recMode], maxBytes });
  };

  const stopRecording = recorder.stop;
  // Single clips stop on their own after SINGLE_MAX_S.
  useEffect(() => {
    if (recorder.recording && recMode === "single" && clock >= SINGLE_MAX_S) stopRecording();
  }, [clock, recMode, recorder.recording, stopRecording]);
  // Hands-free: minutes until the size cap, from the bytes written so far.
  const minutesLeft = recorder.recording && clock > 5 && recorder.bytes > 0 ? Math.max(0, Math.floor(((maxBytes - recorder.bytes) / (recorder.bytes / clock)) / 60)) : null;

  const discard = () => {
    if (take) URL.revokeObjectURL(take.url);
    setTake(null);
    setSubmit({ kind: "idle" });
    setMarks([]);
  };

  const send = async () => {
    if (!take) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setSubmit({ kind: "uploading", progress: 0 });
    const onProgress = (progress: number) => setSubmit({ kind: "uploading", progress });
    const handsfree = take.marks.length > 0 && take.kind === "handsfree";
    try {
      const res = handsfree
        ? await api.uploads.liveSession(
            bowlerId,
            { video: take.blob, marks: take.marks.map((t_s) => ({ t_s })), view_hint: view === "unknown" ? null : view, pitch_length_m: pitchM, label: "Live ball" },
            onProgress,
            ctrl.signal
          )
        : await api.uploads.clip(
            bowlerId,
            {
              video: new File([take.blob], `live-clip.${take.ext}`, { type: take.blob.type }),
              label: "Live clip",
              view_hint: view === "unknown" ? null : view,
              pitch_length_m: pitchM,
            },
            onProgress,
            ctrl.signal
          );
      setSubmit({ kind: "job", jobId: res.job_id, handsfree });
    } catch (err) {
      if (err instanceof ApiError && err.code === "aborted") setSubmit({ kind: "idle" });
      else setSubmit({ kind: "error", message: err instanceof ApiError ? err.message : errorMessage(err), hint: err instanceof ApiError ? err.hint : null });
    } finally {
      abort.current = null;
    }
  };

  const aspect = cam.settings?.width && cam.settings?.height ? cam.settings.width / cam.settings.height : 16 / 9;
  const canRecord = recorderSupported();
  const box = framing?.box;
  const lightInfo = LIGHT[light];

  const stage = !live ? (
    <CameraStart
      status={cam.status}
      failure={cam.failure}
      onStart={startCamera}
      title="Frame the shot, then record"
      body="The camera stays on this device. The framing assistant checks the bowler fills the frame; it never shows joint angles or speeds. Numbers come only from the full analysis."
    />
  ) : (
    <div className="relative mx-auto w-full overflow-hidden rounded-sheet bg-video" style={{ aspectRatio: String(aspect), maxHeight: "72dvh" }}>
      <video ref={setVideoEl} autoPlay muted playsInline className="absolute inset-0 h-full w-full object-contain" aria-label="Live camera" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        {recMode === "handsfree" && trigger === "motion" ? (
          <rect
            x={MOTION_REGION.x0 * 100}
            y={MOTION_REGION.y0 * 100}
            width={(MOTION_REGION.x1 - MOTION_REGION.x0) * 100}
            height={(MOTION_REGION.y1 - MOTION_REGION.y0) * 100}
            fill="none"
            stroke="var(--ink-2)"
            strokeWidth={0.3}
            strokeDasharray="1.5 1.5"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {box ? (
          <rect
            x={box.x0 * 100}
            y={box.y0 * 100}
            width={(box.x1 - box.x0) * 100}
            height={(box.y1 - box.y0) * 100}
            fill="none"
            stroke={ready ? "var(--positive)" : "var(--warning)"}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            rx={1}
          />
        ) : null}
      </svg>
      {/* Status light, top centre */}
      <div className="absolute left-1/2 top-3 -translate-x-1/2" role="status" aria-live="polite">
        <div className={cx("flex items-center gap-2 rounded-full border-2 bg-scrim px-4 py-1.5 backdrop-blur", lightInfo.ring)}>
          <span className={cx("h-3 w-3 rounded-full", lightInfo.dot, light === "ready" && "motion-safe:animate-pulse")} aria-hidden />
          <span className="text-base font-semibold text-ink-1">{lightInfo.word}</span>
        </div>
      </div>
      <div className="absolute left-3 top-3 flex flex-col items-start gap-1.5">
        {fps ? <span className="tabular rounded-full bg-scrim px-2.5 py-1 text-caption text-ink-1">{fps} fps measured</span> : null}
        {recorder.recording ? (
          <span className="tabular flex items-center gap-1.5 rounded-full bg-scrim px-2.5 py-1 text-caption text-ink-1">
            <span className="h-2 w-2 rounded-full bg-negative motion-safe:animate-pulse" aria-hidden /> {formatClock(clock)}
            {recorder.bytes ? ` · ${formatBytes(recorder.bytes)} of ${maxUploadMb} MB` : ""}
          </span>
        ) : null}
      </div>
      {framing?.present ? (
        <span className="tabular absolute right-3 top-3 rounded-full bg-scrim px-2.5 py-1 text-caption text-ink-1">Fills {Math.round(framing.fill * 100)}%</span>
      ) : null}
      <div className="absolute inset-x-3 bottom-3 flex flex-col items-center gap-2">
        {roll !== null ? (
          <div className="flex items-center gap-2 rounded-full bg-scrim px-3 py-1" aria-label={`Tilt ${roll.toFixed(1)} degrees`}>
            <div className="relative h-1.5 w-28 rounded-full bg-line-3">
              <span
                className={cx("absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full", Math.abs(roll) <= LEVEL_OK_DEG ? "bg-positive" : "bg-warning")}
                style={{ left: `${50 + Math.max(-50, Math.min(50, roll * 5))}%` }}
              />
            </div>
            <span className="tabular text-caption text-ink-1">{Math.abs(roll) <= LEVEL_OK_DEG ? "Level" : `${roll > 0 ? "Tilted right" : "Tilted left"} ${Math.abs(roll).toFixed(1)}°`}</span>
          </div>
        ) : null}
        {assist.state === "ready" ? <p className="rounded-full bg-scrim px-3 py-1 text-sm text-ink-1">{framingHint(framing)}</p> : null}
      </div>
    </div>
  );

  const recordBar = live && !take ? (
    <div className="flex flex-wrap items-center justify-center gap-4">
      {recorder.recording ? (
        <>
          {recMode === "handsfree" ? (
            <Button variant="secondary" size="lg" icon={<Flag size={18} strokeWidth={1.75} />} onClick={() => addMark(recorder.elapsed())}>
              Mark a ball
            </Button>
          ) : null}
          <button
            type="button"
            onClick={() => void stopRecording()}
            className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-ink-1 bg-negative/20 transition-transform duration-fast ease-std active:scale-95"
            aria-label="Stop recording"
          >
            <Square size={22} strokeWidth={0} className="fill-negative" aria-hidden />
          </button>
          {recMode === "handsfree" ? (
            <div className="min-w-[7rem]">
              <p className="tabular text-base text-ink-2">
                {marks.length} {marks.length === 1 ? "ball" : "balls"} marked
              </p>
              {minutesLeft !== null && minutesLeft <= 60 ? <p className="tabular text-sm text-ink-3">About {minutesLeft} min left before it stops</p> : null}
            </div>
          ) : (
            <p className="tabular min-w-[7rem] text-sm text-ink-3">Stops at {SINGLE_MAX_S} s</p>
          )}
        </>
      ) : (
        <button
          type="button"
          onClick={startRecording}
          disabled={!canRecord}
          className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-ink-1 transition-transform duration-fast ease-std active:scale-95 disabled:opacity-40"
          aria-label={recMode === "single" ? "Record a clip" : "Start hands-free recording"}
        >
          <Circle size={40} strokeWidth={0} className="fill-negative" aria-hidden />
        </button>
      )}
    </div>
  ) : null;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-4">
        {stage}
        {recordBar}
        {live && !canRecord ? <p className="text-center text-sm text-warning">This browser cannot record video. Framing still works; film with the camera app and use Upload clips.</p> : null}
        {live && fps !== null && fps < 50 ? (
          <p className="text-center text-sm text-ink-3">
            Browsers record at the camera's normal rate, here about {fps} fps. For slow motion, film with your phone's camera app and use Upload clips.
          </p>
        ) : null}

        {take ? (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-title text-ink-1">{take.marks.length && take.kind === "handsfree" ? `${take.marks.length} balls marked` : "Clip recorded"}</h2>
                <p className="tabular text-sm text-ink-3">
                  {formatClock(take.durationS)} long, {formatBytes(take.blob.size)}
                </p>
                {take.reason === "limit" ? (
                  <p className="text-sm text-warning">
                    The recording stopped on its own because it was close to the {maxUploadMb} MB upload limit. Send this part, then record again for the rest of the spell.
                  </p>
                ) : null}
                {take.reason === "camera" ? <p className="text-sm text-warning">The camera stopped, so the recording ended. What was recorded before that is kept here.</p> : null}
              </div>
              {submit.kind === "idle" || submit.kind === "error" ? (
                <IconButton aria-label="Discard this recording" icon={<Trash2 size={16} strokeWidth={1.75} />} onClick={discard} />
              ) : null}
            </div>
            <video src={take.url} controls playsInline className="aspect-video w-full rounded-control bg-video object-contain" aria-label="Recorded clip" />
            {take.kind === "handsfree" ? (
              take.marks.length ? (
                <div>
                  <p className="text-sm text-ink-3">Each mark becomes a ball: the studio cuts 3 s before to 1.5 s after it.</p>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {take.marks.map((t, i) => (
                      <li key={`${t}-${i}`}>
                        <Tag
                          onRemove={submit.kind === "idle" || submit.kind === "error" ? () => setTake({ ...take, marks: take.marks.filter((_, j) => j !== i) }) : undefined}
                          removeLabel={`Remove ball ${i + 1}`}
                        >
                          <span className="tabular">
                            Ball {i + 1} at {formatClock(t)}
                          </span>
                        </Tag>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-base text-warning">No balls were marked. Upload it as one clip instead, or record again.</p>
              )
            ) : null}
            {submit.kind === "idle" || submit.kind === "error" ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={send}>
                  {take.kind === "handsfree" && take.marks.length ? `Analyse ${take.marks.length} ${take.marks.length === 1 ? "ball" : "balls"}` : "Analyse this clip"}
                </Button>
                <Button variant="ghost" onClick={discard}>
                  Record again
                </Button>
              </div>
            ) : null}
            {submit.kind === "error" ? <FailurePanel title="The upload did not go through" message={submit.message} hint={submit.hint} /> : null}
            {submit.kind === "uploading" ? (
              <div className="space-y-2" aria-live="polite">
                <div className="flex items-baseline justify-between">
                  <p className="text-lg text-ink-1">Uploading</p>
                  <p className="tabular text-sm text-ink-3">{Math.round(submit.progress * 100)}%</p>
                </div>
                <ProgressBar value={submit.progress} label={`Upload progress ${Math.round(submit.progress * 100)}%`} />
                <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.75} />} onClick={() => abort.current?.abort()}>
                  Cancel
                </Button>
              </div>
            ) : null}
            {submit.kind === "job" ? (
              <JobStatus jobId={submit.jobId} steps={submit.handsfree ? undefined : CLIP_STEPS} onRetry={() => setSubmit({ kind: "idle" })}>
                {(job) => {
                  if (!submit.handsfree) {
                    const r = uploadJobResult(job);
                    const did = r?.delivery_id ?? job.delivery_ids[0];
                    return did ? <AfterAnalysis deliveryId={did} probedMeta={r?.probed_meta ?? null} warnings={r?.warnings ?? []} /> : <p>{job.message}</p>;
                  }
                  const r = batchJobResult(job);
                  return (
                    <div className="space-y-3">
                      <p className="text-lg text-ink-1">{job.message}</p>
                      <ul className="flex flex-wrap gap-2">
                        {(r?.deliveries ?? []).map((d) => (
                          <li key={d.delivery_id}>
                            <LinkButton size="sm" variant="secondary" href={href.ball(d.delivery_id)}>
                              {d.label}
                            </LinkButton>
                          </li>
                        ))}
                      </ul>
                      {(r?.failures ?? []).map((f) => (
                        <FailurePanel key={f.label} title={f.label} message={typeof f.error === "string" ? f.error : f.error.message} hint={typeof f.error === "string" ? null : f.error.hint} />
                      ))}
                      <div className="flex flex-wrap gap-2">
                        {job.session_id ? (
                          <LinkButton variant="primary" href={href.session(job.session_id)} iconAfter={<ArrowRight size={16} strokeWidth={1.75} />}>
                            Open the session
                          </LinkButton>
                        ) : null}
                        <Button variant="ghost" onClick={discard}>
                          Record more
                        </Button>
                      </div>
                    </div>
                  );
                }}
              </JobStatus>
            ) : null}
          </Card>
        ) : null}
      </div>

      <aside className="space-y-4" aria-label="Live camera settings">
        <Card className="space-y-4">
          <Segmented<RecMode>
            label="Recording"
            block
            value={recMode}
            onChange={setRecMode}
            options={[
              { value: "single", label: "Single clip", disabled: recorder.recording || !!take },
              { value: "handsfree", label: "Hands-free", disabled: recorder.recording || !!take },
            ]}
          />
          <p className="text-sm text-ink-3">
            {recMode === "single"
              ? "Tap to record one ball, tap again to stop."
              : "Keeps recording through the spell. Each ball is marked by the trigger, with a chime, and cut out after you stop."}
          </p>
          {recMode === "handsfree" ? (
            <>
              <Segmented<Trigger>
                label="Ball trigger"
                block
                size="sm"
                value={trigger}
                onChange={setTrigger}
                options={[
                  { value: "motion", label: "Motion" },
                  { value: "pose", label: "Pose", disabled: assist.state !== "ready" },
                ]}
              />
              <p className="text-sm text-ink-3">
                {trigger === "motion"
                  ? "Marks a ball when there is a burst of movement inside the dashed box. Frame the crease in the middle."
                  : "Marks a ball when a wrist goes above the head and then moves fast."}
              </p>
              {trigger === "motion" ? (
                <>
                  <Segmented<Sensitivity>
                    label="Sensitivity"
                    block
                    size="sm"
                    value={sensitivity}
                    onChange={setSensitivity}
                    options={[
                      { value: "low", label: "Low" },
                      { value: "medium", label: "Medium" },
                      { value: "high", label: "High" },
                    ]}
                  />
                  {live ? (
                    <div>
                      <p className="mb-1 text-caption text-ink-3">Movement in the box</p>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface-4" aria-hidden>
                        <div className="h-full rounded-full bg-info transition-[width] duration-fast ease-std" style={{ width: `${Math.min(100, (motion / 40) * 100)}%` }} />
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span className="text-base text-ink-2">Chimes</span>
            <IconButton
              aria-label={muted ? "Turn chimes on" : "Turn chimes off"}
              aria-pressed={!muted}
              icon={muted ? <VolumeX size={16} strokeWidth={1.75} /> : <Volume2 size={16} strokeWidth={1.75} />}
              onClick={() => {
                unlockAudio();
                setMuted((m) => !m);
              }}
            />
          </div>
        </Card>

        <Card className="space-y-4">
          <CameraPicker devices={cam.devices} deviceId={cam.deviceId} onChange={cam.switchTo} disabled={recorder.recording} />
          <BowlerSelect
            value={bowlerId}
            disabled={recorder.recording}
            onChange={(id) => {
              setBowlerId(id);
              setPitchM(bowlerPitch(bowlers.find((b) => b.id === id)));
            }}
          />
          <Select label="Camera view" value={view} onChange={(e) => setView(e.target.value as UploadViewHint)} options={VIEW_HINT_OPTIONS} />
          <Select label="Pitch length" value={String(pitchM)} onChange={(e) => setPitchM(Number(e.target.value))} options={PITCH_OPTIONS} />
          {live ? (
            <Button variant="ghost" block disabled={recorder.recording} onClick={cam.stop}>
              Turn the camera off
            </Button>
          ) : null}
        </Card>

        <Card className="space-y-3">
          <Switch
            checked={assistOn}
            onChange={(on) => {
              setAssistOn(on);
              if (!on) {
                releasePoseLandmarker();
                landmarker.current = null;
                setAssist({ state: "off" });
                setFraming(null);
                if (trigger === "pose") setTrigger("motion");
              }
            }}
            label="Framing assistant"
            description={`Runs MediaPipe Pose Landmarker Lite in this browser. When the camera starts, its runtime and model download from ${POSE_HOSTS}; no video is sent anywhere.`}
          />
          {assist.state === "loading" ? <p className="text-sm text-ink-3">Loading the framing assistant.</p> : null}
          {assist.state === "failed" ? (
            <div className="space-y-2">
              <p className="text-sm text-warning">The framing assistant could not load, so the status light and pose trigger are off. Recording and the motion trigger still work.</p>
              <p className="text-sm text-ink-3">{assist.error}</p>
              <Button size="sm" variant="secondary" onClick={() => setAssistTry((n) => n + 1)}>
                Try loading it again
              </Button>
            </div>
          ) : null}
          {assist.state === "ready" ? <p className="text-sm text-ink-3">Framing only. Joint angles and speeds are never shown live.</p> : null}
        </Card>
      </aside>
    </div>
  );
}

export default function LiveCamera() {
  return <WithBowler what="record">{(b) => <LiveCameraFor bowler={b} />}</WithBowler>;
}
