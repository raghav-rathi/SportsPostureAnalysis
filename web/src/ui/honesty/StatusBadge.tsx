import { Check, CircleDot, CircleHelp, Crosshair, EyeOff, Ruler, Triangle, type LucideIcon } from "lucide-react";
import type { VerdictStatus } from "../../lib/types";
import { cx } from "../cx";
import { Tooltip } from "../overlay/Tooltip";

interface StatusStyle {
  /** The short word on the pill. */
  word: string;
  /** What the word means, shown on hover and focus when the backend gave no reason. */
  meaning: string;
  icon: LucideIcon;
  className: string;
}

/**
 * The status pills (spec 3.5): icon plus word plus ring, never colour alone. Only Strong is green; the
 * other words are told apart by the icon, the ring and the fill.
 */
export const STATUS_STYLE: Record<VerdictStatus, StatusStyle> = {
  strong: { word: "Strong", meaning: "The whole likely range is on the strong side of the published range.", icon: Check, className: "border-positive/35 text-positive" },
  on_track: { word: "On track", meaning: "The likely range sits inside the published range.", icon: CircleDot, className: "border-line-1 text-ink-1" },
  watch: { word: "Watch", meaning: "The likely range sits just outside the published range.", icon: Triangle, className: "border-ink-1 text-ink-1" },
  focus: { word: "Focus", meaning: "The whole likely range is well outside the published range.", icon: Crosshair, className: "border-ink-1 bg-ink-1 text-accent-ink" },
  no_reference: { word: "No reference", meaning: "Measured, but there is no published range to compare it with.", icon: Ruler, className: "border-dashed border-line-2 text-ink-3" },
  uncertain: { word: "Too uncertain", meaning: "Measured, but the likely range is too wide to call from this clip.", icon: CircleHelp, className: "border-dashed border-line-2 text-ink-3" },
  not_visible: { word: "Not measured", meaning: "This clip could not measure it.", icon: EyeOff, className: "border-dashed border-line-2 text-ink-3" },
};

export interface StatusBadgeProps {
  status: VerdictStatus;
  /** The backend's `verdict.reason`; shown on hover and focus. */
  reason?: string | null;
  /** Both sizes are 24 px high; `sm` is tighter for dense rows. */
  size?: "sm" | "md";
  className?: string;
}

/** Shows the backend verdict. The UI never derives a status itself (spec 9.2 of the v6 spec). */
export function StatusBadge({ status, reason, size = "md", className }: StatusBadgeProps) {
  const s = STATUS_STYLE[status];
  const Icon = s.icon;
  const badge = (
    <span
      tabIndex={reason ? 0 : undefined}
      className={cx(
        "inline-flex h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border text-label",
        size === "sm" ? "px-2" : "px-2.5",
        s.className,
        status !== "focus" && "bg-surface-2",
        className
      )}
    >
      <Icon size={12} strokeWidth={2} aria-hidden className="shrink-0" />
      <span className="truncate">{s.word}</span>
    </span>
  );
  return <Tooltip content={reason || s.meaning}>{badge}</Tooltip>;
}
