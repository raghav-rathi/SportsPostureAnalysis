import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Render as a section/article/li for semantics. */
  as?: "div" | "section" | "article" | "li";
  /** Remove inner padding (media cards). */
  flush?: boolean;
  /** Darker ring on hover for clickable cards (the click target itself should be a link inside). */
  interactive?: boolean;
  /** Ink card with white text for the single most important thing on a screen. At most one per screen. */
  inverted?: boolean;
}

/** White card with the hairline ring, 6 px radius, 20 px padding (spec 3.4, 3.5). No card inside a card. */
export function Card({ as: Tag = "div", flush, interactive, inverted, className, children, ...rest }: CardProps) {
  return (
    <Tag
      className={cx(
        "card-surface relative",
        inverted && "inverted",
        !flush && "p-5",
        interactive && "transition-shadow duration-fast ease-std hover:shadow-hover focus-within:shadow-hover",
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
  /** One eyebrow at most per card (mono label). */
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
        {eyebrow ? <div className="mb-3 text-label text-ink-3">{eyebrow}</div> : null}
        <H className="text-title text-ink-1">{title}</H>
        {subtitle ? <p className="mt-1 text-base text-ink-3">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
