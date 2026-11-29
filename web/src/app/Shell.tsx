import { Suspense, useEffect, useId, useRef } from "react";
import { useBreakpoint } from "../lib/media";
import { Skeleton, ThemeScope, cx } from "../ui";
import { ErrorBoundary } from "./ErrorBoundary";
import { APP_SHORT_NAME, usePageMetaValue, type PageMeta } from "./pageMeta";
import { PhoneHeader, TabBar } from "./PhoneChrome";
import { Rail } from "./Rail";
import { ROUTES, type Layout } from "./routes";
import { useRoute } from "./router";
import { TopBar } from "./TopBar";
import { railCollapsedStore } from "../lib/prefs";

function PageFallback() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-4 py-2">
      <Skeleton height={28} width="40%" />
      <Skeleton height={160} />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton height={120} />
        <Skeleton height={120} />
        <Skeleton height={120} />
      </div>
    </div>
  );
}

const MAIN_CLASS: Record<Exclude<Layout, "bare">, string> = {
  page: "mx-auto w-full max-w-content px-gutter pt-6 pb-tabbar",
  full: "w-full px-gutter pt-6 pb-tabbar",
  fixed: "w-full",
};

/**
 * The app shell (spec 5): desktop rail plus top bar, tablet collapsed rail, phone header plus bottom tab bar.
 * Sets document.title per route, moves focus to the page title on navigation, and lazy-loads each page.
 */
export function Shell() {
  const route = useRoute();
  const bp = useBreakpoint();
  const titleId = useId();
  const def = ROUTES[route.name];
  const pageMeta = usePageMetaValue();
  const meta: PageMeta = pageMeta ?? { title: def.title(route) };
  const railCollapsed = railCollapsedStore.use();
  const mainRef = useRef<HTMLElement>(null);
  const firstPath = useRef(true);

  useEffect(() => {
    document.title = `${meta.documentTitle ?? meta.title} · ${APP_SHORT_NAME}`;
  }, [meta.title, meta.documentTitle]);

  // On navigation: scroll to top and move focus to the page title, so screen readers hear the new page.
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    mainRef.current?.scrollTo?.({ top: 0 });
    document.getElementById(titleId)?.focus({ preventScroll: true });
  }, [route.location.path, titleId]);

  const Page = def.page;
  const content = (
    <ErrorBoundary resetKey={route.location.path}>
      <Suspense fallback={<PageFallback />}>
        <Page />
      </Suspense>
    </ErrorBoundary>
  );

  if (def.layout === "bare") {
    const bare = (
      <main ref={mainRef} id="main" className="min-h-dvh bg-surface-1">
        <h1 id={titleId} tabIndex={-1} data-keymap-passive className="sr-only">
          {meta.title}
        </h1>
        {content}
      </main>
    );
    return def.theme ? <ThemeScope theme={def.theme}>{bare}</ThemeScope> : bare;
  }

  const phone = bp === "phone";
  const fixed = def.layout === "fixed" && !phone;
  const railWidth = bp === "tablet" || railCollapsed ? "var(--rail-collapsed)" : "var(--rail-expanded)";

  return (
    <div className="min-h-dvh bg-surface-0">
      <button
        type="button"
        onClick={() => mainRef.current?.focus()}
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:left-3 focus-visible:top-3 focus-visible:z-toast focus-visible:rounded-control focus-visible:bg-accent focus-visible:px-4 focus-visible:py-2 focus-visible:text-accent-ink"
      >
        Skip to content
      </button>
      {phone ? null : <Rail route={route.name} forceCollapsed={bp === "tablet"} />}
      <div
        className={cx("flex min-w-0 flex-col transition-[padding] duration-base ease-std", fixed ? "h-dvh" : "min-h-dvh")}
        style={{ paddingLeft: phone ? 0 : railWidth }}
      >
        {phone ? <PhoneHeader meta={meta} titleId={titleId} isHome={route.name === "home"} /> : <TopBar meta={meta} titleId={titleId} />}
        <main
          ref={mainRef}
          id="main"
          tabIndex={-1}
          className={cx("min-w-0 flex-1 bg-surface-1 focus-visible:outline-none", fixed ? "min-h-0 overflow-hidden" : MAIN_CLASS[def.layout === "fixed" ? "fixed" : def.layout], phone && def.layout === "fixed" && "pb-tabbar")}
        >
          {content}
        </main>
      </div>
      {phone ? <TabBar route={route.name} /> : null}
    </div>
  );
}
