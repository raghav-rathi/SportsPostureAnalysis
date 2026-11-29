import type { ReactNode } from "react";
import { cx } from "./cx";

export interface ButtonGroupProps {
  children: ReactNode;
  /** Accessible name for the group. */
  label?: string;
  /** Attached buttons share borders; spaced buttons keep a gap. */
  attached?: boolean;
  className?: string;
}

/** A row of related buttons. */
export function ButtonGroup({ children, label, attached = false, className }: ButtonGroupProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(
        "inline-flex items-center",
        attached
          ? "[&>*:not(:first-child)]:rounded-l-none [&>*:not(:last-child)]:rounded-r-none [&>*:not(:first-child)]:-ml-px"
          : "gap-2",
        className
      )}
    >
      {children}
    </div>
  );
}
