import { ChevronRight, Search } from "lucide-react";
import { Kbd, cx } from "../ui";
import { BowlerSwitcher } from "./BowlerSwitcher";
import { openPalette } from "./CommandPalette";
import { DisplayMenu } from "./DisplayMenu";
import type { PageMeta } from "./pageMeta";

/** Desktop and tablet top bar (56 px): title or breadcrumbs, bowler switcher, search. */
export function TopBar({ meta, titleId }: { meta: PageMeta; titleId: string }) {
  return (
    <header className="sticky top-0 z-bar flex h-topbar shrink-0 items-center gap-3 border-b border-line-1 bg-surface-0/85 px-gutter backdrop-blur-md">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {meta.crumbs?.length ? (
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
            {meta.crumbs.map((c) => (
              <span key={c.href} className="flex min-w-0 items-center gap-1.5">
                <a href={c.href} className="truncate text-base text-ink-3 hover:text-ink-1">
                  {c.label}
                </a>
                <ChevronRight size={14} strokeWidth={1.75} className="shrink-0 text-ink-4" aria-hidden />
              </span>
            ))}
          </nav>
        ) : null}
        <h1 id={titleId} tabIndex={-1} data-keymap-passive className={cx("truncate text-lg font-semibold text-ink-1 focus-visible:outline-none")}>
          {meta.title}
        </h1>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <BowlerSwitcher />
        <button
          type="button"
          onClick={openPalette}
          aria-label="Search and commands"
          className="inline-flex h-10 min-h-target items-center gap-2 rounded-control border border-line-1 bg-surface-2 px-3 text-base text-ink-3 hover:border-line-2 hover:text-ink-1"
        >
          <Search size={16} strokeWidth={1.75} aria-hidden />
          <span className="hidden xl:inline">Search</span>
          <Kbd keys="mod+k" className="hidden xl:inline-flex" />
        </button>
        <DisplayMenu />
      </div>
    </header>
  );
}
