import { PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import { railCollapsedStore } from "../lib/prefs";
import { Tooltip, cx } from "../ui";
import { EngineStatus } from "./EngineStatus";
import { PRIMARY_NAV, SECONDARY_NAV, isActive, type NavItem } from "./nav";
import { href, type RouteName } from "./router";
import { Wordmark } from "./Wordmark";

function RailLink({ item, active, collapsed }: { item: NavItem; active: boolean; collapsed: boolean }) {
  const Icon = item.icon;
  const link = (
    <a
      href={item.href}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={cx(
        "group relative flex min-h-[40px] items-center gap-3 rounded-control text-base font-medium transition-colors duration-fast ease-std coarse:min-h-[44px]",
        collapsed ? "justify-center px-0" : "px-3",
        active ? "bg-accent-soft text-ink-1" : "text-ink-2 hover:bg-surface-3 hover:text-ink-1"
      )}
    >
      {active ? <span aria-hidden="true" className="absolute left-0 top-2 h-[calc(100%-16px)] w-[3px] rounded-full bg-accent" /> : null}
      <Icon size={20} strokeWidth={1.75} className={active ? "text-accent-line" : ""} aria-hidden />
      {collapsed ? null : <span className="truncate">{item.label}</span>}
    </a>
  );
  return collapsed ? (
    <Tooltip content={item.label} placement="right-start">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

/** Desktop (240 or 72 px, persisted) and tablet (always 72 px) navigation rail. */
export function Rail({ route, forceCollapsed }: { route: RouteName; forceCollapsed: boolean }) {
  const stored = railCollapsedStore.use();
  const collapsed = forceCollapsed || stored;
  const newLink = (
    <a
      href={href.capture()}
      aria-current={route === "capture" ? "page" : undefined}
      aria-label={collapsed ? "New analysis" : undefined}
      className={cx(
        "flex h-10 min-h-target items-center justify-center gap-2 rounded-control bg-accent font-semibold text-accent-ink transition-colors duration-fast hover:bg-accent/90",
        collapsed ? "w-10 self-center" : "px-4"
      )}
    >
      <Plus size={18} strokeWidth={2} aria-hidden />
      {collapsed ? null : "New analysis"}
    </a>
  );

  return (
    <nav
      aria-label="Main"
      className={cx(
        "fixed inset-y-0 left-0 z-rail flex flex-col border-r border-line-1 bg-surface-1 transition-[width] duration-base ease-std",
        collapsed ? "w-rail-collapsed" : "w-rail"
      )}
    >
      <div className={cx("flex h-topbar shrink-0 items-center", collapsed ? "justify-center" : "justify-between pl-4 pr-2")}>
        <a href={href.home()} aria-label="SportsPostureAnalysis home" className="flex items-center rounded-control">
          <Wordmark compact={collapsed} />
        </a>
        {!collapsed && !forceCollapsed ? (
          <button
            type="button"
            aria-label="Collapse navigation"
            onClick={() => railCollapsedStore.set(true)}
            className="inline-flex h-8 w-8 min-h-target min-w-target items-center justify-center rounded-control text-ink-3 hover:bg-surface-3 hover:text-ink-1"
          >
            <PanelLeftClose size={18} strokeWidth={1.75} />
          </button>
        ) : null}
      </div>
      <div className={cx("flex flex-col pb-3 pt-1", collapsed ? "px-3" : "px-3")}>
        {collapsed ? (
          <Tooltip content="New analysis" placement="right-start">
            {newLink}
          </Tooltip>
        ) : (
          newLink
        )}
      </div>
      <ul className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-2">
        {PRIMARY_NAV.map((item) => (
          <li key={item.id}>
            <RailLink item={item} active={isActive(item, route)} collapsed={collapsed} />
          </li>
        ))}
      </ul>
      <ul className="flex flex-col gap-0.5 border-t border-line-1 px-3 py-3">
        {SECONDARY_NAV.map((item) => (
          <li key={item.id}>
            <RailLink item={item} active={isActive(item, route)} collapsed={collapsed} />
          </li>
        ))}
        <li className={cx("pt-1", collapsed && "flex justify-center")}>
          <EngineStatus compact={collapsed} />
        </li>
        {collapsed && !forceCollapsed ? (
          <li className="flex justify-center pt-1">
            <button
              type="button"
              aria-label="Expand navigation"
              onClick={() => railCollapsedStore.set(false)}
              className="inline-flex h-8 w-8 min-h-target min-w-target items-center justify-center rounded-control text-ink-3 hover:bg-surface-3 hover:text-ink-1"
            >
              <PanelLeftOpen size={18} strokeWidth={1.75} />
            </button>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
