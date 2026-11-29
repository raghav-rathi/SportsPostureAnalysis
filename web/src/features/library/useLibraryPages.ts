import { useEffect, useRef } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { LibraryQuery, LibraryResponse } from "../../lib/types";

const PAGE = 48;

/**
 * Library pages with cursor paging. The key starts with "library", so every mutation that invalidates
 * the library list (tags, delete, restore, new uploads) refreshes it too.
 */
export function useLibraryPages(query: Omit<LibraryQuery, "cursor" | "limit">) {
  return useInfiniteQuery({
    queryKey: ["library", "pages", query],
    queryFn: ({ pageParam }) => api.library({ ...query, cursor: pageParam, limit: PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: LibraryResponse) => last.next_cursor,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

/**
 * Calls `onReach` while the sentinel is on screen. Re-checks after each load, so a short filtered page
 * keeps loading until the sentinel leaves the viewport or there is nothing more.
 */
export function useInfiniteSentinel(onReach: () => void, enabled: boolean, deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onReach);
  cb.current = onReach;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && cb.current(), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);
  return ref;
}
