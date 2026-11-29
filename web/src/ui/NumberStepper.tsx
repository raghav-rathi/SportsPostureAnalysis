import { useEffect, useId, useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { cx } from "./cx";
import { FieldMessage, describedBy, fieldLabelClass, type LabelStyle } from "./Field";

export interface NumberStepperProps {
  label: ReactNode;
  hideLabel?: boolean;
  /** Force the label style (mono eyebrow or sentence); by default it follows the label's length. */
  labelStyle?: LabelStyle;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Unit shown after the field. */
  unit?: string;
  /** Allow clearing to null (optional fields such as RPE). */
  allowEmpty?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
  className?: string;
}

const clampTo = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Minus, number field, plus. Large targets for counting balls at the nets. */
export function NumberStepper({
  label,
  hideLabel,
  labelStyle,
  value,
  onChange,
  min = 0,
  max = 9999,
  step = 1,
  unit,
  allowEmpty = false,
  hint,
  error,
  disabled,
  className,
}: NumberStepperProps) {
  const id = useId();
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  useEffect(() => setDraft(value === null ? "" : String(value)), [value]);

  const commit = (text: string) => {
    if (text.trim() === "") {
      if (allowEmpty) onChange(null);
      else setDraft(value === null ? "" : String(value));
      return;
    }
    const n = Number(text);
    if (!Number.isFinite(n)) return setDraft(value === null ? "" : String(value));
    onChange(clampTo(n, min, max));
  };
  const bump = (dir: 1 | -1) => onChange(clampTo((value ?? (dir > 0 ? min - step : min)) + dir * step, min, max));
  const btn =
    "inline-flex h-10 w-10 min-h-target min-w-target shrink-0 items-center justify-center text-ink-2 hover:bg-surface-4 hover:text-ink-1 disabled:opacity-40";

  return (
    <div className={cx("flex flex-col gap-2", className)}>
      <label htmlFor={id} className={cx(fieldLabelClass(label, labelStyle), hideLabel && "sr-only")}>
        {label}
      </label>
      <div
        className={cx(
          "inline-flex w-fit max-w-full items-center overflow-hidden rounded-control border bg-surface-2",
          error ? "border-ink-1" : "border-line-1"
        )}
      >
        <button type="button" className={btn} aria-label="Decrease" disabled={disabled || (value !== null && value <= min)} onClick={() => bump(-1)}>
          <Minus size={16} strokeWidth={1.5} />
        </button>
        <input
          id={id}
          inputMode="decimal"
          type="number"
          value={draft}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
          }}
          className="h-10 w-16 min-w-0 shrink border-x border-line-1 bg-transparent text-center text-base tabular text-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
        />
        <button type="button" className={btn} aria-label="Increase" disabled={disabled || (value !== null && value >= max)} onClick={() => bump(1)}>
          <Plus size={16} strokeWidth={1.5} />
        </button>
        {unit ? <span className="shrink-0 pr-3 font-mono text-[12px] text-ink-3">{unit}</span> : null}
      </div>
      <FieldMessage id={id} hint={hint} error={error} />
    </div>
  );
}
