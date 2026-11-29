import { RotateCw, TriangleAlert } from "lucide-react";
import { errorMessage } from "../lib/api";
import { Button } from "./Button";
import { cx } from "./cx";

export interface ErrorStateProps {
  /** Any thrown value; ApiError messages and hints are shown in plain words. */
  error?: unknown;
  title?: string;
  /** Overrides the message derived from `error`. */
  message?: string;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  className?: string;
}

/** A plain message and a retry button. Never shows raw objects or stack traces. */
export function ErrorState({ error, title = "This did not load", message, onRetry, retrying, compact, className }: ErrorStateProps) {
  const text = message ?? (error !== undefined ? errorMessage(error) : "Something went wrong.");
  return (
    <div role="alert" className={cx("flex flex-col items-center text-center", compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-16", className)}>
      <div className={cx("mb-1 flex items-center justify-center rounded-card bg-surface-2 text-ink-1 shadow-card", compact ? "h-10 w-10" : "h-12 w-12")}>
        <TriangleAlert size={compact ? 18 : 20} strokeWidth={1.5} aria-hidden />
      </div>
      <h2 className={cx("text-ink-1", compact ? "text-lg font-medium" : "text-title")}>{title}</h2>
      <p className="max-w-[52ch] text-base text-ink-3">{text}</p>
      {onRetry ? (
        <Button variant="secondary" icon={<RotateCw size={16} strokeWidth={1.5} />} onClick={onRetry} loading={retrying} className="mt-3">
          Try again
        </Button>
      ) : null}
    </div>
  );
}
