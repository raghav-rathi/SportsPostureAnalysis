import { CircleAlert, RotateCw } from "lucide-react";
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
    <div role="alert" className={cx("flex flex-col items-center text-center", compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-14", className)}>
      <div className={cx("flex items-center justify-center rounded-full bg-negative/10 text-negative", compact ? "h-10 w-10" : "h-14 w-14")}>
        <CircleAlert size={compact ? 20 : 24} strokeWidth={1.75} aria-hidden />
      </div>
      <h2 className={cx("text-ink-1", compact ? "text-lg" : "text-title")}>{title}</h2>
      <p className="max-w-[52ch] text-base text-ink-2">{text}</p>
      {onRetry ? (
        <Button variant="secondary" icon={<RotateCw size={16} strokeWidth={1.75} />} onClick={onRetry} loading={retrying} className="mt-2">
          Try again
        </Button>
      ) : null}
    </div>
  );
}
