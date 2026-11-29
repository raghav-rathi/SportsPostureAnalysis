/**
 * Page title, breadcrumbs and back link, set by each page and shown by the shell (top bar on desktop,
 * header on phones). The shell also writes `document.title` as "<title> · SPA" (spec 5, U41).
 */
import { useEffect, useSyncExternalStore } from "react";

export interface Crumb {
  label: string;
  href: string;
}

export interface PageMeta {
  title: string;
  /** Breadcrumbs before the title on desktop ("Library / 25 Nov nets"). */
  crumbs?: Crumb[];
  /** Back target on phones; defaults to the last crumb. */
  back?: Crumb | null;
  /** Full document title when it should differ from the visible title. */
  documentTitle?: string;
}

let current: PageMeta | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Set the page title and breadcrumbs while the calling page is mounted. */
export function usePageMeta(meta: PageMeta): void {
  const key = JSON.stringify(meta);
  useEffect(() => {
    const value: PageMeta = JSON.parse(key);
    current = value;
    emit();
    return () => {
      if (current && JSON.stringify(current) === key) {
        current = null;
        emit();
      }
    };
  }, [key]);
}

export function usePageMetaValue(): PageMeta | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => current
  );
}

export const APP_SHORT_NAME = "SPA";
