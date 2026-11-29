import type { ReactNode } from "react";
import { cx } from "./cx";
import { Eyebrow } from "./Eyebrow";

export interface PageHeaderProps {
  title: ReactNode;
  /** Mono stamp above the title. */
  eyebrow?: ReactNode;
  /** One sentence that says what the page is for. */
  description?: ReactNode;
  /** Right side of the title row. One primary button at most. */
  actions?: ReactNode;
  /** Heading level: the shell renders the page h1; a page section may use h2. */
  level?: 1 | 2;
  /** Id for the heading. With an id the heading also takes focus after navigation (tabIndex -1). */
  titleId?: string;
  className?: string;
}

/** Eyebrow, title (text-headline), one sentence and actions: the top of every page (spec 4.3). */
export function PageHeader({ title, eyebrow, description, actions, level = 1, titleId, className }: PageHeaderProps) {
  const H = level === 1 ? "h1" : "h2";
  return (
    <header className={cx("flex flex-wrap items-end justify-between gap-x-8 gap-y-4", className)}>
      <div className="min-w-0 max-w-full flex-1 basis-[min(100%,28rem)]">
        {eyebrow ? (
          <Eyebrow strong className="mb-3">
            {eyebrow}
          </Eyebrow>
        ) : null}
        <H
          id={titleId}
          tabIndex={titleId ? -1 : undefined}
          data-keymap-passive={titleId ? true : undefined}
          className="break-words text-headline text-ink-1 focus-visible:outline-none"
        >
          {title}
        </H>
        {description ? <p className="mt-3 max-w-prose text-lg text-ink-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export interface PageTab {
  id: string;
  label: ReactNode;
  href: string;
  current: boolean;
}

export interface PageTabsProps {
  /** Accessible name of the tab row, e.g. "Balls sections". */
  label: string;
  items: PageTab[];
  className?: string;
}

/** Underline link tabs between the pages of one place (spec 4.3). Real links, so each tab has a URL. */
export function PageTabs({ label, items, className }: PageTabsProps) {
  return (
    <nav aria-label={label} className={cx("border-b border-line-1", className)}>
      <ul className="-mb-px flex gap-6 overflow-x-auto scrollbar-none">
        {items.map((t) => (
          <li key={t.id} className="shrink-0">
            <a
              href={t.href}
              aria-current={t.current ? "page" : undefined}
              data-focus-inset
              className={cx(
                "inline-flex min-h-target items-center justify-center whitespace-nowrap border-b-2 pb-3 pt-1 text-base transition-colors duration-fast ease-std coarse:min-w-target",
                t.current ? "border-ink-1 text-ink-1" : "border-transparent text-ink-3 hover:text-ink-1"
              )}
            >
              {t.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
