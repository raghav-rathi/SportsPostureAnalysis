import { forwardRef, useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "./cx";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> {
  label: ReactNode;
  hideLabel?: boolean;
  description?: ReactNode;
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
}

/** Native checkbox with a custom box; the whole row is the target. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, hideLabel, description, checked, indeterminate = false, onChange, id, className, disabled, ...rest },
  ref
) {
  const auto = useId();
  const fid = id ?? auto;
  const inner = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (inner.current) inner.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label
      htmlFor={fid}
      className={cx("inline-flex min-h-target cursor-pointer items-start gap-2.5 py-1", disabled && "cursor-not-allowed opacity-50", className)}
    >
      <input
        ref={(el) => {
          inner.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        id={fid}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="spa-check mt-0.5"
        aria-describedby={description ? `${fid}-d` : undefined}
        {...rest}
      />
      <span className={cx("min-w-0", hideLabel && "sr-only")}>
        <span className="block text-base text-ink-1">{label}</span>
        {description ? (
          <span id={`${fid}-d`} className="block text-sm text-ink-3">
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
});
