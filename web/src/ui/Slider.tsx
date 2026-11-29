import { useId, type CSSProperties, type ReactNode } from "react";
import { cx } from "./cx";
import { fieldLabelClass, type LabelStyle } from "./Field";

export interface SliderProps {
  label: ReactNode;
  hideLabel?: boolean;
  /** Force the label style (mono eyebrow or sentence); by default it follows the label's length. */
  labelStyle?: LabelStyle;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Text shown next to the label and announced as aria-valuetext, e.g. "60%". */
  formatValue?: (value: number) => string;
  disabled?: boolean;
  className?: string;
}

/** Native range input (keyboard and screen readers work), styled with the accent fill. */
export function Slider({ label, hideLabel, labelStyle, value, onChange, min = 0, max = 100, step = 1, formatValue, disabled, className }: SliderProps) {
  const id = useId();
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const text = formatValue ? formatValue(value) : String(value);
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <div className={cx("flex items-center justify-between gap-3", hideLabel && "sr-only")}>
        <label htmlFor={id} className={fieldLabelClass(label, labelStyle)}>
          {label}
        </label>
        <span className="text-sm tabular text-ink-1">{text}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={text}
        onChange={(e) => onChange(Number(e.target.value))}
        className="spa-range min-h-target w-full disabled:opacity-50"
        style={{ "--fill": `${pct}%` } as CSSProperties}
      />
    </div>
  );
}
