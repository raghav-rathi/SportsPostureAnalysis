import { useId, type ReactNode } from "react";
import { cx } from "./cx";
import { fieldLabelClass, type LabelStyle } from "./Field";

export interface RadioOption<T extends string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string> {
  label: ReactNode;
  hideLabel?: boolean;
  /** Force the legend style (mono eyebrow or sentence); by default it follows the legend's length. */
  labelStyle?: LabelStyle;
  value: T | null;
  onChange: (value: T) => void;
  options: Array<RadioOption<T>>;
  /** Lay options in a row instead of a column. */
  inline?: boolean;
  className?: string;
}

/** Native radio inputs in a fieldset: arrow keys move between options for free. */
export function RadioGroup<T extends string>({ label, hideLabel, labelStyle, value, onChange, options, inline, className }: RadioGroupProps<T>) {
  const name = useId();
  return (
    <fieldset className={cx("flex flex-col gap-1.5", className)}>
      <legend className={cx("mb-1", fieldLabelClass(label, labelStyle), hideLabel && "sr-only")}>{label}</legend>
      <div className={cx("flex gap-x-5 gap-y-0.5", inline ? "flex-row flex-wrap" : "flex-col")}>
        {options.map((o) => {
          const id = `${name}-${o.value}`;
          return (
            <label
              key={o.value}
              htmlFor={id}
              className={cx("inline-flex min-h-target cursor-pointer items-start gap-2.5 py-1", o.disabled && "cursor-not-allowed opacity-50")}
            >
              <input
                id={id}
                type="radio"
                name={name}
                value={o.value}
                checked={value === o.value}
                disabled={o.disabled}
                onChange={() => onChange(o.value)}
                className="spa-radio mt-0.5"
              />
              <span className="min-w-0">
                <span className="block text-base text-ink-1">{o.label}</span>
                {o.description ? <span className="block text-sm text-ink-3">{o.description}</span> : null}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
