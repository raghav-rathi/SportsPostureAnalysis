import { formatInterval, formatMetric, oneSidedOf } from "../../lib/format";
import { useUnits } from "../../lib/prefs";
import { clamp } from "../../lib/stats";
import { cx } from "../cx";
import { Tooltip } from "../overlay/Tooltip";

export interface IntervalBarReference {
  lo: number;
  hi: number;
  /** "Elite male, n=20 (Worthington 2013a)" */
  cohort: string;
  source?: string;
  n?: number | null;
}

export interface IntervalBarProps {
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  unit: string;
  /** Display range; also the physical bounds the interval is clamped to (e.g. [0, 180] for a knee angle). */
  domain: [number, number];
  reference?: IntervalBarReference | null;
  /** Force a one-sided reading: "at most X" draws from the domain floor to X, "at least X" from X to the ceiling, with no point tick. */
  oneSided?: "upper" | "lower" | null;
  /** Backend one-sided report (MetricEstimate.bound and bound_value); drawn like `oneSided`. */
  bound?: "upper" | "lower" | null;
  bound_value?: number | null;
  /** Accessible label prefix, usually the metric name. */
  label?: string;
  className?: string;
}

/**
 * Track, optional reference band (source and n on hover), measured interval capsule, then the point tick.
 * Bounds outside the domain are clamped and drawn with a flat end so the clamp is visible.
 */
export function IntervalBar({ value, ci_low, ci_high, unit, domain, reference, oneSided = null, bound = null, bound_value = null, label, className }: IntervalBarProps) {
  const units = useUnits();
  const [d0, d1] = domain[0] <= domain[1] ? domain : [domain[1], domain[0]];
  const span = d1 - d0 || 1;
  const pct = (v: number) => ((clamp(v, d0, d1) - d0) / span) * 100;
  const input = { value, ci_low, ci_high, unit, oneSided, bound, bound_value };
  const os = oneSidedOf(input);
  const hasHi = ci_high !== null && Number.isFinite(ci_high);
  const hasLo = ci_low !== null && Number.isFinite(ci_low);
  const valid = os !== null || (hasLo && hasHi);

  const lo = os ? (os.side === "upper" ? d0 : os.limit) : hasLo && hasHi ? Math.min(ci_low!, ci_high!) : d0;
  const hi = os ? (os.side === "upper" ? os.limit : d1) : hasLo && hasHi ? Math.max(ci_low!, ci_high!) : d0;
  const openLo = os?.side === "upper";
  const openHi = os?.side === "lower";
  const clippedLo = !openLo && lo < d0;
  const clippedHi = !openHi && hi > d1;

  const sentence = os ? formatInterval(input, units) : formatMetric(input, units)?.sentence;
  const aria = valid ? `${label ? `${label}: ` : ""}${sentence ?? ""}${reference ? `. Reference ${reference.cohort}` : ""}` : `${label ?? "Value"}: no interval`;

  return (
    <div role="img" aria-label={aria} className={cx("relative h-6 w-full min-w-[96px]", className)}>
      <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-surface-4" />
      {reference ? (
        <Tooltip
          content={
            <span>
              Reference: {reference.cohort}
              {reference.n ? `, n=${reference.n}` : ""}
              {reference.source ? <span className="mt-0.5 block text-ink-3">{reference.source}</span> : null}
            </span>
          }
        >
          <span
            tabIndex={0}
            aria-label={`Reference band ${reference.cohort}`}
            className="absolute top-1/2 h-3 -translate-y-1/2 rounded-[3px] border border-dashed border-ink-3/60 bg-ink-3/15"
            style={{ left: `${pct(reference.lo)}%`, width: `${Math.max(0.5, pct(reference.hi) - pct(reference.lo))}%` }}
          />
        </Tooltip>
      ) : null}
      {valid ? (
        <span
          aria-hidden="true"
          className={cx(
            "absolute top-1/2 h-2.5 -translate-y-1/2 border border-accent-line/70 bg-accent-line/35",
            clippedLo || openLo ? "rounded-l-none" : "rounded-l-full",
            clippedHi || openHi ? "rounded-r-none" : "rounded-r-full",
            os && "border-dashed bg-accent-line/15"
          )}
          style={{ left: `${pct(lo)}%`, width: `${Math.max(1, pct(hi) - pct(lo))}%` }}
        />
      ) : null}
      {valid && !os && value !== null && Number.isFinite(value) ? (
        <span
          aria-hidden="true"
          className="absolute top-1/2 h-4 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink-1"
          style={{ left: `${pct(value)}%` }}
        />
      ) : null}
    </div>
  );
}
