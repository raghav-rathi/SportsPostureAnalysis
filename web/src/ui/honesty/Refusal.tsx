import { ArrowRight, EyeOff } from "lucide-react";
import { href, type FilmGuideSection } from "../../app/router";
import { cx } from "../cx";

export interface RefusalProps {
  /** Plain-words reason the number is not shown (the backend's suppression or refusal reason). */
  reason: string;
  /** What to change next time ("Film side-on at 120 fps or more"). */
  unlockHint?: string | null;
  /** Film guide section the "How to unlock" link opens. */
  unlockSection?: FilmGuideSection;
  /** What is refused, e.g. the metric name, for the row variant. */
  label?: string;
  variant?: "block" | "row" | "inline";
  className?: string;
}

/** Instead of "N/A" or a bare number: the reason plus "How to unlock" (spec 2.3, 6.4). */
export function Refusal({ reason, unlockHint, unlockSection, label, variant = "block", className }: RefusalProps) {
  const link =
    unlockHint || unlockSection ? (
      <a
        href={href.filmGuide(unlockSection)}
        className="inline-flex min-h-target items-center gap-1 text-sm text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1"
      >
        How to unlock
        <ArrowRight size={14} strokeWidth={1.75} aria-hidden />
      </a>
    ) : null;

  if (variant === "inline") {
    return (
      <span className={cx("inline-flex flex-wrap items-center gap-x-2 text-sm text-ink-3", className)}>
        <EyeOff size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
        <span>{reason}</span>
        {link}
      </span>
    );
  }

  return (
    <div
      className={cx(
        "flex items-start gap-3",
        variant === "block" && "rounded-card border border-dashed border-line-2 px-4 py-3",
        className
      )}
    >
      <EyeOff size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-ink-4" />
      <div className="min-w-0 flex-1">
        <p className="text-base text-ink-2">
          {label ? <span className="font-medium text-ink-1">{label}: </span> : null}
          {label ? "not measured. " : null}
          {reason}
        </p>
        {unlockHint ? <p className="mt-0.5 text-sm text-ink-3">{unlockHint}</p> : null}
        {link}
      </div>
    </div>
  );
}
