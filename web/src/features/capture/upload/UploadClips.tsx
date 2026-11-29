import { useCallback, useEffect, useRef, useState } from "react";
import { FileVideo, Play, X } from "lucide-react";
import { Button, Card, IconButton, Input, NumberStepper, ProgressBar, Select, Switch, Tag, cx, toast } from "../../../ui";
import { href } from "../../../app/router";
import { ApiError, api, errorMessage, uploadJobResult, type UploadViewHint } from "../../../lib/api";
import { useCurrentBowler } from "../../../lib/bowler";
import type { BowlerSummary, Job } from "../../../lib/types";
import { CLIP_STEPS, PITCH_OPTIONS, VIEW_HINT_OPTIONS, bowlerPitch, fileStem, formatBytes } from "../shared/constants";
import { DropZone } from "../shared/DropZone";
import { FailurePanel, JobStatus } from "../shared/JobStatus";
import { BowlerSelect, WithBowler } from "../shared/NeedBowler";
import { AfterAnalysis } from "./AfterAnalysis";
import { probeContainerTiming, type ContainerTiming } from "./mp4probe";
import { TrimControl, type Trim } from "./TrimControl";

type Phase =
  | { kind: "draft" }
  | { kind: "queued" }
  | { kind: "uploading"; progress: number }
  | { kind: "job"; jobId: string; settled: Job["status"] | null }
  | { kind: "error"; message: string; hint: string | null };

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

function phaseTag(p: Phase) {
  switch (p.kind) {
    case "draft":
      return <Tag>Ready to analyse</Tag>;
    case "queued":
      return <Tag tone="info">Waiting to upload</Tag>;
    case "uploading":
      return <Tag tone="info">Uploading</Tag>;
    case "job":
      return p.settled === "done" ? (
        <Tag tone="positive">Done</Tag>
      ) : p.settled === "failed" ? (
        <Tag tone="negative">Stopped</Tag>
      ) : p.settled === "cancelled" ? (
        <Tag>Cancelled</Tag>
      ) : (
        <Tag tone="info">Analysing</Tag>
      );
    case "error":
      return <Tag tone="negative">Upload failed</Tag>;
  }
}

