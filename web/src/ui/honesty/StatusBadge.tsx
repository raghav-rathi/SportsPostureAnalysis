import { CircleCheck, CircleDot, CircleHelp, Crosshair, EyeOff, Ruler, TriangleAlert, type LucideIcon } from "lucide-react";
import type { VerdictStatus } from "../../lib/types";
import { cx } from "../cx";
import { Tooltip } from "../overlay/Tooltip";

interface StatusStyle {
  word: string;
  icon: LucideIcon;
  className: string;
}

/** The status ramp (spec 6.1): colour plus icon plus word, never colour alone. */
export const STATUS_STYLE: Record<VerdictStatus, StatusStyle> = {
  strong: { word: "Strong", icon: CircleCheck, className: "text-positive border-positive/35 bg-positive/10" },
  on_track: { word: "On track", icon: CircleDot, className: "text-status-on-track border-status-on-track/35 bg-status-on-track/10" },
  watch: { word: "Watch", icon: TriangleAlert, className: "text-warning border-warning/35 bg-warning/10" },
  focus: { word: "Focus", icon: Crosshair, className: "text-status-focus border-status-focus/35 bg-status-focus/10" },
  no_reference: { word: "Measured, no validated reference", icon: Ruler, className: "text-ink-3 border-line-2 bg-transparent" },
  uncertain: { word: "Too uncertain to call", icon: CircleHelp, className: "text-ink-3 border-line-2 bg-transparent" },
  not_visible: { word: "Not measured", icon: EyeOff, className: "text-ink-4 border-line-1 bg-transparent" },
};

export interface StatusBadgeProps {
  status: VerdictStatus;
  /** The backend's `verdict.reason`; shown on hover and focus. */
  reason?: string | null;
  size?: "sm" | "md";
  className?: string;
}

/** Shows the backend verdict. The UI never derives a status itself (spec 9.2). */
export function StatusBadge({ status, reason, size = "md", className }: StatusBadgeProps) {
  const s = STATUS_STYLE[status];
  const Icon = s.icon;
  const badge = (
    <span
      tabIndex={reason ? 0 : undefined}
      className={cx(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border font-medium",
        size === "sm" ? "h-6 px-2 text-caption" : "h-7 px-2.5 text-sm",
        s.className,
        className
      )}
    >
      <Icon size={size === "sm" ? 13 : 14} strokeWidth={2} aria-hidden className="shrink-0" />
      <span className="truncate">{s.word}</span>
    </span>
  );
  return reason ? <Tooltip content={reason}>{badge}</Tooltip> : badge;
}
