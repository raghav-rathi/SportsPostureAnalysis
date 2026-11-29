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
        "inline-flex min-h-target items-center gap-1.5 rounded-control border font-medium transition-colors duration-fast ease-std",
        size === "sm" ? "h-8 px-2.5 text-sm" : "h-10 px-3.5 text-base",
        pressed
          ? "border-accent-line/50 bg-accent-soft text-accent-line"
          : "border-line-2 bg-surface-3 text-ink-2 hover:bg-surface-4 hover:text-ink-1",
        className
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}
