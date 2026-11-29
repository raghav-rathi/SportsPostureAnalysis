import { ArrowDownRight, ArrowUpRight, Equal, CircleHelp } from "lucide-react";
import { formatDelta } from "../../lib/format";
import { useUnits } from "../../lib/prefs";
import { realChange, type IntervalLike } from "../../lib/stats";
import type { ChangeResult } from "../../lib/types";
import { cx } from "../cx";
import { Tooltip } from "../overlay/Tooltip";

export interface ChangeBadgeProps {
  /** The newer measurement (this ball, or the retest). */
  current?: IntervalLike | null;
  /** The older measurement or the baseline mean with its 95% interval. */
  previous?: IntervalLike | null;
  unit: string;
  /** A server-computed change (compare, baseline, plan retest). When given it is shown as is. */
  change?: ChangeResult | null;
  size?: "sm" | "md";
  className?: string;
}

export const CHANGE_RULE =
  "Changed only when the difference is larger than both measurements' uncertainty combined (1.96 times the square root of the summed variances).";

/**
 * "Changed: up 6°" or "No detectable change", decided by the real-change rule (spec 9.3).
 * Direction is neutral: a change is not good or bad by itself.
 */
export function ChangeBadge({ current, previous, unit, change, size = "md", className }: ChangeBadgeProps) {
  const units = useUnits();
  const result = change ?? realChange(current, previous);
  const changed = result.verdict === "changed_up" || result.verdict === "changed_down";
  const Icon = result.verdict === "changed_up" ? ArrowUpRight : result.verdict === "changed_down" ? ArrowDownRight : result.verdict === "no_change" ? Equal : CircleHelp;
  const text =
    changed && result.delta !== null
      ? `Changed: ${formatDelta(result.delta, unit, units)}`
      : result.verdict === "no_change"
        ? "No detectable change"
        : "Not enough data to compare";

  return (
    <Tooltip content={CHANGE_RULE}>
      <span
        tabIndex={0}
        className={cx(
          "inline-flex items-center gap-1.5 rounded-full border font-medium",
          size === "sm" ? "h-6 px-2 text-caption" : "h-7 px-2.5 text-sm",
          changed ? "border-line-3 bg-surface-3 text-ink-1" : "border-line-2 text-ink-3",
          className
        )}
      >
        <Icon size={size === "sm" ? 13 : 14} strokeWidth={2} aria-hidden />
        {text}
      </span>
    </Tooltip>
  );
}
