/** Notes tab (spec 8.4.5): text notes pinned to frames, voice notes, voice-over lessons, drawings and tags. */
import { useMemo, useState, type FormEvent } from "react";
import { Circle, Mic, Pause, PenLine, Pin, Play, Square, Trash2, Upload, Video } from "lucide-react";
import { api, errorMessage } from "../../../lib/api";
import { formatDateTime } from "../../../lib/format";
import { usePlayback } from "../../../lib/playback";
import { useAddNote, useNotes, usePatchDelivery, useRemoveNote, useUploadVoiceover } from "../../../lib/queries";
import type { CoachNote, ContextTag, DeliveryTypeTag, TelestratorShape } from "../../../lib/types";
import { Button, Checkbox, EmptyState, IconButton, Kbd, ProgressBar, Skeleton, Textarea, Toggle, cx, toast } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";
import { relLabel } from "./model";
import { Block, Note } from "./parts";
import { formatClock, pauseRecording, recordingSupport, resetRecording, resumeRecording, startLessonSoon, startRecording, stopRecording, useRecorder, type RecordingKind } from "./recorder";
import { Copilot } from "./Copilot";

export function NotesTab() {
  return (
    <div className="flex flex-col gap-10">
      <TagsBlock />
      <Recorder />
      <NoteComposer />
      <NotesList />
      <DrawingsList />
      <div className="border-t border-line-1 pt-8">
        <Copilot />
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

const TYPE_TAGS: Array<{ value: DeliveryTypeTag; label: string }> = [
  { value: "stock", label: "Stock" },
  { value: "bouncer", label: "Bouncer" },
  { value: "yorker", label: "Yorker" },
  { value: "slower", label: "Slower" },
  { value: "other", label: "Other" },
];
const CONTEXT_TAGS: Array<{ value: ContextTag; label: string }> = [
  { value: "nets", label: "Nets" },
  { value: "match", label: "Match" },
];

function TagsBlock() {
  const { id, detail, refresh } = useWorkbench();
  const patch = usePatchDelivery(id);
  const tags = detail.tags ?? { delivery_type: null, context: null };
  const update = (next: { delivery_type?: DeliveryTypeTag | null; context?: ContextTag | null }) =>
    patch.mutate(
      { tags: next },
      {
        onSuccess: () => void refresh(),
        onError: (err) => toast({ title: "Could not save the tag", description: errorMessage(err), tone: "error" }),
      }
    );
  return (
    <Block title="Tags">
      <div className="flex flex-col gap-3">
        <div role="group" aria-label="Type of ball" className="flex flex-wrap gap-2">
          {TYPE_TAGS.map((t) => (
            <Toggle
              key={t.value}
              size="sm"
              pressed={tags.delivery_type === t.value}
              onPressedChange={(on) => update({ delivery_type: on ? t.value : null })}
              disabled={patch.isPending}
            >
              {t.label}
            </Toggle>
          ))}
        </div>
        <div role="group" aria-label="Nets or match" className="flex flex-wrap gap-2">
          {CONTEXT_TAGS.map((t) => (
            <Toggle key={t.value} size="sm" pressed={tags.context === t.value} onPressedChange={(on) => update({ context: on ? t.value : null })} disabled={patch.isPending}>
              {t.label}
            </Toggle>
          ))}
        </div>
      </div>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function Recorder() {
  const { id, mode, setMode, detail, events } = useWorkbench();
  const pb = usePlayback();
  const rec = useRecorder();
  const upload = useUploadVoiceover(id);
  const [progress, setProgress] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const lessonBlocked = recordingSupport("lesson");
  const voiceBlocked = recordingSupport("voice");

  const begin = (kind: RecordingKind) => {
    if (kind === "lesson" && mode !== "video" && mode !== "split") {
      setMode("video");
      // Wait for the video stage to mount before capturing it.
      startLessonSoon(400);
      return;
    }
    void startRecording(kind);
  };

  const save = () => {
    if (rec.phase !== "stopped") return;
    setProgress(0);
    upload.mutate(
      {
        media: rec.blob,
        frame_idx: pb.frame,
        duration_s: rec.durationS,
        body: title.trim() || (rec.kind === "lesson" ? "Voice-over lesson" : "Voice note"),
        onProgress: setProgress,
      },
      {
        onSuccess: () => {
          setProgress(null);
          setTitle("");
          resetRecording();
          toast({ title: rec.kind === "lesson" ? "Lesson saved to this ball" : "Voice note saved", tone: "success" });
        },
        onError: (err) => {
          setProgress(null);
          toast({ title: "Could not save the recording", description: errorMessage(err), tone: "error" });
        },
      }
    );
  };

  const live = rec.phase === "recording" || rec.phase === "paused";
  return (
    <Block title="Record">
      {rec.phase === "idle" || rec.phase === "error" ? (
        <>
          <div className="grid grid-cols-1 gap-2 min-[440px]:grid-cols-2">
            <button
              type="button"
              disabled={!!lessonBlocked}
              onClick={() => begin("lesson")}
              className="card-surface flex min-h-target flex-col items-start gap-1 p-3 text-left transition-colors duration-fast ease-std hover:border-line-3 disabled:opacity-50"
            >
              <span className="flex items-center gap-2 text-base font-medium text-ink-1">
                <Video size={16} strokeWidth={1.75} aria-hidden /> Voice-over lesson <Kbd keys="r" />
              </span>
              <span className="text-sm text-ink-3">Records the stage, skeleton and drawings with your voice while you scrub and draw.</span>
            </button>
            <button
              type="button"
              disabled={!!voiceBlocked}
              onClick={() => begin("voice")}
              className="card-surface flex min-h-target flex-col items-start gap-1 p-3 text-left transition-colors duration-fast ease-std hover:border-line-3 disabled:opacity-50"
            >
              <span className="flex items-center gap-2 text-base font-medium text-ink-1">
                <Mic size={16} strokeWidth={1.75} aria-hidden /> Voice note
              </span>
              <span className="text-sm text-ink-3">Your voice only, pinned to the current frame.</span>
            </button>
          </div>
          {lessonBlocked ? <Note>{lessonBlocked}</Note> : null}
          {rec.phase === "error" ? <p className="text-sm text-negative">{rec.message}</p> : null}
        </>
      ) : null}

      {rec.phase === "starting" ? <p className="text-sm text-ink-3">Opening the microphone</p> : null}

      {live ? (
        <div className="flex flex-col gap-3 rounded-card border border-negative/40 bg-negative/5 p-3" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-base text-ink-1">
              <Circle size={12} aria-hidden className={cx("fill-negative text-negative", rec.phase === "recording" && "motion-safe:animate-pulse")} />
              {rec.phase === "recording" ? "Recording" : "Paused"} {rec.kind === "lesson" ? "lesson" : "voice note"}
            </span>
            <span className="tabular font-mono text-lg text-ink-1">{formatClock(rec.elapsedMs)}</span>
          </div>
          {rec.kind === "lesson" ? <Note>Scrub, play and draw on the stage. Everything on the stage is recorded with your voice.</Note> : null}
          <div className="flex flex-wrap gap-2">
            {rec.phase === "recording" ? (
              <Button size="sm" variant="secondary" onClick={pauseRecording} icon={<Pause size={16} strokeWidth={1.75} />}>
                Pause
              </Button>
            ) : (
              <Button size="sm" variant="secondary" onClick={resumeRecording} icon={<Play size={16} strokeWidth={1.75} />}>
                Resume
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={stopRecording} icon={<Square size={16} strokeWidth={1.75} />}>
              Stop
            </Button>
            <Button size="sm" variant="ghost" onClick={resetRecording}>
              Discard
            </Button>
          </div>
        </div>
      ) : null}

      {rec.phase === "stopped" ? (
        <div className="flex flex-col gap-3 rounded-card border border-line-2 bg-surface-2 p-3">
          {rec.kind === "lesson" ? (
            <video src={rec.url} controls playsInline className="w-full rounded-control bg-video" aria-label="Recorded lesson preview" />
          ) : (
            <audio src={rec.url} controls className="w-full" aria-label="Recorded voice note preview" />
          )}
          <p className="tabular text-sm text-ink-3">
            {formatClock(rec.durationS * 1000)} · pinned to {relLabel(detail.telemetry, events, pb.frame)}
          </p>
          <Textarea label="Title (optional)" rows={2} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={rec.kind === "lesson" ? "Voice-over lesson" : "Voice note"} />
          {progress !== null ? <ProgressBar value={progress} label="Uploading" /> : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={save} loading={upload.isPending} icon={<Upload size={16} strokeWidth={1.75} />}>
              Save to this ball
            </Button>
            <Button size="sm" variant="ghost" onClick={resetRecording} disabled={upload.isPending}>
              Discard
            </Button>
          </div>
        </div>
      ) : null}
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function NoteComposer() {
  const { id, detail, events } = useWorkbench();
  const pb = usePlayback();
  const add = useAddNote(id);
  const [body, setBody] = useState("");
  const [pin, setPin] = useState(true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    add.mutate(
      { body: text, tag: "note", frame_idx: pin ? pb.frame : null, timestamp_s: pin ? pb.frameTimeMs(pb.frame) / 1000 : null },
      {
        onSuccess: () => {
          setBody("");
          toast({ title: "Note saved", tone: "success" });
        },
        onError: (err) => toast({ title: "Could not save the note", description: errorMessage(err), tone: "error" }),
      }
    );
  };
  return (
    <Block title="Add a note">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Textarea label="Note" hideLabel rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder="What should the bowler notice here?" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Checkbox checked={pin} onChange={setPin} label={`Pin to ${relLabel(detail.telemetry, events, pb.frame)}`} />
          <Button type="submit" size="sm" variant="secondary" disabled={!body.trim()} loading={add.isPending} icon={<PenLine size={16} strokeWidth={1.75} />}>
            Save note
          </Button>
        </div>
      </form>
    </Block>
  );
}

function NotesList() {
  const { id, detail, events } = useWorkbench();
  const pb = usePlayback();
  const notesQ = useNotes(id);
  const remove = useRemoveNote(id);
  const add = useAddNote(id);
  const notes = useMemo(
    () => [...(notesQ.data ?? detail.notes)].sort((a, b) => (a.frame_idx ?? Infinity) - (b.frame_idx ?? Infinity) || a.created_at.localeCompare(b.created_at)),
    [notesQ.data, detail.notes]
  );
  const media = detail.note_media ?? {};

  const del = (n: CoachNote) =>
    remove.mutate(n.id, {
      onSuccess: () =>
        toast({
          title: "Note deleted",
          action:
            media[n.id] || n.tag === "voiceover"
              ? undefined
              : {
                  label: "Undo",
                  onClick: () =>
                    add.mutate(
                      { body: n.body, tag: n.tag, frame_idx: n.frame_idx, timestamp_s: n.timestamp_s },
                      { onError: (err) => toast({ title: "Could not restore the note", description: errorMessage(err), tone: "error" }) }
                    ),
                },
        }),
      onError: (err) => toast({ title: "Could not delete the note", description: errorMessage(err), tone: "error" }),
    });

  if (notesQ.isLoading && detail.notes.length === 0) return <Skeleton height={64} />;
  return (
    <Block title="Notes" aside={notes.length ? <span className="tabular text-sm text-ink-3">{notes.length}</span> : null}>
      {notes.length === 0 ? (
        <EmptyState compact icon={<PenLine size={20} strokeWidth={1.75} />} title="No notes yet" body="Notes, voice notes and lessons you save appear here, in frame order." />
      ) : (
        <ul className="flex flex-col gap-2">
          {notes.map((n) => {
            const m = media[n.id] ?? (n.media_url ? { url: n.media_url, mime: n.mime ?? "video/webm", duration_s: n.duration_s ?? null, size_bytes: n.size_bytes ?? 0 } : null);
            const src = m ? api.notes.mediaUrl(n.id) : null;
            const isVideo = m ? m.mime.startsWith("video/") : false;
            return (
              <li key={n.id} className="card-surface flex flex-col gap-2 p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap break-words text-base text-ink-1">{n.body}</p>
                    <p className="text-caption text-ink-3">
                      {m ? (isVideo ? "Lesson · " : "Voice note · ") : ""}
                      {m?.duration_s ? `${formatClock(m.duration_s * 1000)} · ` : ""}
                      {formatDateTime(n.created_at)}
                    </p>
                  </div>
                  <IconButton size="sm" aria-label="Delete note" icon={<Trash2 size={14} strokeWidth={1.75} />} onClick={() => del(n)} disabled={remove.isPending} />
                </div>
                {src ? (
                  isVideo ? (
                    <video src={src} controls playsInline preload="metadata" className="w-full rounded-control bg-video" aria-label={`Lesson: ${n.body}`} />
                  ) : (
                    <audio src={src} controls preload="metadata" className="w-full" aria-label={`Voice note: ${n.body}`} />
                  )
                ) : null}
                {n.frame_idx !== null ? (
                  <button
                    type="button"
                    onClick={() => pb.seek(n.frame_idx!)}
                    className="inline-flex min-h-target items-center gap-1.5 self-start rounded-full border border-line-2 px-2.5 text-caption text-ink-2 hover:border-line-3 hover:text-ink-1"
                  >
                    <Pin size={12} strokeWidth={1.75} aria-hidden />
                    {relLabel(detail.telemetry, events, n.frame_idx)}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Note>Notes stay with the ball when it is analysed again.</Note>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

const TOOL_LABEL: Record<TelestratorShape["type"], string> = {
  line: "Line",
  plumb: "Plumb line",
  angle: "Angle",
  circle: "Circle",
  arrow: "Arrow",
  freehand: "Freehand",
  ruler: "Ruler",
  text: "Text",
  spotlight: "Spotlight",
  magnifier: "Magnifier",
};

function DrawingsList() {
  const { detail, events } = useWorkbench();
  const pb = usePlayback();
  const shapes = useMemo(() => [...detail.annotations].sort((a, b) => a.frame - b.frame), [detail.annotations]);
  return (
    <Block title="Drawings">
      {shapes.length === 0 ? (
        <Note>No drawings yet. Use the tools on the stage to draw; each drawing is listed here.</Note>
      ) : (
        <ul className="flex flex-col divide-y divide-line-1">
          {shapes.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => pb.seek(s.frame)} className="flex min-h-target w-full items-center justify-between gap-3 py-2 text-left hover:text-ink-1">
                <span className="text-base text-ink-1">
                  {TOOL_LABEL[s.type] ?? s.type}
                  {s.label ? <span className="text-ink-3"> · {s.label}</span> : null}
                </span>
                <span className="tabular shrink-0 text-caption text-ink-3">{s.pinned_all_frames ? "All frames" : relLabel(detail.telemetry, events, s.frame)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
