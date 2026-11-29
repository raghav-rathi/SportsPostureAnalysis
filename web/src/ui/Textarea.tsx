import { forwardRef, useId, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cx } from "./cx";
import { FieldShell, controlClass, describedBy } from "./Field";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: ReactNode;
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  containerClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, hideLabel, hint, error, id, className, containerClassName, rows = 3, required, ...rest },
  ref
) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell id={fid} label={label} hideLabel={hideLabel} hint={hint} error={error} required={required} className={containerClassName}>
      <textarea
        ref={ref}
        id={fid}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fid, hint, error)}
        className={controlClass(!!error, cx("min-h-[80px] resize-y py-2", className))}
        {...rest}
      />
    </FieldShell>
  );
});
