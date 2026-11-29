import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Circle, Flag, Square, Trash2, Volume2, VolumeX } from "lucide-react";
import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import { Button, Card, Disclosure, IconButton, LinkButton, Segmented, Select, Switch, Tag, cx } from "../../../ui";
import { href } from "../../../app/router";
import { ApiError, api, batchJobResult, errorMessage, uploadJobResult, type UploadViewHint } from "../../../lib/api";
import { useHealth } from "../../../lib/queries";
import type { BowlerSummary } from "../../../lib/types";
import { CLIP_STEPS, PITCH_OPTIONS, VIEW_HINT_OPTIONS, bowlerPitch, formatBytes, formatClock } from "../shared/constants";
import { CameraPicker, CameraStart } from "../shared/CameraControls";
import { chime, unlockAudio } from "../shared/chime";
import { FailurePanel, JobStatus, UploadProgress } from "../shared/JobStatus";
import { WithBowler } from "../shared/NeedBowler";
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
  | { kind: "error"; message: string; hint: string | null; code: string | null };

const LIGHT: Record<Light, { word: string; dot: string; ring: string }> = {
  standby: { word: "Standby", dot: "bg-ink-3", ring: "border-line-3" },
  ready: { word: "Ready", dot: "bg-positive", ring: "border-positive" },
  captured: { word: "Captured", dot: "bg-ink-1", ring: "border-ink-1" },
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
  const [pitchM, setPitchM] = useState(bowlerPitch(bowler));
  // The bowler comes from "Who is bowling?" on the page; their pitch length becomes the default.
  const pitchDefault = bowlerPitch(bowler);
  useEffect(() => setPitchM(pitchDefault), [bowler.id, pitchDefault]);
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
            bowler.id,
            { video: take.blob, marks: take.marks.map((t_s) => ({ t_s })), view_hint: view === "unknown" ? null : view, pitch_length_m: pitchM, label: "Live ball" },
            onProgress,
            ctrl.signal
          )
        : await api.uploads.clip(
            bowler.id,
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
      else setSubmit({ kind: "error", message: err instanceof ApiError ? err.message : errorMessage(err), hint: err instanceof ApiError ? err.hint : null, code: err instanceof ApiError ? err.code : null });
    } finally {
      abort.current = null;
    }
  };

  const aspect = cam.settings?.width && cam.settings?.height ? cam.settings.width / cam.settings.height : 16 / 9;
  const canRecord = recorderSupported();
  const box = framing?.box;
  const lightInfo = LIGHT[light];
  const chip = "tabular rounded-full bg-surface-1 px-2.5 py-1 font-mono text-[12px] text-ink-1";

  const stage = !live ? (
    <CameraStart
      status={cam.status}
      failure={cam.failure}
      onStart={startCamera}
      secondary={!!take}
      title="Frame the shot, then record"
      body="The camera stays on this device. The framing check only looks at whether the bowler fills the frame. Numbers come from the full analysis."
    />
  ) : (
    <div className="relative mx-auto w-full overflow-hidden rounded-sheet bg-video" style={{ aspectRatio: String(aspect), maxHeight: "72dvh" }}>
      <video ref={setVideoEl} autoPlay muted playsInline className="absolute inset-0 h-full w-full object-contain" aria-label="Live camera" />
      {/* Everything drawn over the camera picture uses the stage tokens. */}
      <div data-theme="stage" className="pointer-events-none absolute inset-0">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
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
              stroke={ready ? "var(--positive)" : "var(--ink-1)"}
              strokeWidth={ready ? 2 : 1.5}
              strokeDasharray={ready ? undefined : "6 4"}
              vectorEffect="non-scaling-stroke"
              rx={1}
            />
          ) : null}
        </svg>
        {/* Status light, top centre */}
        <div className="absolute left-1/2 top-3 -translate-x-1/2" role="status" aria-live="polite">
          <div className={cx("flex items-center gap-2 rounded-full border bg-surface-1 px-3.5 py-1.5", lightInfo.ring)}>
            <span className={cx("h-2.5 w-2.5 rounded-full", lightInfo.dot, light === "ready" && "motion-safe:animate-pulse")} aria-hidden />
            <span className="text-label text-ink-1">{lightInfo.word}</span>
          </div>
        </div>
        <div className="absolute left-3 top-3 flex flex-col items-start gap-1.5 max-sm:top-14">
          {fps ? <span className={chip}>{fps} FPS</span> : null}
          {recorder.recording ? (
            <span className={cx(chip, "flex items-center gap-1.5")}>
              <span className="h-2 w-2 rounded-full bg-ink-1 motion-safe:animate-pulse" aria-hidden /> {formatClock(clock)}
              {recorder.bytes ? ` · ${formatBytes(recorder.bytes)} of ${maxUploadMb} MB` : ""}
            </span>
          ) : null}
        </div>
        {framing?.present ? <span className={cx(chip, "absolute right-3 top-3 max-sm:top-14")}>Fills {Math.round(framing.fill * 100)}%</span> : null}
        <div className="absolute inset-x-3 bottom-3 flex flex-col items-center gap-2">
          {roll !== null ? (
            <div className="flex items-center gap-2 rounded-full bg-surface-1 px-3 py-1" aria-label={`Tilt ${roll.toFixed(1)} degrees`}>
              <div className="relative h-1 w-24 rounded-full bg-line-3">
                <span
                  className={cx("absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full", Math.abs(roll) <= LEVEL_OK_DEG ? "bg-positive" : "bg-ink-1")}
                  style={{ left: `${50 + Math.max(-50, Math.min(50, roll * 5))}%` }}
                />
              </div>
              <span className="tabular text-caption text-ink-1">{Math.abs(roll) <= LEVEL_OK_DEG ? "Level" : `${roll > 0 ? "Tilted right" : "Tilted left"} ${Math.abs(roll).toFixed(1)}°`}</span>
            </div>
          ) : null}
          {assist.state === "ready" ? <p className="rounded-full bg-surface-1 px-3 py-1 text-sm text-ink-1">{framingHint(framing)}</p> : null}
        </div>
      </div>
    </div>
  );

  const recordBar = live && !take ? (
    <div className="flex flex-wrap items-center justify-center gap-4">
      {recorder.recording ? (
        <>
          {recMode === "handsfree" ? (
            <Button variant="secondary" size="lg" icon={<Flag size={16} strokeWidth={1.5} />} onClick={() => addMark(recorder.elapsed())}>
              Mark a ball
            </Button>
          ) : null}
          <button
            type="button"
            onClick={() => void stopRecording()}
            className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-ink-1 bg-surface-2 transition-transform duration-fast ease-std active:scale-95"
            aria-label="Stop recording"
          >
            <Square size={20} strokeWidth={0} className="fill-ink-1" aria-hidden />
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
          className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-ink-1 bg-surface-2 transition-transform duration-fast ease-std active:scale-95 disabled:opacity-40"
          aria-label={recMode === "single" ? "Record a clip" : "Start hands-free recording"}
        >
          <Circle size={44} strokeWidth={0} className="fill-ink-1" aria-hidden />
        </button>
      )}
    </div>
  ) : null;

  const handsfreeTake = !!take && take.kind === "handsfree" && take.marks.length > 0;
  const canEdit = submit.kind === "idle" || submit.kind === "error";

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4">
        {stage}
        {recordBar}
        {live && !canRecord ? <p className="text-center text-sm text-ink-2">This browser cannot record video. The framing check still works; film with the camera app and upload the clip.</p> : null}
        {live && fps !== null && fps < 50 ? (
          <p className="mx-auto max-w-[72ch] text-center text-sm text-ink-3">
            Browsers record at the camera's normal rate, here about {fps} fps. For slow motion, film with your phone's camera app and upload the clip.
          </p>
        ) : null}

        {take ? (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-title text-ink-1">{handsfreeTake ? `${take.marks.length} ${take.marks.length === 1 ? "ball" : "balls"} marked` : "Clip recorded"}</h3>
                <p className="tabular text-sm text-ink-3">
                  {formatClock(take.durationS)} long, {formatBytes(take.blob.size)}, for {bowler.name}
                </p>
                {take.reason === "limit" ? (
                  <p className="mt-1 text-sm text-ink-2">
                    The recording stopped on its own because it was close to the {maxUploadMb} MB upload limit. Send this part, then record again for the rest of the spell.
                  </p>
                ) : null}
                {take.reason === "camera" ? <p className="mt-1 text-sm text-ink-2">The camera stopped, so the recording ended. What was recorded before that is kept here.</p> : null}
              </div>
              {canEdit ? <IconButton aria-label="Discard this recording" icon={<Trash2 size={16} strokeWidth={1.5} />} onClick={discard} /> : null}
            </div>
            <video src={take.url} controls playsInline className="aspect-video w-full rounded-control bg-video object-contain" aria-label="Recorded clip" />
            {take.kind === "handsfree" ? (
              take.marks.length ? (
                <div>
                  <p className="text-sm text-ink-3">Each mark becomes a ball: the studio cuts 3 s before to 1.5 s after it.</p>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {take.marks.map((t, i) => (
                      <li key={`${t}-${i}`}>
                        <Tag onRemove={canEdit ? () => setTake({ ...take, marks: take.marks.filter((_, j) => j !== i) }) : undefined} removeLabel={`Remove ball ${i + 1}`}>
                          <span className="tabular">
                            Ball {i + 1} at {formatClock(t)}
                          </span>
                        </Tag>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-base text-ink-2">No balls were marked. It will be sent as one clip, or you can record again.</p>
              )
            ) : null}
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={send}>
                  {handsfreeTake ? `Analyse ${take.marks.length} ${take.marks.length === 1 ? "ball" : "balls"}` : "Analyse this clip"}
                </Button>
                <Button variant="ghost" onClick={discard}>
                  Record again
                </Button>
              </div>
            ) : null}
            {submit.kind === "error" ? <FailurePanel title="The upload did not go through" message={submit.message} hint={submit.hint} code={submit.code} /> : null}
            {submit.kind === "uploading" ? <UploadProgress inset progress={submit.progress} steps={handsfreeTake ? undefined : CLIP_STEPS} onCancel={() => abort.current?.abort()} /> : null}
            {submit.kind === "job" ? (
              <JobStatus inset jobId={submit.jobId} steps={submit.handsfree ? undefined : CLIP_STEPS} uploaded onRetry={() => setSubmit({ kind: "idle" })}>
                {(job) => {
                  if (!submit.handsfree) {
                    const r = uploadJobResult(job);
                    const did = r?.delivery_id ?? job.delivery_ids[0];
                    return did ? (
                      <AfterAnalysis deliveryId={did} probedMeta={r?.probed_meta ?? null} warnings={r?.warnings ?? []} onAnother={discard} />
                    ) : (
                      <p className="text-base text-ink-2">{job.message}</p>
                    );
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
                        <FailurePanel key={f.label} title={f.label} message={typeof f.error === "string" ? f.error : f.error.message} hint={typeof f.error === "string" ? null : f.error.hint} code={typeof f.error === "string" ? null : f.error.code} />
                      ))}
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                        {job.session_id ? (
                          <LinkButton variant="primary" href={href.session(job.session_id)} iconAfter={<ArrowRight size={16} strokeWidth={1.5} />}>
                            Open the session
                          </LinkButton>
                        ) : null}
                        <button type="button" onClick={discard} className="min-h-target text-base text-ink-2 underline decoration-line-3 underline-offset-4 hover:text-ink-1 hover:decoration-ink-1">
                          Record more
                        </button>
                      </div>
                    </div>
                  );
                }}
              </JobStatus>
            ) : null}
          </Card>
        ) : null}
      </div>

      <aside aria-label="Live camera settings">
        <Card className="space-y-5">
          <div className="space-y-2">
            <Segmented<RecMode>
              label="Recording"
              block
              value={recMode}
              onChange={setRecMode}
              options={[
                { value: "single", label: "One ball", disabled: recorder.recording || !!take },
                { value: "handsfree", label: "Hands-free", disabled: recorder.recording || !!take },
              ]}
            />
            <p className="text-sm text-ink-3">
              {recMode === "single" ? "Tap to record one ball, tap again to stop." : "Keeps recording through the spell. Each ball is marked with a chime and cut out after you stop."}
            </p>
          </div>
          {recMode === "handsfree" ? (
            <div className="space-y-2">
              <Segmented<Trigger>
                label="Ball trigger"
                block
                size="sm"
                value={trigger}
                onChange={setTrigger}
                options={[
                  { value: "motion", label: "Movement" },
                  { value: "pose", label: "Arm over", disabled: assist.state !== "ready" },
                ]}
              />
              <p className="text-sm text-ink-3">
                {trigger === "motion" ? "Marks a ball when there is a burst of movement inside the dashed box. Frame the crease in the middle." : "Marks a ball when a wrist goes above the head and then moves fast."}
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
                      <div className="h-1 overflow-hidden rounded-full bg-surface-4" aria-hidden>
                        <div className="h-full rounded-full bg-ink-1 transition-[width] duration-fast ease-std" style={{ width: `${Math.min(100, (motion / 40) * 100)}%` }} />
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
          <Select label="Camera view" value={view} onChange={(e) => setView(e.target.value as UploadViewHint)} options={VIEW_HINT_OPTIONS} />
          <Disclosure label="More settings" contentClassName="space-y-4 pl-0 pt-3">
            <CameraPicker devices={cam.devices} deviceId={cam.deviceId} onChange={cam.switchTo} disabled={recorder.recording} />
            <Select label="Pitch length" value={String(pitchM)} onChange={(e) => setPitchM(Number(e.target.value))} options={PITCH_OPTIONS} />
            <Switch
              checked={!muted}
              onChange={(on) => {
                unlockAudio();
                setMuted(!on);
              }}
              label={
                <span className="inline-flex items-center gap-1.5">
                  {muted ? <VolumeX size={14} strokeWidth={1.5} aria-hidden /> : <Volume2 size={14} strokeWidth={1.5} aria-hidden />} Chimes
                </span>
              }
              description="A sound when the framing is ready and when a ball is captured."
            />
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
              label="Framing check"
              description={`Runs a small pose model in this browser. Its files download from ${POSE_HOSTS} when the camera starts; no video is sent anywhere.`}
            />
          </Disclosure>
          {assist.state === "loading" ? <p className="text-sm text-ink-3">Loading the framing check.</p> : null}
          {assist.state === "failed" ? (
            <div className="space-y-2">
              <p className="text-sm text-ink-2">The framing check could not load, so the status light and the arm-over trigger are off. Recording and the movement trigger still work.</p>
              <p className="text-sm text-ink-3">{assist.error}</p>
              <Button size="sm" variant="secondary" onClick={() => setAssistTry((n) => n + 1)}>
                Try loading it again
              </Button>
            </div>
          ) : null}
          {assist.state === "ready" ? <p className="text-sm text-ink-3">The camera view checks framing only. Angles and speeds come from the full analysis.</p> : null}
          {live ? (
            <Button variant="ghost" block disabled={recorder.recording} onClick={cam.stop}>
              Turn the camera off
            </Button>
          ) : null}
        </Card>
      </aside>
    </div>
  );
}

export default function LiveCamera() {
  return <WithBowler what="record">{(b) => <LiveCameraFor bowler={b} />}</WithBowler>;
}
