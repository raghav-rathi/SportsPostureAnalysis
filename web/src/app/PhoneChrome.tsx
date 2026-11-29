import { useRef, useState } from "react";
import { ArrowLeft, Ellipsis, House, LibraryBig, Search, TrendingUp, Video } from "lucide-react";
import { IconButton, Sheet, cx } from "../ui";
import { BowlerSwitcher } from "./BowlerSwitcher";
import { openPalette } from "./CommandPalette";
import { DisplayControls } from "./DisplayMenu";
import { EngineStatus } from "./EngineStatus";
import { MORE_NAV, isActive } from "./nav";
import type { PageMeta } from "./pageMeta";
import { href, type RouteName } from "./router";
import { Wordmark } from "./Wordmark";

/** Phone header (52 px): back or wordmark, title, search, bowler avatar (opens the bowler sheet). */
export function PhoneHeader({ meta, titleId, isHome }: { meta: PageMeta; titleId: string; isHome: boolean }) {
  const back = meta.back ?? (meta.crumbs?.length ? meta.crumbs[meta.crumbs.length - 1] : null);
  return (
    <header className="sticky top-0 z-bar flex h-[calc(var(--phone-header-h)+var(--safe-top))] shrink-0 items-center gap-2 border-b border-line-1 bg-surface-0/90 px-2 pt-[var(--safe-top)] backdrop-blur-md">
      {back ? (
        <a
          href={back.href}
          aria-label={`Back to ${back.label}`}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-1 hover:bg-surface-3"
        >
          <ArrowLeft size={20} strokeWidth={1.75} />
        </a>
      ) : isHome ? (
        <a href={href.home()} aria-label="Home" className="inline-flex h-11 shrink-0 items-center px-1.5">
          <Wordmark compact />
        </a>
      ) : null}
      <h1 id={titleId} tabIndex={-1} data-keymap-passive className="min-w-0 flex-1 truncate px-1 text-lg font-semibold text-ink-1 focus-visible:outline-none">
        {meta.title}
      </h1>
      <IconButton aria-label="Search and commands" icon={<Search size={20} strokeWidth={1.75} />} onClick={openPalette} />
      <BowlerSwitcher variant="avatar" />
    </header>
  );
}

const TAB = "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium";

/** Bottom tab bar (64 px plus safe area) with the raised Film button in the centre. No floating buttons. */
export function TabBar({ route }: { route: RouteName }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const moreActive = MORE_NAV.some((n) => isActive(n, route));
  const tab = (to: string, label: string, Icon: typeof House, active: boolean) => (
    <a href={to} aria-current={active ? "page" : undefined} className={cx(TAB, active ? "text-ink-1" : "text-ink-3")}>
      <Icon size={22} strokeWidth={active ? 2 : 1.75} className={active ? "text-accent-line" : ""} aria-hidden />
      {label}
    </a>
  );

  return (
    <>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-bar flex h-[calc(var(--tabbar-h)+var(--safe-bottom))] items-stretch border-t border-line-1 bg-surface-1/95 px-1 pb-[var(--safe-bottom)] backdrop-blur-md"
      >
        {tab(href.home(), "Home", House, route === "home")}
        {tab(href.library(), "Library", LibraryBig, ["library", "session", "ball", "report"].includes(route))}
        <div className="flex flex-1 items-start justify-center">
          <a
            href={href.capture()}
            aria-label="Film"
            aria-current={route === "capture" ? "page" : undefined}
            className="-mt-4 flex h-14 w-14 flex-col items-center justify-center rounded-full bg-accent text-accent-ink shadow-pop ring-4 ring-surface-1"
          >
            <Video size={22} strokeWidth={2} aria-hidden />
            <span className="text-[12px] font-semibold leading-none">Film</span>
          </a>
        </div>
        {tab(href.progress(), "Progress", TrendingUp, route === "progress")}
        <button
          ref={moreRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className={cx(TAB, moreActive ? "text-ink-1" : "text-ink-3")}
        >
          <Ellipsis size={22} strokeWidth={1.75} className={moreActive ? "text-accent-line" : ""} aria-hidden />
          More
        </button>
      </nav>
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="More" returnFocus={moreRef}>
        <ul className="grid grid-cols-3 gap-2">
          {MORE_NAV.map((n) => {
            const active = isActive(n, route);
            return (
              <li key={n.id}>
                <a
                  href={n.href}
                  onClick={() => setMoreOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "flex h-20 flex-col items-center justify-center gap-2 rounded-card border text-sm font-medium",
                    active ? "border-accent-line/40 bg-accent-soft text-ink-1" : "border-line-1 bg-surface-2 text-ink-2"
                  )}
                >
                  <n.icon size={22} strokeWidth={1.75} aria-hidden />
                  {n.label}
                </a>
              </li>
            );
          })}
        </ul>
        <div className="mt-5 border-t border-line-1 pt-4">
          <DisplayControls />
        </div>
        <div className="mt-4 flex justify-center">
          <EngineStatus />
        </div>
      </Sheet>
    </>
  );
}
