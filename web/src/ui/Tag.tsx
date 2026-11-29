import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cx } from "./cx";

export type TagTone = "neutral" | "accent" | "info" | "positive" | "warning" | "negative" | "sample";

/** Paper tags are ink on a ring; only `positive` is green (spec 3.1). Meaning comes from the word. */
const TONE: Record<TagTone, string> = {
  neutral: "border-line-1 text-ink-2",
  accent: "border-ink-1 text-ink-1",
  info: "border-line-2 text-ink-1",
  positive: "border-positive/35 text-positive",
  warning: "border-ink-1 text-ink-1",
  negative: "border-ink-1 bg-ink-1 text-accent-ink",
  sample: "border-dashed border-line-2 text-ink-3",
};

export interface TagProps {
  children: ReactNode;
  tone?: TagTone;
  icon?: ReactNode;
  /** Shows a remove button with this accessible label ("Remove tag yorker"). */
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
}

/** Mono pill for tags, filters and labels such as "Sample". */
export function Tag({ children, tone = "neutral", icon, onRemove, removeLabel, className }: TagProps) {
  return (
    <span
      className={cx(
        "inline-flex h-6 max-w-full items-center gap-1 whitespace-nowrap rounded-full border bg-surface-2 px-2.5 text-label",
        TONE[tone],
        onRemove && "pr-0.5",
        className
      )}
    >
      {icon}
      {children}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel ?? "Remove"}
          className="relative ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-surface-4 coarse:after:absolute coarse:after:-inset-3 coarse:after:content-['']"
        >
          <X size={12} strokeWidth={1.5} />
        </button>
      ) : null}
    </span>
  );
}
