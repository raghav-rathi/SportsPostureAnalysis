import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, RotateCcw, X } from "lucide-react";
import { Button, Spinner, Terminal, Triangle, cx, type TerminalLine } from "../../../ui";
import { useCancelJob, useJob } from "../../../lib/queries";
import { errorMessage } from "../../../lib/api";
import type { Job } from "../../../lib/types";
import { stageLabel } from "./constants";
import { ENGINE_ERROR_CODE, ENGINE_PLAIN, EngineFailure, SetupDetails, linkClass } from "./engine";
import { href } from "../../../app/router";

const FINISHED = ["done", "failed", "cancelled"];
/** A terminal inside a card is a flat well, so there is never a card inside a card. */
const INSET = "!bg-surface-1 !shadow-none";

function useElapsed(since: string | undefined, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  const start = since ? Date.parse(since) : NaN;
  return Number.isFinite(start) ? Math.max(0, Math.round((now - start) / 1000)) : 0;
}

const elapsedText = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`);
const pctText = (p: number) => `${Math.round(Math.max(0, Math.min(1, p)) * 100)}%`;

/**
 * Plain failure note: the server's message and what to do, never a code. Ink on paper; the icon and the words carry it.
 * When `code` says the engine is missing, the plain engine sentence replaces the server's technical wording.
 */
export function FailurePanel({ title, message, hint, code, onRetry, retryLabel = "Try again" }: { title?: string; message: string; hint?: string | null; code?: string | null; onRetry?: () => void; retryLabel?: string }) {
  const engine = code === ENGINE_ERROR_CODE;
  return (
    <div role="alert" className="rounded-control border border-line-2 bg-surface-2 p-4">
      <div className="flex items-start gap-3">
        <AlertTriangle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-1" aria-hidden />
        <div className="min-w-0 flex-1">
          {title ? <p className="text-base font-medium text-ink-1">{title}</p> : null}
          {engine ? (
            <div className={title ? "mt-0.5" : undefined}>
              <EngineFailure message={message} hint={hint} />
            </div>
          ) : (
            <>
              <p className={cx("text-base", title ? "mt-0.5 text-ink-2" : "text-ink-1")}>{message}</p>
              {hint ? <p className="mt-1 text-sm text-ink-3">{hint}</p> : null}
            </>
          )}
          {onRetry && !engine ? (
            <Button className="mt-3" size="sm" variant="secondary" icon={<RotateCcw size={14} strokeWidth={1.5} />} onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The stages a job has been seen in, in order, so jobs without a fixed step list still read as a log. */
function useStageHistory(job: Job | undefined): string[] {
  const seen = useRef<string[]>([]);
  if (job && job.stage && job.status !== "queued" && seen.current[seen.current.length - 1] !== job.stage && !seen.current.includes(job.stage)) {
    seen.current = [...seen.current, job.stage];
  }
  return seen.current;
}

function jobLines(job: Job, steps: readonly string[] | undefined, history: string[], meta: string, uploaded: boolean): TerminalLine[] {
  const lines: TerminalLine[] = uploaded ? [{ id: "uploaded", text: "Uploaded", state: "done" }] : [];
  const failText =
    job.status === "cancelled"
      ? "Cancelled. Nothing was saved from this run."
      : job.error?.code === ENGINE_ERROR_CODE
        ? "No analysis engine is connected"
        : job.error?.message ?? job.message ?? "The analysis stopped.";
  if (job.status === "queued") {
    lines.push({ id: "queued", text: "Waiting in the queue", state: "running", meta });
    (steps ?? []).forEach((s) => lines.push({ id: s, text: stageLabel(s), state: "pending" }));
    return lines;
  }
  const order = steps && steps.includes(job.stage) ? [...steps] : steps && job.status === "done" ? [...steps] : history.length ? history : [job.stage];
  const idx = job.status === "done" ? order.length : Math.max(0, order.indexOf(job.stage));
  order.forEach((s, i) => {
    if (i < idx) lines.push({ id: s, text: stageLabel(s), state: "done" });
    else if (i === idx) {
      if (job.status === "failed" || job.status === "cancelled") lines.push({ id: s, text: failText, state: "failed" });
      else lines.push({ id: s, text: stageLabel(s), state: "running", meta });
    } else if (job.status !== "failed" && job.status !== "cancelled") lines.push({ id: s, text: stageLabel(s), state: "pending" });
  });
  return lines;
}

export interface JobStatusProps {
  jobId: string;
  /** Ordered stage keys, shown as the terminal's lines (optional; otherwise the stages seen so far). */
  steps?: readonly string[];
  /** Starts the log with a done "Uploaded" line, continuing from `UploadProgress`. */
  uploaded?: boolean;
  /** Inside a card: the log sits as a flat grey well instead of a second card. */
  inset?: boolean;
  onSettled?: (job: Job) => void;
  onRetry?: () => void;
  /** Rendered under the log when the job is done. */
  children?: (job: Job) => ReactNode;
  className?: string;
}

/**
 * Follows a 202 job (`GET /api/jobs/{id}` every second) as a terminal panel: one line per stage, the triangle
 * while it runs, a green check when done, and the failed line in the server's plain words with what to do.
 */
export function JobStatus({ jobId, steps, uploaded = false, inset = false, onSettled, onRetry, children, className }: JobStatusProps) {
  const q = useJob(jobId);
  const cancel = useCancelJob();
  const job = q.data;
  const running = !!job && !FINISHED.includes(job.status);
  const elapsed = useElapsed(job?.created_at, running);
  const history = useStageHistory(job);
  const settledRef = useRef<string | null>(null);

  useEffect(() => {
    if (job && FINISHED.includes(job.status) && settledRef.current !== job.status) {
      settledRef.current = job.status;
      onSettled?.(job);
    }
  }, [job, onSettled]);

  if (q.error && !job) {
    return <FailurePanel title="Lost track of this analysis" message={errorMessage(q.error)} onRetry={() => q.refetch()} retryLabel="Check again" />;
  }
  if (!job) {
    return (
      <div className={cx("flex items-center gap-2 text-sm text-ink-3", className)}>
        <Spinner size={14} label="Waiting for the studio" /> Waiting for the studio
      </div>
    );
  }

  const cancelling = job.message.startsWith("Cancelling") || cancel.isPending;
  const lines = jobLines(job, steps, history, `${pctText(job.progress)} · ${elapsedText(elapsed)}`, uploaded);
  const stopped = job.status === "failed" || job.status === "cancelled";
  const showMessage = running && job.message && job.message !== stageLabel(job.stage);

  return (
    <div className={cx("space-y-3", className)}>
      <Terminal lines={lines} title="Analysis" label="Analysis progress" className={inset ? INSET : undefined} />
      {showMessage ? <p className="text-sm text-ink-3">{job.message}</p> : null}
      {running ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.5} />} loading={cancel.isPending} disabled={cancelling} onClick={() => cancel.mutate(job.id)}>
            {cancelling ? "Cancelling after this step" : "Cancel"}
          </Button>
          {cancel.error ? <span className="text-sm text-ink-1">{errorMessage(cancel.error)}</span> : null}
        </div>
      ) : null}
      {stopped ? (
        <div className="space-y-3" role={job.status === "failed" ? "alert" : undefined}>
          {job.status === "failed" && job.error?.code === ENGINE_ERROR_CODE ? (
            <EngineFailure message={job.error.message} hint={job.error.hint} />
          ) : (
            <>
              {job.status === "failed" ? (
                <p className="text-base text-ink-2">{job.error?.hint ?? "Try again. If it stops at the same step, film the ball again with the whole action in frame."}</p>
              ) : null}
              {onRetry ? (
                <Button size="sm" variant="secondary" icon={<RotateCcw size={14} strokeWidth={1.5} />} onClick={onRetry}>
                  {job.status === "cancelled" ? "Start again" : "Try again"}
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {job.status === "done" && children ? <div>{children(job)}</div> : null}
    </div>
  );
}

/** The log before the job exists: the upload line with its percentage, then the steps still to come. */
export function UploadProgress({ progress, steps, onCancel, label = "Uploading", inset = false }: { progress: number; steps?: readonly string[]; onCancel: () => void; label?: string; inset?: boolean }) {
  const lines: TerminalLine[] = [
    { id: "upload", text: label, state: "running", meta: pctText(progress) },
    ...(steps ?? []).map((s): TerminalLine => ({ id: s, text: stageLabel(s), state: "pending" })),
  ];
  return (
    <div className="space-y-3">
      <Terminal lines={lines} title="Analysis" label="Upload progress" className={inset ? INSET : undefined} />
      <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.5} />} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

export type RowState = "running" | "done" | "failed" | "pending";

/** One compact log line for a clip in a list of several: marker, name, what is happening, and an action. */
export function StatusRow({ state, name, status, meta, action, children }: { state: RowState; name: ReactNode; status: ReactNode; meta?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex h-5 w-3.5 shrink-0 items-center justify-center" aria-hidden="true">
          {state === "running" ? (
            <Triangle size={9} direction="right" className="animate-[spa-blink_1.2s_ease-in-out_infinite]" />
          ) : state === "done" ? (
            <Check size={14} strokeWidth={2} className="text-positive" />
          ) : state === "failed" ? (
            <X size={14} strokeWidth={2} className="text-ink-1" />
          ) : (
            <span className="h-1 w-1 rounded-full bg-ink-4" />
          )}
        </span>
        <span className="min-w-0 max-w-[40%] truncate text-base text-ink-1 max-sm:max-w-[calc(100%-2rem)]">{name}</span>
        <span className={cx("min-w-0 flex-1 text-sm max-sm:basis-full max-sm:pl-[26px]", state === "failed" ? "text-ink-1" : "text-ink-3")}>{status}</span>
        {meta !== undefined ? <span className="tabular shrink-0 font-mono text-[13px] text-ink-3">{meta}</span> : null}
        {action ? <span className="flex shrink-0 items-center gap-2">{action}</span> : null}
      </div>
      {children ? <div className="mt-3 pl-[26px]">{children}</div> : null}
    </div>
  );
}

/** A job as one compact row (several clips at once). The done row offers the review; details open on request. */
export function JobRow({ jobId, name, steps, onSettled, onRetry, done }: { jobId: string; name: ReactNode; steps?: readonly string[]; onSettled?: (job: Job) => void; onRetry?: () => void; done: (job: Job) => { action: ReactNode; detail?: ReactNode } }) {
  const q = useJob(jobId);
  const job = q.data;
  const settledRef = useRef<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (job && FINISHED.includes(job.status) && settledRef.current !== job.status) {
      settledRef.current = job.status;
      onSettled?.(job);
    }
  }, [job, onSettled]);

  if (!job) {
    return <StatusRow state={q.error ? "failed" : "pending"} name={name} status={q.error ? errorMessage(q.error) : "Waiting for the studio"} />;
  }
  if (job.status === "done") {
    const d = done(job);
    return (
      <StatusRow
        state="done"
        name={name}
        status="Analysed"
        action={
          <>
            {d.detail ? (
              <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                {open ? "Hide details" : "Details"}
              </Button>
            ) : null}
            {d.action}
          </>
        }
      >
        {open ? d.detail : null}
      </StatusRow>
    );
  }
  if (job.status === "failed" || job.status === "cancelled") {
    const engine = job.status === "failed" && job.error?.code === ENGINE_ERROR_CODE;
    return (
      <StatusRow
        state="failed"
        name={name}
        status={
          job.status === "cancelled" ? (
            "Cancelled. Nothing was saved."
          ) : engine ? (
            ENGINE_PLAIN
          ) : (
            <>
              {job.error?.message ?? job.message}
              {job.error?.hint ? <span className="block text-ink-3">{job.error.hint}</span> : null}
            </>
          )
        }
        action={
          engine ? (
            <a className={cx("text-sm", linkClass)} href={href.settings("engine")}>
              How to connect an engine
            </a>
          ) : onRetry ? (
            <Button size="sm" variant="ghost" icon={<RotateCcw size={14} strokeWidth={1.5} />} onClick={onRetry}>
              Try again
            </Button>
          ) : undefined
        }
      >
        {engine ? <SetupDetails lines={[job.error?.message, job.error?.hint].filter((s): s is string => !!s)} /> : null}
      </StatusRow>
    );
  }
  const n = steps ? steps.indexOf(job.stage) : -1;
  return (
    <StatusRow
      state="running"
      name={name}
      status={job.status === "queued" ? "Waiting in the queue" : `${stageLabel(job.stage)}${n >= 0 && steps ? `, step ${n + 1} of ${steps.length}` : ""}`}
      meta={pctText(job.progress)}
    />
  );
}