function ClipCard({
  clip,
  update,
  onStart,
  onCancelUpload,
  onRemove,
}: {
  clip: Clip;
  update: (patch: Partial<Clip>) => void;
  onStart: () => void;
  onCancelUpload: () => void;
  onRemove: () => void;
}) {
  const { bowlers } = useCurrentBowler();
  const editable = clip.phase.kind === "draft" || clip.phase.kind === "error";
  const canTrim = !!clip.timing && !!clip.duration && clip.duration > 1;
  const settled = (job: Job) => update({ phase: { kind: "job", jobId: job.id, settled: job.status } });
  const toDraft = () => update({ phase: { kind: "draft" } });

  return (
    <Card as="li" className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <FileVideo size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg text-ink-1" title={clip.file.name}>
            {clip.file.name}
          </p>
          <p className="tabular text-sm text-ink-3">
            {formatBytes(clip.file.size)}
            {clip.duration ? ` · ${clip.duration.toFixed(1)} s` : ""}
            {clip.timing ? ` · file plays at ${Math.round(clip.timing.fps)} fps` : ""}
          </p>
        </div>
        {phaseTag(clip.phase)}
        {clip.phase.kind !== "uploading" && clip.phase.kind !== "queued" && !(clip.phase.kind === "job" && clip.phase.settled === null) ? (
          <IconButton aria-label={`Remove ${clip.file.name}`} icon={<X size={16} strokeWidth={1.75} />} onClick={onRemove} />
        ) : null}
      </div>

      {editable ? (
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
              <p className="text-sm text-ink-3">Trimming needs an MP4 or MOV file. The whole clip is analysed.</p>
            )}
          </div>
          <div className="grid content-start gap-4 sm:grid-cols-2">
            <BowlerSelect
              value={clip.bowlerId}
              onChange={(bowlerId) => update({ bowlerId, pitchM: bowlerPitch(bowlers.find((b) => b.id === bowlerId)) })}
            />
            <Input label="Label" value={clip.label} maxLength={200} onChange={(e) => update({ label: e.target.value })} />
            <Select label="Camera view" value={clip.view} onChange={(e) => update({ view: e.target.value as UploadViewHint })} options={VIEW_HINT_OPTIONS} />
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
                hint="Leave empty to read it from the file. If slow motion was saved as a normal video, type the real rate, for example 240. Slow-motion files are detected and you can confirm the rate after the analysis."
              />
            </div>
          </div>
        </div>
      ) : null}

      {clip.phase.kind === "error" ? <FailurePanel title="The upload did not go through" message={clip.phase.message} hint={clip.phase.hint} /> : null}

      {editable ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" icon={<Play size={16} strokeWidth={1.75} />} disabled={!clip.label.trim() || clip.probing} onClick={onStart}>
            {clip.phase.kind === "error" ? "Try again" : "Analyse this clip"}
          </Button>
          {clip.probing ? <span className="text-sm text-ink-3">Reading the file</span> : null}
        </div>
      ) : null}

      {clip.phase.kind === "queued" ? <p className="text-sm text-ink-3">Waiting for the clip ahead to finish uploading.</p> : null}

      {clip.phase.kind === "uploading" ? (
        <div className="space-y-2" aria-live="polite">
          <div className="flex items-baseline justify-between">
            <p className="text-lg text-ink-1">Uploading</p>
            <p className="tabular text-sm text-ink-3">{Math.round(clip.phase.progress * 100)}%</p>
          </div>
          <ProgressBar value={clip.phase.progress} label={`Upload progress ${Math.round(clip.phase.progress * 100)}%`} />
          <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.75} />} onClick={onCancelUpload}>
            Cancel
          </Button>
        </div>
      ) : null}

      {clip.phase.kind === "job" ? (
        <JobStatus jobId={clip.phase.jobId} steps={CLIP_STEPS} onSettled={settled} onRetry={toDraft}>
          {(job) => {
            const r = uploadJobResult(job);
            const did = r?.delivery_id ?? job.delivery_ids[0];
            return did ? (
              <AfterAnalysis deliveryId={did} probedMeta={r?.probed_meta ?? null} warnings={r?.warnings ?? []} />
            ) : (
              <p className="text-base text-ink-2">{job.message}</p>
            );
          }}
        </JobStatus>
      ) : null}
    </Card>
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
        else update(next.id, { phase: { kind: "error", message: err instanceof ApiError ? err.message : errorMessage(err), hint: err instanceof ApiError ? err.hint : null } });
      });
  }, [clips, update]);

  const start = (id: string) => update(id, { phase: { kind: "queued" } });
  const remove = (id: string) =>
    setClips((cs) => {
      const c = cs.find((x) => x.id === id);
      if (c) URL.revokeObjectURL(c.url);
      return cs.filter((x) => x.id !== id);
    });

  const drafts = clips.filter((c) => (c.phase.kind === "draft" || c.phase.kind === "error") && c.label.trim() && !c.probing);
  const finished = clips.filter((c) => c.phase.kind === "job" && c.phase.settled !== null);
  /** A clip is waiting, uploading or being analysed: the top button stays off until it settles. */
  const busy = clips.some((c) => c.phase.kind === "queued" || c.phase.kind === "uploading" || (c.phase.kind === "job" && c.phase.settled === null));

  return (
    <div className="space-y-6">
      <DropZone
        multiple
        compact={clips.length > 0}
        onFiles={add}
        onRejected={(names) => toast({ title: "Only video files can be analysed", description: names.join(", "), tone: "error" })}
        title={clips.length ? "Add more clips" : "Drop your clips here"}
        body={
          <>
            One ball per clip works best: the last two strides to the follow-through. MP4, MOV or WebM.{" "}
            <a className="text-accent-line hover:underline" href={href.filmGuide()}>
              How to film
            </a>
          </>
        }
        buttonLabel="Choose clips"
      />

      {clips.length ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-base text-ink-2">
              <span className="tabular">{clips.length}</span> {clips.length === 1 ? "clip" : "clips"}
            </p>
            {finished.length ? (
              <Button variant="ghost" onClick={() => finished.forEach((c) => remove(c.id))}>
                Clear finished
              </Button>
            ) : null}
            <Button
              variant="primary"
              loading={busy}
              disabled={drafts.length === 0}
              onClick={() => {
                if (!busy) drafts.forEach((c) => start(c.id));
              }}
            >
              {busy ? "Analysing" : drafts.length > 1 ? `Analyse all ${drafts.length}` : "Analyse"}
            </Button>
          </div>
          <ul className={cx("space-y-4")}>
            {clips.map((c) => (
              <ClipCard
                key={c.id}
                clip={c}
                update={(patch) => update(c.id, patch)}
                onStart={() => start(c.id)}
                onCancelUpload={() => aborts.current.get(c.id)?.abort()}
                onRemove={() => remove(c.id)}
              />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export function UploadClips() {
  return <WithBowler what="upload a clip">{(bowler) => <UploadClipsFor bowler={bowler} />}</WithBowler>;
}
