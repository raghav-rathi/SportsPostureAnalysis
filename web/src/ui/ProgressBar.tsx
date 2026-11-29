import { cx } from "./cx";

export interface ProgressBarProps {
  /** 0 to 1; omit for an indeterminate bar. */
  value?: number | null;
  label: string;
  /** Show the label and percentage above the bar. */
  showLabel?: boolean;
  tone?: "accent" | "warning" | "negative";
  className?: string;
}

const FILL = { accent: "bg-accent-line", warning: "bg-warning", negative: "bg-negative" };

export function ProgressBar({ value, label, showLabel, tone = "accent", className }: ProgressBarProps) {
  const known = typeof value === "number" && Number.isFinite(value);
  const pct = known ? Math.round(Math.min(1, Math.max(0, value)) * 100) : null;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      {showLabel ? (
        <div className="flex justify-between text-sm">
          <span className="text-ink-2">{label}</span>
          {pct !== null ? <span className="tabular text-ink-1">{pct}%</span> : null}
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
        className="relative h-1.5 w-full overflow-hidden rounded-full bg-surface-4"
      >
        {pct !== null ? (
          <div className={cx("h-full rounded-full transition-[width] duration-base ease-std", FILL[tone])} style={{ width: `${pct}%` }} />
        ) : (
          <div className={cx("absolute inset-y-0 w-2/5 rounded-full", FILL[tone])} style={{ animation: "spa-indeterminate 1.2s ease-in-out infinite" }} />
        )}
      </div>
    </div>
  );
}
