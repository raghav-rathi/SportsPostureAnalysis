import { useCallback, useEffect, useRef, useState } from "react";
import { FileVideo, Play, X } from "lucide-react";
import { Button, Card, Disclosure, IconButton, Input, LinkButton, NumberStepper, Select, Switch, toast } from "../../../ui";
import { href } from "../../../app/router";
import { ApiError, api, errorMessage, uploadJobResult, type UploadViewHint } from "../../../lib/api";
import { useCurrentBowler } from "../../../lib/bowler";
import type { BowlerSummary, Job } from "../../../lib/types";
import { CLIP_STEPS, PITCH_OPTIONS, VIEW_HINT_OPTIONS, bowlerPitch, fileStem, formatBytes } from "../shared/constants";
import { DropZone } from "../shared/DropZone";
import { FailurePanel, JobRow, JobStatus, StatusRow, UploadProgress } from "../shared/JobStatus";
import { BowlerSelect, WithBowler } from "../shared/NeedBowler";
import { AfterAnalysis } from "./AfterAnalysis";
import { probeContainerTiming, type ContainerTiming } from "./mp4probe";
import { TrimControl, type Trim } from "./TrimControl";

type Phase =
  | { kind: "draft" }
  | { kind: "queued" }
  | { kind: "uploading"; progress: number }
  | { kind: "job"; jobId: string; settled: Job["status"] | null }
  | { kind: "error"; message: string; hint: string | null; code: string | null };

interface Clip {
  id: string;
  file: File;
  url: string;
  bowlerId: string;
  label: string;
  view: UploadViewHint;
  fps: number | null;
  pitchM: number;
  trimOn: boolean;
  trim: Trim;
  duration: number | null;
  timing: ContainerTiming | null;
  probing: boolean;
  phase: Phase;
}

let seq = 0;

const isEditable = (c: Clip) => c.phase.kind === "draft" || c.phase.kind === "error";

function doneResult(job: Job) {
  const r = uploadJobResult(job);
  return { r, deliveryId: r?.delivery_id ?? job.delivery_ids[0] ?? null };
}

function ClipMeta({ clip }: { clip: Clip }) {
  return (
    <p className="tabular text-sm text-ink-3">
      {formatBytes(clip.file.size)}
      {clip.duration ? ` · ${clip.duration.toFixed(1)} s` : ""}
      {clip.timing ? ` · file plays at ${Math.round(clip.timing.fps)} fps` : ""}
    </p>
  );
}

