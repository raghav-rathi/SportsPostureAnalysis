import {
  CalendarDays,
  CircleHelp,
  Columns2,
  Dumbbell,
  House,
  LibraryBig,
  Settings,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import { href, type RouteName } from "./router";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** Routes that light this item up. */
  routes: RouteName[];
}

/** Rail items (spec 5). */
export const PRIMARY_NAV: NavItem[] = [
  { id: "home", label: "Home", href: href.home(), icon: House, routes: ["home"] },
  { id: "library", label: "Library", href: href.library(), icon: LibraryBig, routes: ["library", "session", "ball", "report"] },
  { id: "compare", label: "Compare", href: href.compare(), icon: Columns2, routes: ["compare"] },
  { id: "progress", label: "Progress", href: href.progress(), icon: TrendingUp, routes: ["progress"] },
  { id: "train", label: "Train", href: href.train(), icon: Dumbbell, routes: ["train"] },
  { id: "workload", label: "Workload", href: href.workload(), icon: CalendarDays, routes: ["workload"] },
  { id: "squad", label: "Squad", href: href.squad(), icon: Users, routes: ["squad"] },
];

export const SECONDARY_NAV: NavItem[] = [
  { id: "help", label: "Help", href: href.help(), icon: CircleHelp, routes: ["help", "metric"] },
  { id: "settings", label: "Settings", href: href.settings(), icon: Settings, routes: ["settings"] },
];

/** Phone "More" sheet. */
export const MORE_NAV: NavItem[] = [
  PRIMARY_NAV[2],
  PRIMARY_NAV[4],
  PRIMARY_NAV[5],
  PRIMARY_NAV[6],
  ...SECONDARY_NAV,
];

export function isActive(item: NavItem, route: RouteName): boolean {
  return item.routes.includes(route);
}
