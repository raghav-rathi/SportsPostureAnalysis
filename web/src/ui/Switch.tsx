import { useId, type ReactNode } from "react";
import { cx } from "./cx";

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}

/** An on/off switch (role=switch) with a visible label and optional description. */
export function Switch({ checked, onChange, label, description, disabled, className }: SwitchProps) {
  const id = useId();
  return (
    <div className={cx("flex items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        <label htmlFor={id} className="block text-base font-medium text-ink-1">
          {label}
        </label>
        {description ? (
          <p id={`${id}-d`} className="mt-0.5 text-sm text-ink-3">
            {description}
          </p>
        ) : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={description ? `${id}-d` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="group inline-flex min-h-target min-w-target shrink-0 items-center justify-center rounded-full disabled:opacity-50"
      >
        <span
          className={cx(
            "relative h-6 w-10 rounded-full border transition-colors duration-base ease-std",
            checked ? "border-transparent bg-accent" : "border-line-3 bg-surface-4"
          )}
        >
          <span
            className={cx(
              "absolute left-0 top-[3px] h-4 w-4 rounded-full transition-transform duration-base ease-std",
              checked ? "translate-x-[19px] bg-accent-ink" : "translate-x-[3px] bg-ink-2"
            )}
          />
        </span>
      </button>
    </div>
  );
}
