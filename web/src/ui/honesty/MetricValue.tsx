import type { ReactNode } from "react";
import type { FilmGuideSection } from "../../app/router";
import { displayUnit, formatMetric, formatNumber, oneSidedOf } from "../../lib/format";
import { useUnits } from "../../lib/prefs";
import type { MetricVerdict, ObservabilityGrade } from "../../lib/types";
import { cx } from "../cx";
import { Refusal } from "./Refusal";
import { StatusBadge } from "./StatusBadge";
import { ViewQuality } from "./ViewQuality";
import { useCountUp } from "./useCountUp";

/** Anything with a value, an interval and a unit: MetricEstimate, a BallCard headline, a baseline row. */
export interface MetricLike {
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  unit: string;
  suppressed?: boolean;
  suppression_reason?: string | null;
  observability?: ObservabilityGrade;
  verdict?: MetricVerdict | null;
  label?: string;
  plain_label?: string;
  /** Backend one-sided report: reads "at least bound_value" or "at most bound_value". */
  bound?: "lower" | "upper" | null;
  bound_value?: number | null;
}

export interface MetricValueProps {
  metric: MetricLike;
  variant?: "hero" | "tile" | "row";
  /** Overrides the metric's plain label. */
  label?: ReactNode;
  /** Force a one-sided reading, e.g. "at most X" for a spread at or below the noise floor (spec 9.4). A metric's own `bound` applies without this. */
  oneSided?: "upper" | "lower" | null;
  /** Show the backend verdict badge when one is present. */
  showStatus?: boolean;
  /** Show the per-metric view quality. */
  showQuality?: boolean;
  /** Hero only: use the one-per-screen display-xl size. */
  xl?: boolean;
  /** Film guide section for the refusal's "How to unlock" link. */
  unlockSection?: FilmGuideSection;
  unlockHint?: string | null;
  /** Count up on first load (hero and tile default true). */
  countUp?: boolean;
  /** Extra content under the value (a seek button, a ChangeBadge). */
  footer?: ReactNode;
  className?: string;
}

const NO_INTERVAL = "No range could be computed for this number, so it is not shown.";

/**
 * Value, unit and interval ("41°, likely 27 to 65°"). The interval is set in ink-2 at subtitle weight,
 * never as grey fine print. Without an interval, or when suppressed, it renders a Refusal instead (spec 9.1).
 */
export function MetricValue({
  metric,
  variant = "tile",
  label,
  oneSided = null,
  showStatus = false,
  showQuality = false,
  xl = false,
  unlockSection,
  unlockHint,
  countUp,
  footer,
  className,
}: MetricValueProps) {
  const units = useUnits();
  const name = label ?? metric.plain_label ?? metric.label;
  const refusedGrade = metric.observability === "refused" || metric.observability === "unmeasurable";
  const input = { ...metric, oneSided };
  const text = metric.suppressed || refusedGrade ? null : formatMetric(input, units);
  const oneSidedText = text !== null && oneSidedOf(input) !== null;
  const progress = useCountUp((countUp ?? variant !== "row") && text !== null && !oneSidedText);

  if (text === null) {
    const reason = metric.suppression_reason || (refusedGrade ? "This view cannot measure it." : NO_INTERVAL);
    return (
      <Refusal
        variant={variant === "row" ? "row" : "block"}
        label={typeof name === "string" ? name : undefined}
        reason={reason}
        unlockHint={unlockHint}
        unlockSection={unlockSection}
        className={className}
      />
    );
  }

  let shownValue = text.value;
  if (progress < 1 && metric.value !== null) {
    const du = displayUnit(metric.unit, units);
    const decimals = text.value.split(".")[1]?.length ?? 0;
    shownValue = formatNumber(du.convert(metric.value) * progress, decimals);
  }
  const valueNode = oneSidedText ? null : (
    <span className="tabular">
      {shownValue}
      {text.unit === "°" || text.unit === "%" ? (
        text.unit
      ) : text.unit ? (
        <span className={variant === "row" ? "" : "ml-1 text-[0.5em] font-semibold tracking-normal text-ink-2"}>{` ${text.unit}`}</span>
      ) : null}
    </span>
  );
  const badges =
    (showStatus && metric.verdict) || (showQuality && metric.observability) ? (
      <span className="flex flex-wrap items-center gap-2">
        {showQuality && metric.observability ? <ViewQuality grade={metric.observability} /> : null}
        {showStatus && metric.verdict ? <StatusBadge status={metric.verdict.status} reason={metric.verdict.reason} size="sm" /> : null}
      </span>
    ) : null;

  if (variant === "row") {
    return (
      <div className={cx("flex min-h-target flex-wrap items-baseline justify-between gap-x-4 gap-y-1", className)} aria-label={`${typeof name === "string" ? `${name}: ` : ""}${text.sentence}`}>
        <span className="text-base text-ink-1" aria-hidden="true">
          {name}
        </span>
        <span className="flex flex-wrap items-baseline justify-end gap-x-2" aria-hidden="true">
          {valueNode ? <span className="text-lg font-semibold text-ink-1">{valueNode}</span> : null}
          <span className={cx("text-ink-2", oneSidedText ? "text-lg font-semibold text-ink-1" : "text-sm")}>{oneSidedText ? capitalise(text.interval) : text.interval}</span>
        </span>
        {badges ? <span className="basis-full">{badges}</span> : null}
        {footer}
      </div>
    );
  }

  const hero = variant === "hero";
  return (
    <div className={cx("flex flex-col", hero ? "gap-1" : "gap-0.5", className)}>
      {name ? <span className={cx(hero ? "text-base text-ink-2" : "text-sm text-ink-3")}>{name}</span> : null}
      <span className="sr-only">{text.sentence}</span>
      <span aria-hidden="true" className={cx("text-ink-1", hero ? (xl ? "text-display-xl" : "text-display") : "text-headline")}>
        {valueNode ?? capitalise(text.interval)}
      </span>
      {!oneSidedText ? (
        <span aria-hidden="true" className={cx("text-ink-2", hero ? "text-lg" : "text-base")}>
          {text.interval}
        </span>
      ) : null}
      {badges ? <span className="mt-1.5">{badges}</span> : null}
      {footer ? <div className="mt-2">{footer}</div> : null}
    </div>
  );
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
