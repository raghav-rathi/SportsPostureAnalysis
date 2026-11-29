/**
 * One checkpoint's measurement in the same shape everywhere (review step, lesson, plan): the value with its
 * range, the backend's status pill, the plain sentence, and how to film it when it was not measured.
 */
import { ArrowRight } from "lucide-react";
import { href } from "../../app/router";
import { formatMetric } from "../../lib/format";
import { useUnits } from "../../lib/prefs";
import type { GuideUnlock, MetricEstimate, VerdictStatus } from "../../lib/types";
import { StatusBadge, cx } from "../../ui";

export interface CheckpointValueProps {
  /** The checkpoint's measured metric, or null when the ball did not measure it. */
  metric: MetricEstimate | null;
  /** The backend verdict. Never computed here. */
  status: VerdictStatus | null;
  /** The backend's short plain sentence. */
  sentence?: string | null;
  unlock?: GuideUnlock | null;
  size?: "md" | "lg";
  className?: string;
}

export function CheckpointValue({ metric, status, sentence, unlock, size = "lg", className }: CheckpointValueProps) {
  const units = useUnits();
  const text = metric && !metric.suppressed ? formatMetric(metric, units) : null;
  return (
    <div className={cx("flex min-w-0 flex-col gap-2", className)}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {text ? (
          <>
            <span className={cx("tabular font-book text-ink-1", size === "lg" ? "text-headline" : "text-title")}>{text.primary}</span>
            {text.secondary ? <span className="tabular text-base text-ink-2">{text.secondary}</span> : null}
          </>
        ) : null}
        {status ? <StatusBadge status={status} size="sm" className="self-center" /> : null}
      </div>
      {sentence ? <p className="text-base text-ink-2">{sentence}</p> : null}
      {!text && unlock ? (
        <a
          href={href.filmGuide(unlock.film_guide_section)}
          className="inline-flex min-h-target items-center gap-1 self-start text-base text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1"
        >
          {unlock.text}
          <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
        </a>
      ) : null}
    </div>
  );
}
