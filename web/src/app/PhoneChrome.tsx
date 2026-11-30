import { useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { APP_NAME, IconButton, Logo, cx } from "../ui";
import { useScrolled } from "./AppBar";
import { BowlerSwitcher } from "./BowlerSwitcher";
import { openPalette } from "./CommandPalette";
import { PLACES, isActive } from "./nav";
import { BackLink, backTarget } from "./BackLink";
import type { PageMeta } from "./pageMeta";
import { href, type RouteName } from "./router";

/** True while the element with this id is out of view (the page header has scrolled away). */
function useScrolledPast(id: string, enabled: boolean): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    setPast(false);
    if (!enabled) return;
    let observer: IntersectionObserver | null = null;
    // The page header mounts with the page; look for it on the next frame.
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      observer = new IntersectionObserver(([entry]) => setPast(!entry.isIntersecting), { rootMargin: "-52px 0px 0px 0px" });
      observer.observe(el);
    });
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [id, enabled]);
  return past;
}

/**
 * Phone header (52 px, spec 4.2): the triangle (or a back arrow), the page title and the bowler avatar, which
 * opens the bowler menu with Squad, Help and Settings. When the page draws the title as its own h1 below, the
 * header shows it only once that h1 has scrolled away; otherwise the header title is the page h1.
 */
export function PhoneHeader({ meta, titleId, titleIsHeading }: { meta: PageMeta; titleId: string; titleIsHeading: boolean }) {
  const scrolled = useScrolled();
  const back = backTarget(meta);
  const pastTitle = useScrolledPast(titleId, !titleIsHeading);
  const showTitle = titleIsHeading || pastTitle;
  return (
    <header
      className={cx(
        "sticky top-0 z-bar flex h-[calc(var(--phone-header-h)+var(--safe-top))] shrink-0 items-center gap-1 border-b bg-[var(--topbar-bg)] px-2 pt-[var(--safe-top)] backdrop-blur-[20px] transition-colors duration-base ease-std",
        scrolled ? "border-line-1" : "border-transparent"
      )}
    >
      {back ? (
        <BackLink target={back} variant="icon" />
      ) : (
        <a href={href.home()} aria-label={`${APP_NAME} home`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control">
          <Logo size={22} />
        </a>
      )}
      {titleIsHeading ? (
        <h1 id={titleId} tabIndex={-1} data-keymap-passive className="min-w-0 flex-1 truncate px-1 text-lg font-medium text-ink-1 focus-visible:outline-none">
          {meta.title}
        </h1>
      ) : (
        <span
          aria-hidden="true"
          className={cx("min-w-0 flex-1 truncate px-1 text-lg font-medium text-ink-1 transition-opacity duration-base ease-std", showTitle ? "opacity-100" : "opacity-0")}
        >
          {meta.title}
        </span>
      )}
      <IconButton aria-label="Search and commands" icon={<Search size={18} strokeWidth={1.5} />} onClick={openPalette} />
      <BowlerSwitcher variant="avatar" />
    </header>
  );
}

const TAB = "flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5 pb-2.5 text-[11px] leading-none";

/** Bottom tab bar (64 px plus the safe area): Home, Balls, Analyse (filled circle), Improve, Progress. */
export function TabBar({ route }: { route: RouteName }) {
  const [home, balls, improve, progress] = PLACES;
  const tab = (item: typeof home) => {
    const active = isActive(item, route);
    return (
      <a href={item.href} aria-current={active ? "page" : undefined} className={cx(TAB, active ? "text-ink-1" : "text-ink-3")}>
        <item.icon size={20} strokeWidth={active ? 2 : 1.5} aria-hidden />
        {item.label}
      </a>
    );
  };
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-bar flex h-[calc(var(--tabbar-h)+var(--safe-bottom))] items-stretch border-t border-line-1 bg-[var(--topbar-bg)] px-1 pb-[var(--safe-bottom)] backdrop-blur-[20px]"
    >
      {tab(home)}
      {tab(balls)}
      <a href={href.capture()} aria-current={route === "capture" ? "page" : undefined} className={cx(TAB, "text-ink-1")}>
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-accent-ink" aria-hidden>
          <Plus size={20} strokeWidth={1.75} />
        </span>
        Analyse
      </a>
      {tab(improve)}
      {tab(progress)}
    </nav>
  );
}
