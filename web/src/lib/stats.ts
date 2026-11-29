/**
 * Display-side statistics shared by the honesty primitives. These implement the spec section 9 rules;
 * they never invent a status word (statuses come from the backend `verdict`).
 */
import type { ChangeResult, ChangeVerdict } from "./types";

export interface IntervalLike {
  value: number | null | undefined;
  ci_low: number | null | undefined;
  ci_high: number | null | undefined;
}

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** True when the value and both bounds are finite numbers. */
export function hasInterval(m: IntervalLike | null | undefined): m is { value: number; ci_low: number; ci_high: number } {
  return !!m && finite(m.value) && finite(m.ci_low) && finite(m.ci_high);
}

/** s = half the 95% interval width divided by 1.96 (spec 9.3). */
export function sigmaFromInterval(ci_low: number, ci_high: number): number {
  return Math.abs(ci_high - ci_low) / 2 / 1.96;
}

/**
 * The real-change rule (spec 9.3): changed when |a - b| > 1.96 * sqrt(sa^2 + sb^2).
 * `current` is the newer ball, `previous` the older ball or the baseline. The delta is current minus previous.
 */
export function realChange(current: IntervalLike | null | undefined, previous: IntervalLike | null | undefined): ChangeResult {
  if (!hasInterval(current) || !hasInterval(previous)) {
    return { delta: null, ci_low: null, ci_high: null, verdict: "insufficient" };
  }
  const delta = current.value - previous.value;
  const sa = sigmaFromInterval(current.ci_low, current.ci_high);
  const sb = sigmaFromInterval(previous.ci_low, previous.ci_high);
  const half = 1.96 * Math.sqrt(sa * sa + sb * sb);
  let verdict: ChangeVerdict = "no_change";
  if (Math.abs(delta) > half) verdict = delta > 0 ? "changed_up" : "changed_down";
  return { delta, ci_low: delta - half, ci_high: delta + half, verdict };
}

/** Baseline interval from a mean and its standard error (mean of the last N same-view balls). */
export function baselineInterval(mean: number | null, se: number | null): IntervalLike {
  if (!finite(mean) || !finite(se)) return { value: null, ci_low: null, ci_high: null };
  return { value: mean, ci_low: mean - 1.96 * se, ci_high: mean + 1.96 * se };
}

/** Clamp a number into [lo, hi]; bounds may be omitted. */
export function clamp(v: number, lo = -Infinity, hi = Infinity): number {
  return Math.min(hi, Math.max(lo, v));
}
