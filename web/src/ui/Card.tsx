import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Render as a section/article/li for semantics. */
  as?: "div" | "section" | "article" | "li";
  /** Remove inner padding (media cards). */
  flush?: boolean;
  /** Hover lift for clickable cards (the click target itself should be a link inside). */
  interactive?: boolean;
}

/** bg-2 card with a hairline border and the theme's inset highlight or soft shadow (spec 6.3). */
export function Card({ as: Tag = "div", flush, interactive, className, children, ...rest }: CardProps) {
  return (
    <Tag
      className={cx(
        "card-surface relative",
        !flush && "p-5",
        interactive && "transition-colors duration-fast ease-std hover:border-line-2 focus-within:border-line-2",
        className
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  /** One eyebrow at most per card (text-label). */
  eyebrow?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Heading level for the title. */
  level?: 2 | 3 | 4;
  className?: string;
}

export function CardHeader({ title, eyebrow, subtitle, actions, level = 3, className }: CardHeaderProps) {
  const H = `h${level}` as "h2" | "h3" | "h4";
  return (
    <div className={cx("mb-4 flex flex-wrap items-start gap-3", className)}>
      <div className="min-w-[min(100%,14rem)] flex-1">
        {eyebrow ? <div className="mb-1 text-label text-ink-3">{eyebrow}</div> : null}
        <H className="text-lg text-ink-1">{title}</H>
        {subtitle ? <p className="mt-0.5 text-sm text-ink-3">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("text-base text-ink-2", className)}>{children}</div>;
}