/** A clip waiting to be sent: preview and trim on the left, the few settings that matter on the right. */
function ClipEditor({ clip, update, onStart, onRemove, primary }: { clip: Clip; update: (patch: Partial<Clip>) => void; onStart: () => void; onRemove: () => void; primary: boolean }) {
  const { bowlers } = useCurrentBowler();
  const canTrim = !!clip.timing && !!clip.duration && clip.duration > 1;
  return (
    <Card as="li" className="space-y-5">
      <div className="flex items-start gap-3">
        <FileVideo size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-medium text-ink-1" title={clip.file.name}>
            {clip.file.name}
          </p>
          <ClipMeta clip={clip} />
        </div>
        <IconButton aria-label={`Remove ${clip.file.name}`} icon={<X size={16} strokeWidth={1.5} />} onClick={onRemove} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="min-w-0 space-y-3">
          {clip.trimOn && canTrim && clip.duration ? (
            <TrimControl url={clip.url} duration={clip.duration} fps={clip.timing?.fps ?? null} value={clip.trim} onChange={(trim) => update({ trim })} />
          ) : (
            <video src={clip.url} controls muted playsInline preload="metadata" className="aspect-video w-full rounded-control bg-video object-contain" aria-label={`Preview of ${clip.file.name}`} />
          )}
          {canTrim ? (
            <Switch checked={clip.trimOn} onChange={(trimOn) => update({ trimOn })} label="Trim the clip" description="Analyse only part of a longer clip." />
          ) : clip.probing ? null : (
            <p className="text-sm text-ink-3">This file cannot be trimmed here, so the whole clip is analysed.</p>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Label" value={clip.label} maxLength={200} onChange={(e) => update({ label: e.target.value })} />
            <Select label="Camera view" value={clip.view} onChange={(e) => update({ view: e.target.value as UploadViewHint })} options={VIEW_HINT_OPTIONS} />
          </div>
          <Disclosure label="Clip settings" contentClassName="pl-0">
            <div className="grid gap-4 sm:grid-cols-2">
              {bowlers.length > 1 ? (
                <BowlerSelect value={clip.bowlerId} onChange={(bowlerId) => update({ bowlerId, pitchM: bowlerPitch(bowlers.find((b) => b.id === bowlerId)) })} />
              ) : null}
              <Select label="Pitch length" value={String(clip.pitchM)} onChange={(e) => update({ pitchM: Number(e.target.value) })} options={PITCH_OPTIONS} />
              <div className="sm:col-span-2">
                <NumberStepper
                  label="Capture rate (fps)"
                  value={clip.fps}
                  onChange={(fps) => update({ fps })}
                  allowEmpty
                  min={1}
                  max={1000}
                  step={30}
                  unit="fps"
                  hint="Leave empty to read it from the file. If slow motion was saved as a normal video, type the real rate, for example 240."
                />
              </div>
            </div>
          </Disclosure>
        </div>
      </div>

      {clip.phase.kind === "error" ? <FailurePanel title="The upload did not go through" message={clip.phase.message} hint={clip.phase.hint} code={clip.phase.code} /> : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant={primary ? "primary" : "secondary"} icon={<Play size={16} strokeWidth={1.5} />} disabled={!clip.label.trim() || clip.probing} onClick={onStart}>
          {clip.phase.kind === "error" ? "Try again" : "Analyse this clip"}
        </Button>
        {clip.probing ? <span className="text-sm text-ink-3">Reading the file</span> : null}
      </div>
    </Card>
  );
}

/** One clip on its own: the full terminal, then the result with "Open the review". */
function ClipProgress({ clip, onSettled, onRetry, onCancel, onRemove }: { clip: Clip; onSettled: (job: Job) => void; onRetry: () => void; onCancel: () => void; onRemove: () => void }) {
  const p = clip.phase;
  const settled = p.kind === "job" && p.settled !== null;
  return (
    <Card className="space-y-4">
      <div className="flex items-start gap-3">
        <FileVideo size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-medium text-ink-1" title={clip.file.name}>
            {clip.label || clip.file.name}
          </p>
          <ClipMeta clip={clip} />
        </div>
        {settled ? <IconButton aria-label={`Remove ${clip.file.name}`} icon={<X size={16} strokeWidth={1.5} />} onClick={onRemove} /> : null}
      </div>
      {p.kind === "queued" ? <p className="text-sm text-ink-3">Waiting for the clip ahead to finish uploading.</p> : null}
      {p.kind === "uploading" ? <UploadProgress inset progress={p.progress} steps={CLIP_STEPS} onCancel={onCancel} /> : null}
      {p.kind === "job" ? (
        <JobStatus inset jobId={p.jobId} steps={CLIP_STEPS} uploaded onSettled={onSettled} onRetry={onRetry}>
          {(job) => {
            const { r, deliveryId } = doneResult(job);
            return deliveryId ? (
              <AfterAnalysis deliveryId={deliveryId} probedMeta={r?.probed_meta ?? null} warnings={r?.warnings ?? []} onAnother={onRemove} />
            ) : (
              <p className="text-base text-ink-2">{job.message}</p>
            );
          }}
        </JobStatus>
      ) : null}
    </Card>
  );
}

/** One compact row per clip when several are on the go. */
function ClipRow({ clip, onSettled, onRetry, onCancel }: { clip: Clip; onSettled: (job: Job) => void; onRetry: () => void; onCancel: () => void }) {
  const p = clip.phase;
  const name = clip.label || clip.file.name;
  if (p.kind === "queued") return <StatusRow state="pending" name={name} status="Waiting for the clip ahead to upload" />;
  if (p.kind === "uploading")
    return (
      <StatusRow
        state="running"
        name={name}
        status="Uploading"
        meta={`${Math.round(p.progress * 100)}%`}
        action={
          <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.5} />} onClick={onCancel}>
            Cancel
          </Button>
        }
      />
    );
  if (p.kind !== "job") return null;
  return (
    <JobRow
      jobId={p.jobId}
      name={name}
      steps={CLIP_STEPS}
      onSettled={onSettled}
      onRetry={onRetry}
      done={(job) => {
        const { r, deliveryId } = doneResult(job);
        return deliveryId
          ? {
              action: (
                <LinkButton size="sm" variant="secondary" href={href.ball(deliveryId)}>
                  Open the review
                </LinkButton>
              ),
              detail: <AfterAnalysis deliveryId={deliveryId} probedMeta={r?.probed_meta ?? null} warnings={r?.warnings ?? []} detailOnly />,
            }
          : { action: null };
      }}
    />
  );
}

function UploadClipsFor({ bowler }: { bowler: BowlerSummary }) {
  const [clips, setClips] = useState<Clip[]>([]);
  const aborts = useRef(new Map<string, AbortController>());
  const clipsRef = useRef(clips);
  clipsRef.current = clips;

  const update = useCallback((id: string, patch: Partial<Clip>) => setClips((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c))), []);

  useEffect(
    () => () => {
      aborts.current.forEach((a) => a.abort());
      clipsRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    },
    []
  );

  const add = (files: File[]) => {
    const pitchM = bowlerPitch(bowler);
    const fresh: Clip[] = files.map((file) => ({
      id: `clip${++seq}`,
      file,
      url: URL.createObjectURL(file),
      bowlerId: bowler.id,
      label: fileStem(file.name),
      view: "unknown",
      fps: null,
      pitchM,
      trimOn: false,
      trim: { start: 0, end: 0 },
      duration: null,
      timing: null,
      probing: true,
      phase: { kind: "draft" },
    }));
    setClips((cs) => [...cs, ...fresh]);
    for (const c of fresh) {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.onloadedmetadata = () => {
        if (Number.isFinite(v.duration)) update(c.id, { duration: v.duration, trim: { start: 0, end: v.duration } });
        v.removeAttribute("src");
        v.load();
      };
      v.src = c.url;
      probeContainerTiming(c.file).then((timing) => update(c.id, { timing, probing: false }));
    }
  };

  // Upload one file at a time (the server queues the analysis jobs anyway); polling runs in parallel.
  useEffect(() => {
    // The abort map is the in-flight guard: it updates synchronously, so a re-run never starts a second upload.
    if (aborts.current.size > 0) return;
    const next = clips.find((c) => c.phase.kind === "queued");
    if (!next) return;
    const ctrl = new AbortController();
    aborts.current.set(next.id, ctrl);
    update(next.id, { phase: { kind: "uploading", progress: 0 } });
    const fps = next.timing?.fps ?? null;
    const trimmed = next.trimOn && fps && next.duration;
    const startFrame = trimmed ? Math.max(0, Math.round(next.trim.start * fps)) : null;
    const endFrame = trimmed && next.trim.end < (next.duration ?? 0) - 0.05 ? Math.round(next.trim.end * fps) : null;
    api.uploads
      .clip(
        next.bowlerId,
        {
          video: next.file,
          label: next.label.trim(),
          start_frame: startFrame || null,
          end_frame: endFrame,
          capture_fps_override: next.fps,
          pitch_length_m: next.pitchM,
          view_hint: next.view === "unknown" ? null : next.view,
        },
        (progress) => update(next.id, { phase: { kind: "uploading", progress } }),
        ctrl.signal
      )
      .then((res) => {
        aborts.current.delete(next.id);
        update(next.id, { phase: { kind: "job", jobId: res.job_id, settled: null } });
      })
      .catch((err) => {
        aborts.current.delete(next.id);
        if (err instanceof ApiError && err.code === "aborted") update(next.id, { phase: { kind: "draft" } });
        else update(next.id, { phase: { kind: "error", message: err instanceof ApiError ? err.message : errorMessage(err), hint: err instanceof ApiError ? err.hint : null, code: err instanceof ApiError ? err.code : null } });
      });
  }, [clips, update]);

  const start = (id: string) => update(id, { phase: { kind: "queued" } });
  const remove = (id: string) =>
    setClips((cs) => {
      const c = cs.find((x) => x.id === id);
      if (c) URL.revokeObjectURL(c.url);
      return cs.filter((x) => x.id !== id);
    });

  const editors = clips.filter(isEditable);
  const ready = editors.filter((c) => c.label.trim() && !c.probing);
  const started = clips.filter((c) => !isEditable(c));
  const finished = started.filter((c) => c.phase.kind === "job" && c.phase.settled !== null);
  /** A clip is waiting, uploading or being analysed: "Analyse all" waits until it settles. */
  const busy = started.length > finished.length;
  const several = clips.length > 1;
  const handlers = (c: Clip) => ({
    onSettled: (job: Job) => update(c.id, { phase: { kind: "job", jobId: job.id, settled: job.status } }),
    onRetry: () => update(c.id, { phase: { kind: "draft" } }),
    onCancel: () => aborts.current.get(c.id)?.abort(),
  });

  const dropBody = (
    <>
      One ball per clip works best: the last two strides to the follow-through. MP4, MOV or WebM.{" "}
      <a className="text-ink-2 underline decoration-line-3 underline-offset-4 hover:text-ink-1 hover:decoration-ink-1" href={href.filmGuide()}>
        How to film
      </a>
    </>
  );
  const onRejected = (names: string[]) => toast({ title: "Only video files can be analysed", description: names.join(", "), tone: "error" });

  if (!clips.length) return <DropZone multiple onFiles={add} onRejected={onRejected} title="Drop your clips here" body={dropBody} buttonLabel="Choose clips" />;

  return (
    <div className="space-y-6">
      {started.length && several ? (
        <Card flush>
          <div className="flex flex-wrap items-center gap-3 border-b border-line-1 px-4 py-2.5">
            <p className="flex-1 text-label text-ink-3">
              <span className="tabular">{started.length}</span> {started.length === 1 ? "clip" : "clips"} sent
            </p>
            {finished.length ? (
              <Button size="sm" variant="ghost" onClick={() => finished.forEach((c) => remove(c.id))}>
                Clear finished
              </Button>
            ) : null}
          </div>
          <ul className="divide-y divide-line-1 px-4" aria-label="Clips being analysed">
            {started.map((c) => (
              <li key={c.id}>
                <ClipRow clip={c} {...handlers(c)} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {started.length && !several ? <ClipProgress clip={started[0]} {...handlers(started[0])} onRemove={() => remove(started[0].id)} /> : null}

      {editors.length ? (
        <div className="space-y-4">
          {editors.length > 1 ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-base text-ink-2">
                <span className="tabular">{editors.length}</span> clips ready
              </p>
              <Button variant="primary" loading={busy} disabled={ready.length === 0} onClick={() => ready.forEach((c) => start(c.id))}>
                {busy ? "Analysing" : `Analyse all ${ready.length}`}
              </Button>
            </div>
          ) : null}
          <ul className="space-y-4">
            {editors.map((c) => (
              <ClipEditor key={c.id} clip={c} primary={editors.length === 1} update={(patch) => update(c.id, patch)} onStart={() => start(c.id)} onRemove={() => remove(c.id)} />
            ))}
          </ul>
        </div>
      ) : null}

      <DropZone multiple compact onFiles={add} onRejected={onRejected} title="Add more clips" body={dropBody} buttonLabel="Choose clips" />
    </div>
  );
}

export function UploadClips() {
  return <WithBowler what="upload a clip">{(bowler) => <UploadClipsFor bowler={bowler} />}</WithBowler>;
}
