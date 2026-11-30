import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { useCurrentBowler } from "../lib/bowler";
import { useBreakpoint } from "../lib/media";
import { APP_NAME, IconButton, IconLink, LinkButton, cx } from "../ui";
import { BowlerSwitcher } from "./BowlerSwitcher";
import { openPalette } from "./CommandPalette";
import { PLACES, SQUAD_NAV, UTILITY_NAV, isActive, type NavItem } from "./nav";
import { href, type RouteName } from "./router";
import { Wordmark } from "./Wordmark";

/** True once the window has scrolled: the bar shows its hairline only then (spec 4.1). */
export function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 2);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return scrolled;
}

/** The places in the bar: four, plus Squad when there are two or more bowlers. */
export function usePlaces(): NavItem[] {
  const { bowlers } = useCurrentBowler();
  return bowlers.length >= 2 ? [...PLACES, SQUAD_NAV] : PLACES;
}

/**
 * Top bar for 768 px and wider (spec 4.1): 64 px, sticky, paper at 94% with a 20 px blur. Wordmark, the
 * places, then the bowler, search, Help, Settings and the outlined "Analyse a ball" pill on every screen
 * (outlined so each page keeps its own single filled primary).
 */
export function AppBar({ route, wide }: { route: RouteName; wide: boolean }) {
  const scrolled = useScrolled();
  const places = usePlaces();
  const bp = useBreakpoint();
  return (
    <header
      className={cx(
        "sticky top-0 z-bar h-topbar shrink-0 border-b bg-[var(--topbar-bg)] backdrop-blur-[20px] transition-colors duration-base ease-std",
        scrolled ? "border-line-1" : "border-transparent"
      )}
    >
      <div className={cx("mx-auto flex h-full w-full items-center gap-6 px-gutter", !wide && "max-w-content")}>
        <a href={href.home()} aria-label={`${APP_NAME} home`} className="flex shrink-0 items-center rounded-control">
          <Wordmark compact={bp === "tablet" && places.length > 4} />
        </a>
        <nav aria-label="Main" className="min-w-0 flex-1">
          <ul className="flex items-center gap-1">
            {places.map((item) => {
              const active = isActive(item, route);
              return (
                <li key={item.id}>
                  <a
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "inline-flex h-8 items-center rounded-control px-2.5 text-base transition-colors duration-fast ease-std",
                      active ? "text-ink-1" : "text-ink-3 hover:bg-accent-soft hover:text-ink-1"
                    )}
                  >
                    {item.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex shrink-0 items-center gap-1">
          <BowlerSwitcher variant={bp === "desktop" ? "full" : "avatar"} />
          <IconButton aria-label="Search and commands" size="sm" icon={<Search size={16} strokeWidth={1.5} />} onClick={openPalette} className="ml-1" />
          {UTILITY_NAV.map((n) => (
            <IconLink
              key={n.id}
              href={n.href}
              aria-label={n.label}
              aria-current={isActive(n, route) ? "page" : undefined}
              size="sm"
              icon={<n.icon size={16} strokeWidth={1.5} />}
              className={isActive(n, route) ? "text-ink-1" : undefined}
            />
          ))}
          <LinkButton
            href={href.capture()}
            variant="secondary"
            size="sm"
            pill
            aria-current={route === "capture" ? "page" : undefined}
            className="ml-2 !text-ink-1 !shadow-[0_0_0_1px_var(--ink-1)]"
          >
            Analyse a ball
          </LinkButton>
        </div>
      </div>
    </header>
  );
}
