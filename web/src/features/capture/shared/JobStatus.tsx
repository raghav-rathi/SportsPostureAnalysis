import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, CircleSlash, RotateCcw, X } from "lucide-react";
import { Button, ProgressBar, Spinner, cx } from "../../../ui";
import { useCancelJob, useJob } from "../../../lib/queries";
import { errorMessage } from "../../../lib/api";
import type { Job } from "../../../lib/types";
import { stageLabel } from "./constants";

const FINISHED = ["done", "failed", "cancelled"];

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

/** Plain failure panel: the server's message and its hint, never a code. */
export function FailurePanel({ title, message, hint, onRetry, retryLabel = "Try again" }: { title?: string; message: string; hint?: string | null; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div role="alert" className="rounded-control border border-negative/40 bg-negative/10 p-4">
      <div className="flex items-start gap-3">
        <AlertTriangle size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-negative" aria-hidden />
        <div className="min-w-0 flex-1">
          {title ? <p className="text-base font-semibold text-ink-1">{title}</p> : null}
          <p className={cx("text-base text-ink-1", title && "mt-0.5 text-ink-2")}>{message}</p>
          {hint ? <p className="mt-1 text-sm text-ink-2">{hint}</p> : null}
          {onRetry ? (
            <Button className="mt-3" size="sm" variant="secondary" icon={<RotateCcw size={14} strokeWidth={1.75} />} onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export interface JobStatusProps {
  jobId: string;
  /** Ordered stage keys to show as a step list (optional). */
  steps?: readonly string[];
  onSettled?: (job: Job) => void;
  onRetry?: () => void;
  /** Rendered when the job is done. */
  children?: (job: Job) => ReactNode;
  className?: string;
}

/**
 * Follows a 202 job (`GET /api/jobs/{id}` every second): stage name, progress, the server's plain message,
 * a working Cancel, and the error message plus hint on failure.
 */
export function JobStatus({ jobId, steps, onSettled, onRetry, children, className }: JobStatusProps) {
  const q = useJob(jobId);
  const cancel = useCancelJob();
  const job = q.data;
  const running = !!job && !FINISHED.includes(job.status);
  const elapsed = useElapsed(job?.created_at, running);
  const settledRef = useRef<string | null>(null);

  useEffect(() => {
    if (job && FINISHED.includes(job.status) && settledRef.current !== job.status) {
      settledRef.current = job.status;
      onSettled?.(job);
    }
  }, [job, onSettled]);

  if (q.error && !job) {
    return <FailurePanel title="Lost track of this job" message={errorMessage(q.error)} onRetry={() => q.refetch()} retryLabel="Check again" />;
  }
  if (!job) {
    return (
      <div className={cx("flex items-center gap-2 text-sm text-ink-3", className)}>
        <Spinner size={14} label="Waiting for the job" /> Waiting for the studio
      </div>
    );
  }

  if (job.status === "failed") {
    return (
      <div className={className}>
        <FailurePanel
          title="The analysis stopped"
          message={job.error?.message ?? job.message ?? "The job failed."}
          hint={job.error?.hint}
          onRetry={onRetry}
        />
      </div>
    );
  }
  if (job.status === "cancelled") {
    return (
      <div className={cx("flex flex-wrap items-center gap-3 rounded-control border border-line-2 bg-surface-3 p-3", className)}>
        <CircleSlash size={16} strokeWidth={1.75} className="text-ink-3" aria-hidden />
        <p className="flex-1 text-base text-ink-2">Cancelled. Nothing was saved from this run.</p>
        {onRetry ? (
          <Button size="sm" variant="secondary" icon={<RotateCcw size={14} strokeWidth={1.75} />} onClick={onRetry}>
            Start again
          </Button>
        ) : null}
      </div>
    );
  }
  if (job.status === "done") return <div className={className}>{children ? children(job) : null}</div>;

  const pct = Math.round(Math.max(0, Math.min(1, job.progress)) * 100);
  const stageIdx = steps ? steps.indexOf(job.stage) : -1;
  const cancelling = job.message.startsWith("Cancelling") || cancel.isPending;
  return (
    <div className={cx("space-y-3", className)} aria-live="polite">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-lg text-ink-1">{job.status === "queued" ? "Waiting in the queue" : stageLabel(job.stage)}</p>
        <p className="tabular text-sm text-ink-3">
          {pct}% · {elapsedText(elapsed)}
        </p>
      </div>
      <ProgressBar value={job.progress} label={`Analysis progress, ${pct}%`} />
      <p className="text-sm text-ink-2">{job.message}</p>
      {steps && steps.length ? (
        <ol className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Steps">
          {steps.map((s, i) => {
            const state = stageIdx < 0 ? "todo" : i < stageIdx ? "done" : i === stageIdx ? "now" : "todo";
            return (
              <li key={s} className={cx("flex items-center gap-1.5 text-caption", state === "now" ? "text-ink-1" : state === "done" ? "text-ink-2" : "text-ink-4")}>
                {state === "done" ? (
                  <Check size={12} strokeWidth={2} className="text-positive" aria-hidden />
                ) : state === "now" ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-line-3" aria-hidden />
                )}
                {stageLabel(s)}
                <span className="sr-only">{state === "done" ? " (done)" : state === "now" ? " (in progress)" : ""}</span>
              </li>
            );
          })}
        </ol>
      ) : null}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          icon={<X size={14} strokeWidth={1.75} />}
          loading={cancel.isPending}
          disabled={cancelling}
          onClick={() => cancel.mutate(job.id)}
        >
          {cancelling ? "Cancelling after this step" : "Cancel"}
        </Button>
        {cancel.error ? <span className="text-sm text-negative">{errorMessage(cancel.error)}</span> : null}
      </div>
    </div>
  );
}
