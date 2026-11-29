/** Small layout parts shared by the inspector tabs, so every tab has the same rhythm. */
import type { ReactNode } from "react";
import { cx } from "../../../ui";

/** One inspector block: a heading (h3), an optional aside, then the content. */
export function Block({
  title,
  aside,
  children,
  className,
  id,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cx("flex flex-col gap-3", className)} aria-labelledby={id ? `${id}-h` : undefined}>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 id={id ? `${id}-h` : undefined} className="text-lg text-ink-1">
          {title}
        </h3>
        {aside ? <div className="flex shrink-0 items-center gap-2">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Plain explanatory copy under a block. */
export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("text-sm text-ink-3", className)}>{children}</p>;
}
