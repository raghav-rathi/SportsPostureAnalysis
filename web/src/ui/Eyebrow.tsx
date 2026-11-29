import type { ReactNode } from "react";
import { cx } from "./cx";

export interface EyebrowProps {
  children: ReactNode;
  /** Ink-1 instead of ink-3: above a page title. */
  strong?: boolean;
  as?: "p" | "span" | "div";
  className?: string;
}

/** A mono stamp above the heading it introduces (spec 3.5): uppercase, 11 px, 12 px above the heading. */
export function Eyebrow({ children, strong, as: Tag = "p", className }: EyebrowProps) {
  return <Tag className={cx("text-label", strong ? "text-ink-1" : "text-ink-3", className)}>{children}</Tag>;
}
