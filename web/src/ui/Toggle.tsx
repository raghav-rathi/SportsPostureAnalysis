import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export interface ToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  icon?: ReactNode;
  size?: "sm" | "md";
  children?: ReactNode;
}

/** A two-state button (aria-pressed), e.g. an overlay chip such as "Skeleton". */
export function Toggle({ pressed, onPressedChange, icon, size = "md", className, children, ...rest }: ToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cx(
        "inline-flex min-h-target items-center gap-1.5 rounded-control border transition-colors duration-fast ease-std",
        size === "sm" ? "h-8 px-2.5 text-sm" : "h-10 px-3.5 text-base",
        pressed
          ? "border-ink-1 bg-accent-soft text-ink-1"
          : "border-line-1 bg-transparent text-ink-2 hover:bg-surface-4 hover:text-ink-1",
        className
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}
