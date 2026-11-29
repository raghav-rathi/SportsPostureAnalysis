import { forwardRef, useId, type ReactNode, type SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "./cx";
import { FieldShell, controlClass, describedBy, type LabelStyle } from "./Field";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  label: ReactNode;
  hideLabel?: boolean;
  /** Force the label style (mono eyebrow or sentence); by default it follows the label's length. */
  labelStyle?: LabelStyle;
  hint?: ReactNode;
  error?: ReactNode;
  options: SelectOption[];
  /** Adds an empty first option, e.g. "Pick a ball" (U28). */
  placeholder?: string;
  containerClassName?: string;
}

/** Native select, styled. Native keeps phone pickers and screen readers working. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hideLabel, labelStyle, hint, error, options, placeholder, id, className, containerClassName, required, ...rest },
  ref
) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell id={fid} label={label} hideLabel={hideLabel} labelStyle={labelStyle} hint={hint} error={error} required={required} className={containerClassName}>
      <div className="relative">
        <select
          ref={ref}
          id={fid}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fid, hint, error)}
          className={controlClass(!!error, cx("h-10 min-h-target appearance-none truncate pr-9", className))}
          {...rest}
        >
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown size={16} strokeWidth={1.75} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
      </div>
    </FieldShell>
  );
});
