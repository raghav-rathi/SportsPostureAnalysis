import type { ReactNode } from "react";
import { cx } from "./cx";

export interface FieldShellProps {
  id: string;
  label: ReactNode;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  className?: string;
  children: ReactNode;
}

/** Label, control, hint and error laid out consistently. Inputs use it internally. */
export function FieldShell({ id, label, hideLabel, hint, error, required, className, children }: FieldShellProps) {
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className={cx("text-sm font-medium text-ink-2", hideLabel && "sr-only")}>
        {label}
        {required ? <span className="text-ink-3"> (required)</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-negative">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-caption text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function describedBy(id: string, hint?: ReactNode, error?: ReactNode): string | undefined {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

export const controlClass = (invalid?: boolean, extra?: string) =>
  cx(
    "w-full rounded-control border bg-surface-3 px-3 text-base text-ink-1 placeholder:text-ink-4",
    "transition-colors duration-fast ease-std hover:border-line-3",
    "focus-visible:border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40",
    "disabled:cursor-not-allowed disabled:opacity-50",
    invalid ? "border-negative" : "border-line-2",
    extra
  );
