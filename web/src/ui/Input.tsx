import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "./cx";
import { FieldShell, controlClass, describedBy, type LabelStyle } from "./Field";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label: ReactNode;
  hideLabel?: boolean;
  /** Force the label style (mono eyebrow or sentence); by default it follows the label's length. */
  labelStyle?: LabelStyle;
  hint?: ReactNode;
  error?: ReactNode;
  /** Leading icon inside the field. */
  icon?: ReactNode;
  /** Trailing content inside the field, e.g. a unit or a clear button. */
  trailing?: ReactNode;
  containerClassName?: string;
}

/** Text input with a label (always present for screen readers), hint and error. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hideLabel, labelStyle, hint, error, icon, trailing, id, className, containerClassName, required, ...rest },
  ref
) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell id={fid} label={label} hideLabel={hideLabel} labelStyle={labelStyle} hint={hint} error={error} required={required} className={containerClassName}>
      <div className="relative flex items-center">
        {icon ? <span className="pointer-events-none absolute left-3 flex text-ink-3">{icon}</span> : null}
        <input
          ref={ref}
          id={fid}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fid, hint, error)}
          className={controlClass(!!error, cx("h-10 min-h-target", icon ? "pl-9" : null, trailing ? "pr-10" : null, className))}
          {...rest}
        />
        {trailing ? <span className="absolute right-1 flex items-center text-ink-3">{trailing}</span> : null}
      </div>
    </FieldShell>
  );
});
