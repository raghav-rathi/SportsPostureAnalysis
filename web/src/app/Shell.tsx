import { Suspense, useEffect, useId, useRef } from "react";
import { BackLink, backTarget } from "./BackLink";
import { useBreakpoint } from "../lib/media";
import { PageHeader, PageTabs, Skeleton, cx } from "../ui";
import { AppBar } from "./AppBar";
import { ErrorBoundary } from "./ErrorBoundary";
import { sectionFor } from "./nav";
import { APP_SHORT_NAME, usePageMetaValue, type PageMeta } from "./pageMeta";
import { PhoneHeader, TabBar } from "./PhoneChrome";
import { SampleNotice } from "./SampleNotice";
import { ROUTES } from "./routes";
import { useRoute } from "./router";

function PageFallback() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-4">
      <Skeleton height={160} />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton height={120} />
        <Skeleton height={120} />
        <Skeleton height={120} />
      </div>
    </div>
  );
}

/**
 * The app shell (spec 4): the top bar on 768 px and wider, the phone header plus bottom tab bar below that.
 * On "page" and "full" layouts it draws the page header from `usePageMeta` and the section tabs (spec 4.3).
 * Sets document.title per route, moves focus to the page h1 on navigation, and lazy-loads each page.
 */
export function Shell() {
  const route = useRoute();
  const bp = useBreakpoint();
  const titleId = useId();
  const def = ROUTES[route.name];
  const pageMeta = usePageMetaValue();
  const meta: PageMeta = pageMeta ?? { title: def.title(route) };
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
  const srTitle = (
    <h1 id={titleId} tabIndex={-1} data-keymap-passive className="sr-only">
      {meta.title}
    </h1>
  );

  if (def.layout === "bare") {
    return (
      <main ref={mainRef} id="main" className="min-h-dvh bg-surface-1">
        {srTitle}
        {content}
      </main>
    );
  }

  const phone = bp === "phone";
  const fixed = def.layout === "fixed";
  const showHeader = !fixed && !meta.hideHeader;
  const section = sectionFor(route.name);
  const back = backTarget(meta);
  // Exactly one element carries the page h1 id: the page header, else the phone header, else a hidden h1.
  const phoneHeaderIsTitle = phone && !showHeader;

  return (
    <div className="min-h-dvh bg-surface-0">
      <button
        type="button"
        onClick={() => mainRef.current?.focus()}
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:left-3 focus-visible:top-3 focus-visible:z-toast focus-visible:rounded-control focus-visible:bg-accent focus-visible:px-4 focus-visible:py-2 focus-visible:text-accent-ink"
      >
        Skip to content
      </button>
      <div className={cx("flex min-w-0 flex-col", fixed && !phone ? "h-dvh" : "min-h-dvh")}>
        {phone ? (
          <PhoneHeader meta={meta} titleId={titleId} titleIsHeading={phoneHeaderIsTitle} />
        ) : (
          <AppBar route={route.name} wide={def.layout !== "page"} />
        )}
        {!fixed && route.name !== "home" ? <SampleNotice wide={def.layout !== "page"} /> : null}
        <main
          ref={mainRef}
          id="main"
          tabIndex={-1}
          className={cx(
            "min-w-0 flex-1 focus-visible:outline-none",
            fixed
              ? cx("w-full", phone ? "pb-tabbar" : "min-h-0 overflow-hidden")
              : cx("w-full px-gutter pb-tabbar pt-8 md:pt-12", def.layout === "page" && "mx-auto max-w-content")
          )}
        >
          {showHeader ? (
            <div className="mb-8 md:mb-10">
              {back && !phone ? <BackLink target={back} variant="text" className="mb-4" /> : null}
              <PageHeader titleId={titleId} eyebrow={meta.eyebrow} title={meta.title} description={meta.description} actions={meta.actions} />
              {section ? (
                <PageTabs
                  className="mt-8"
                  label={section.label}
                  items={section.tabs.map((t) => ({ id: t.id, label: t.label, href: t.href, current: t.isCurrent(route) }))}
                />
              ) : null}
            </div>
          ) : phoneHeaderIsTitle ? null : (
            srTitle
          )}
          {content}
        </main>
      </div>
      {phone ? <TabBar route={route.name} /> : null}
    </div>
  );
}
