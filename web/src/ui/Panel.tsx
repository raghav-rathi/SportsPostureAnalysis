import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  /** "raised" for panels on cards (bg-3); "sunken" for wells (bg-1). */
  tone?: "raised" | "sunken";
  children: ReactNode;
}

/** A borderless tinted area inside a card or page (wells, toolbars, grouped settings). */
export function Panel({ tone = "raised", className, children, ...rest }: PanelProps) {
  return (
    <div className={cx("rounded-[12px] p-4", tone === "raised" ? "bg-surface-3" : "bg-surface-1 border border-line-1", className)} {...rest}>
      {children}
    </div>
  );
}
