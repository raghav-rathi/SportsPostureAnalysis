import { ArrowLeft } from "lucide-react";
import { cx } from "../ui";
import type { Crumb, PageMeta } from "./pageMeta";
import { canGoBack, goBack } from "./router";

/** The page's declared parent: `meta.back`, else the last crumb. */
export function backTarget(meta: PageMeta): Crumb | null {
  return meta.back ?? (meta.crumbs?.length ? meta.crumbs[meta.crumbs.length - 1] : null);
}

/**
 * The shell's back control. It returns to the previous in-app page of this tab when there is one (a review
 * step that opened a drill goes back to that step), else to the declared parent, so a cold deep link and a
 * home-screen app without browser Back still land somewhere sensible. The href stays the parent, so
 * middle-click and open-in-new-tab work.
 */
export function BackLink({ target, variant, className }: { target: Crumb; variant: "icon" | "text"; className?: string }) {
  const viaHistory = canGoBack();
  const label = viaHistory ? "Back" : target.label;
  return (
    <a
      href={target.href}
      aria-label={variant === "icon" ? (viaHistory ? "Back" : `Back to ${target.label}`) : undefined}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        goBack(target.href);
      }}
      className={cx(
        variant === "icon"
          ? "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-1 hover:bg-accent-soft"
          : "inline-flex min-h-target items-center gap-1.5 text-sm text-ink-3 transition-colors duration-fast hover:text-ink-1",
        className
      )}
    >
      <ArrowLeft size={variant === "icon" ? 20 : 14} strokeWidth={1.5} aria-hidden />
      {variant === "text" ? label : null}
    </a>
  );
}
