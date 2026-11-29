import { formatInterval, formatMetric, oneSidedOf } from "../../lib/format";
import type { VerdictStatus } from "../../lib/types";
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
  /** The backend verdict: the likely-range bar is green only for Strong (spec 3.5). */
  status?: VerdictStatus | null;
  className?: string;
}

/**
 * Spec 3.5: a 2 px track, the published range as a hatched band (source and n on hover), the likely range
 * as a 6 px ink bar, then the value as a tick. Bounds outside the domain are clamped with a flat end.
 */
export function IntervalBar({ value, ci_low, ci_high, unit, domain, reference, oneSided = null, bound = null, bound_value = null, label, status, className }: IntervalBarProps) {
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
      <div className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full bg-line-1" />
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
            className="bg-hatch absolute top-1/2 h-3.5 -translate-y-1/2 rounded-[2px] border border-dashed border-line-2"
            style={{ left: `${pct(reference.lo)}%`, width: `${Math.max(0.5, pct(reference.hi) - pct(reference.lo))}%` }}
          />
        </Tooltip>
      ) : null}
      {valid ? (
        <span
          aria-hidden="true"
          className={cx(
            "absolute top-1/2 h-1.5 -translate-y-1/2",
            status === "strong" ? "bg-positive" : "bg-ink-1",
            clippedLo || openLo ? "rounded-l-none" : "rounded-l-full",
            clippedHi || openHi ? "rounded-r-none" : "rounded-r-full",
            os && "opacity-40"
          )}
          style={{ left: `${pct(lo)}%`, width: `${Math.max(1, pct(hi) - pct(lo))}%` }}
        />
      ) : null}
      {valid && !os && value !== null && Number.isFinite(value) ? (
        <span
          aria-hidden="true"
          className="absolute top-1/2 h-4 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink-1 ring-2 ring-surface-2"
          style={{ left: `${pct(value)}%` }}
        />
      ) : null}
    </div>
  );
}
