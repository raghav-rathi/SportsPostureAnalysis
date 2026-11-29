import { Fragment, type ReactNode } from "react";
import { Check } from "lucide-react";
import { cx } from "./cx";

export interface StepItem {
  id: string;
  label: ReactNode;
  done?: boolean;
}

export interface StepsProps {
  steps: StepItem[];
  /** Id of the current step. Steps before it are not marked done unless `done` says so. */
  current?: string | null;
  /** Accessible name, e.g. "Your progress". */
  label: string;
  className?: string;
}

/**
 * Numbered mono stamps (01, 02, ...) joined by a hairline (spec 3.5). Done steps get a green check,
 * the current step is ink-1, later steps ink-4.
 */
export function Steps({ steps, current, label, className }: StepsProps) {
  return (
    <ol aria-label={label} className={cx("flex flex-wrap items-center gap-x-3 gap-y-2", className)}>
      {steps.map((s, i) => {
        const isCurrent = s.id === current;
        const tone = isCurrent ? "text-ink-1" : s.done ? "text-ink-2" : "text-ink-4";
        return (
          <Fragment key={s.id}>
            {i > 0 ? <li aria-hidden="true" className="h-px min-w-4 max-w-12 flex-1 bg-line-2" /> : null}
            <li aria-current={isCurrent ? "step" : undefined} className={cx("inline-flex items-center gap-1.5 text-label", tone)}>
              <span className="tabular">{String(i + 1).padStart(2, "0")}</span>
              <span>{s.label}</span>
              {s.done ? (
                <Check size={14} strokeWidth={2} className="text-positive" aria-label="done" />
              ) : isCurrent ? (
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
              ) : null}
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
