import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { cx } from "./cx";

export interface FieldShellProps {
  id: string;
  label: ReactNode;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  /** Force the label style; by default it follows `fieldLabelClass`'s rule. */
  labelStyle?: LabelStyle;
  className?: string;
  children: ReactNode;
}

/** "eyebrow": a mono stamp for short noun labels. "sentence": Geist Sans for questions and longer labels. */
export type LabelStyle = "eyebrow" | "sentence";

/**
 * Mono is for stamps, never sentences (spec 3.3). A label that is a question or longer than three words is set
 * in Geist Sans as written; short noun labels ("Date", "Balls bowled") stay mono eyebrows. `style` forces one.
 */
export function fieldLabelClass(label: ReactNode, style?: LabelStyle): string {
  const text = typeof label === "string" ? label.trim() : null;
  const sentence = style ? style === "sentence" : text !== null && (text.endsWith("?") || text.split(/\s+/).length > 3);
  return sentence ? "text-base text-ink-1" : "text-label text-ink-3";
}

/** Label, control, hint and error laid out consistently. Inputs use it internally. */
export function FieldShell({ id, label, hideLabel, hint, error, required, labelStyle, className, children }: FieldShellProps) {
  return (
    <div className={cx("flex flex-col gap-2", className)}>
      <label htmlFor={id} className={cx(fieldLabelClass(label, labelStyle), hideLabel && "sr-only")}>
        {label}
        {required ? <span className="text-ink-4"> (required)</span> : null}
      </label>
      {children}
      <FieldMessage id={id} hint={hint} error={error} />
    </div>
  );
}

/** The error (with an icon, in ink) or the hint under a control. */
export function FieldMessage({ id, hint, error }: { id: string; hint?: ReactNode; error?: ReactNode }) {
  if (error)
    return (
      <p id={`${id}-error`} className="flex items-start gap-1.5 text-sm font-medium text-ink-1">
        <CircleAlert size={14} strokeWidth={1.5} className="mt-[3px] shrink-0" aria-hidden />
        <span>{error}</span>
      </p>
    );
  if (hint)
    return (
      <p id={`${id}-hint`} className="text-sm text-ink-3">
        {hint}
      </p>
    );
  return null;
}

export function describedBy(id: string, hint?: ReactNode, error?: ReactNode): string | undefined {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

export const controlClass = (invalid?: boolean, extra?: string) =>
  cx(
    "w-full rounded-control border bg-surface-2 px-3 text-base text-ink-1",
    "transition-colors duration-fast ease-std hover:border-line-2 focus:border-line-3",
    "disabled:cursor-not-allowed disabled:bg-surface-4 disabled:opacity-60",
    invalid ? "border-ink-1 hover:border-ink-1" : "border-line-1",
    extra
  );
