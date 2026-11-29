/**
 * Navigation (spec 4): four places in the order a bowler uses them, Squad when there are two or more
 * bowlers, and the section tabs the shell draws under the page header.
 */
import { CircleHelp, Dumbbell, House, LibraryBig, Settings, TrendingUp, Users, type LucideIcon } from "lucide-react";
import { href, type RouteMatch, type RouteName } from "./router";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** Routes that light this item up. */
  routes: RouteName[];
}

export const PLACES: NavItem[] = [
  { id: "home", label: "Home", href: href.home(), icon: House, routes: ["home"] },
  { id: "balls", label: "Balls", href: href.library(), icon: LibraryBig, routes: ["library", "session", "ball", "report", "compare"] },
  { id: "improve", label: "Improve", href: href.improve(), icon: Dumbbell, routes: ["improve", "learn", "lesson", "drills", "drill"] },
  { id: "progress", label: "Progress", href: href.progress(), icon: TrendingUp, routes: ["progress", "workload"] },
];

/** Fifth place, shown only with two or more bowlers. Always in the bowler menu as "All bowlers". */
export const SQUAD_NAV: NavItem = { id: "squad", label: "Squad", href: href.squad(), icon: Users, routes: ["squad"] };

/** Icon buttons on the right of the bar (desktop) and rows in the bowler menu (phone). */
export const UTILITY_NAV: NavItem[] = [
  { id: "help", label: "Help", href: href.help(), icon: CircleHelp, routes: ["help", "metric"] },
  { id: "settings", label: "Settings", href: href.settings(), icon: Settings, routes: ["settings"] },
];

export function isActive(item: NavItem, route: RouteName): boolean {
  return item.routes.includes(route);
}

export interface SectionTab {
  id: string;
  label: string;
  href: string;
  /** True when this tab is the current page. */
  isCurrent: (m: RouteMatch) => boolean;
}

const libraryView = (m: RouteMatch) => (m.location.query.get("view") === "balls" ? "balls" : "sessions");

/** Section tabs, defined once (spec 4.3). */
export const SECTION_TABS: Record<"balls" | "improve" | "progress", SectionTab[]> = {
  balls: [
    {
      id: "sessions",
      label: "Sessions",
      href: href.library({ view: "sessions" }),
      isCurrent: (m) => m.name === "session" || (m.name === "library" && libraryView(m) === "sessions"),
    },
    { id: "balls", label: "All balls", href: href.library({ view: "balls" }), isCurrent: (m) => m.name === "library" && libraryView(m) === "balls" },
    { id: "compare", label: "Compare", href: href.compare(), isCurrent: (m) => m.name === "compare" },
  ],
  improve: [
    { id: "plan", label: "Plan", href: href.improve(), isCurrent: (m) => m.name === "improve" },
    { id: "learn", label: "Learn the action", href: href.learn(), isCurrent: (m) => m.name === "learn" || m.name === "lesson" },
    { id: "drills", label: "Drills", href: href.drills(), isCurrent: (m) => m.name === "drills" || m.name === "drill" },
  ],
  progress: [
    { id: "technique", label: "Technique", href: href.progress(), isCurrent: (m) => m.name === "progress" },
    { id: "load", label: "Bowling load", href: href.workload(), isCurrent: (m) => m.name === "workload" },
  ],
};

const SECTION_LABEL = { balls: "Balls sections", improve: "Improve sections", progress: "Progress sections" } as const;

/**
 * The section a route belongs to and its tabs, or null when its place has no tabs. Session pages count as
 * Balls and lesson and drill pages as Improve; the ball page draws its own header and gets none.
 */
export function sectionFor(route: RouteName): { label: string; tabs: SectionTab[] } | null {
  const id = route === "library" || route === "session" || route === "compare" ? "balls" : PLACES[2].routes.includes(route) ? "improve" : PLACES[3].routes.includes(route) ? "progress" : null;
  return id ? { label: SECTION_LABEL[id], tabs: SECTION_TABS[id] } : null;
}
