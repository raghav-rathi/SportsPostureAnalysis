import { cx } from "./cx";

export interface ProgressBarProps {
  /** 0 to 1; omit for an indeterminate bar. */
  value?: number | null;
  label: string;
  /** Show the label and percentage above the bar. */
  showLabel?: boolean;
  /** Kept for callers; on paper every tone is ink, the label carries the meaning. */
  tone?: "accent" | "warning" | "negative";
  className?: string;
}

export function ProgressBar({ value, label, showLabel, className }: ProgressBarProps) {
  const known = typeof value === "number" && Number.isFinite(value);
  const pct = known ? Math.round(Math.min(1, Math.max(0, value)) * 100) : null;
  return (
    <div className={cx("flex flex-col gap-2", className)}>
      {showLabel ? (
        <div className="flex justify-between gap-3 text-sm">
          <span className="text-ink-2">{label}</span>
          {pct !== null ? <span className="font-mono text-[12px] tabular text-ink-1">{pct}%</span> : null}
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
        className="relative h-1 w-full overflow-hidden rounded-full bg-surface-4"
      >
        {pct !== null ? (
          <div className="h-full rounded-full bg-accent-line transition-[width] duration-base ease-std" style={{ width: `${pct}%` }} />
        ) : (
          <div className="absolute inset-y-0 w-2/5 rounded-full bg-accent-line" style={{ animation: "spa-indeterminate 1.2s ease-in-out infinite" }} />
        )}
      </div>
    </div>
  );
}
