import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cx } from "./cx";

export type TagTone = "neutral" | "accent" | "info" | "positive" | "warning" | "negative" | "sample";

const TONE: Record<TagTone, string> = {
  neutral: "border-line-2 bg-surface-3 text-ink-2",
  accent: "border-accent-line/40 bg-accent-soft text-accent-line",
  info: "border-info/40 bg-info/10 text-info",
  positive: "border-positive/40 bg-positive/10 text-positive",
  warning: "border-warning/40 bg-warning/10 text-warning",
  negative: "border-negative/40 bg-negative/10 text-negative",
  sample: "border-dashed border-line-3 bg-transparent text-ink-2",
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

/** Small chip for tags, filters and labels such as "Sample". */
export function Tag({ children, tone = "neutral", icon, onRemove, removeLabel, className }: TagProps) {
  return (
    <span className={cx("inline-flex h-6 items-center gap-1 rounded-chip border px-2 text-caption", TONE[tone], onRemove && "pr-0.5", className)}>
      {icon}
      {children}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel ?? "Remove"}
          className="relative ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-[4px] hover:bg-surface-4 coarse:after:absolute coarse:after:-inset-3 coarse:after:content-['']"
        >
          <X size={12} strokeWidth={2} />
        </button>
      ) : null}
    </span>
  );
}
