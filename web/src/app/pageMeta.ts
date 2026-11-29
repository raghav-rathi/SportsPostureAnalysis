/**
 * Page header and document title, set by each page and drawn by the shell (spec 4.3). On "page" and "full"
 * layouts the shell renders the eyebrow, the title as the page <h1>, the description, the actions and the
 * section tabs. The shell also writes `document.title` as "<title> · SPA".
 */
import { useEffect, useSyncExternalStore, type ReactNode } from "react";

export interface Crumb {
  label: string;
  href: string;
}

export interface PageMeta {
  title: string;
  /** Mono stamp above the title ("LEARN THE ACTION"). */
  eyebrow?: string;
  /** One sentence that says what the page is for (max 640 px). */
  description?: string;
  /** Buttons on the right of the title. Keep it to one primary at most. */
  actions?: ReactNode;
  /** The page draws its own header; the shell keeps a screen-reader-only <h1>. */
  hideHeader?: boolean;
  /** Breadcrumbs, shown as a back link above the header. */
  crumbs?: Crumb[];
  /** Back target on phones; defaults to the last crumb. */
  back?: Crumb | null;
  /** Full document title when it should differ from the visible title. */
  documentTitle?: string;
}

let current: PageMeta | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * Set the page header while the calling page is mounted. `actions` is a React node, so it is compared by
 * identity: the serialisable fields are compared by value.
 */
export function usePageMeta(meta: PageMeta): void {
  const { actions, ...data } = meta;
  const key = JSON.stringify(data);
  useEffect(() => {
    const value: PageMeta = { ...JSON.parse(key), actions };
    current = value;
    emit();
    return () => {
      if (current === value) {
        current = null;
        emit();
      }
    };
  }, [key, actions]);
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
