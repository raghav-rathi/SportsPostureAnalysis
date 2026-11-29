import type { ReactNode } from "react";
import { cx } from "./cx";
import { Eyebrow } from "./Eyebrow";

export interface SectionProps {
  title: ReactNode;
  /** Mono stamp above the title. */
  eyebrow?: ReactNode;
  /** Short line under the title. */
  description?: ReactNode;
  /** Right-aligned actions, typically a "See all" link. */
  actions?: ReactNode;
  id?: string;
  level?: 2 | 3;
  className?: string;
  children: ReactNode;
}

/** A titled page section (text-title heading) with optional eyebrow and actions. */
export function Section({ title, eyebrow, description, actions, id, level = 2, className, children }: SectionProps) {
  const H = `h${level}` as "h2" | "h3";
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className={cx("scroll-mt-24", className)}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          {eyebrow ? <Eyebrow className="mb-3">{eyebrow}</Eyebrow> : null}
          <H id={headingId} className={level === 2 ? "text-title text-ink-1" : "text-lg font-medium text-ink-1"}>
            {title}
          </H>
          {description ? <p className="mt-1 max-w-prose text-base text-ink-3">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
