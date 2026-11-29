import type { CaptureCheckGrade, ObservabilityGrade } from "../../lib/types";
import { GRADE_LABEL, OBSERVABILITY_LABEL } from "../../lib/vocabulary";
import { cx } from "../cx";
import { Tooltip } from "../overlay/Tooltip";

type Grade = CaptureCheckGrade | ObservabilityGrade;

const BARS: Record<Grade, number> = {
  clear: 4,
  high: 4,
  fair: 3,
  moderate: 3,
  rough: 2,
  low: 2,
  unusable: 0,
  unmeasurable: 0,
  refused: 0,
};

const WORD: Record<Grade, string> = {
  ...GRADE_LABEL,
  ...OBSERVABILITY_LABEL,
};

const TONE: Record<Grade, string> = {
  clear: "text-ink-1",
  high: "text-ink-1",
  fair: "text-ink-1",
  moderate: "text-ink-1",
  rough: "text-warning",
  low: "text-warning",
  unusable: "text-negative",
  unmeasurable: "text-ink-3",
  refused: "text-ink-3",
};

export const VIEW_QUALITY_LEGEND =
  "How clearly this camera view shows the measurement. Four bars: Clear. Three: Fair. Two: Rough. None: not measured from this view.";

export interface ViewQualityProps {
  grade: Grade;
  /** Print the grade word next to the bars (default true). */
  showWord?: boolean;
  /** Tooltip with the legend (library cards). */
  legend?: boolean;
  className?: string;
}

/** Four signal bars plus the grade word (Clear, Fair, Rough, Unusable). */
export function ViewQuality({ grade, showWord = true, legend = false, className }: ViewQualityProps) {
  const n = BARS[grade];
  const glyph = (
    <span
      role="img"
      aria-label={`View quality: ${WORD[grade]}`}
      tabIndex={legend ? 0 : undefined}
      className={cx("inline-flex items-center gap-1.5", TONE[grade], className)}
    >
      <span className="inline-flex h-3.5 items-end gap-[2px]" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cx("w-[3px] rounded-[1px]", i < n ? "bg-current" : "bg-line-3")} style={{ height: `${40 + i * 20}%` }} />
        ))}
      </span>
      {showWord ? (
        <span className="text-caption" aria-hidden="true">
          {WORD[grade]}
        </span>
      ) : null}
    </span>
  );
  return legend ? <Tooltip content={VIEW_QUALITY_LEGEND}>{glyph}</Tooltip> : glyph;
}
