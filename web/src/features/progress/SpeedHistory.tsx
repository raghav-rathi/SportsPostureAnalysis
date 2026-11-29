import { useEffect } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { href } from "../../app/router";
import { api } from "../../lib/api";
import { displayUnit, formatDate } from "../../lib/format";
import { useJuniorBests, useUnits } from "../../lib/prefs";
import type { BowlerSummary, LibraryResponse } from "../../lib/types";
import { ageBandShort } from "../../lib/vocabulary";
import { Card, CardHeader, ErrorState, IntervalDots, MetricValue, Refusal, Skeleton } from "../../ui";
import { isYoungJunior } from "./BowlerGate";

/** The library caps a page at 200 balls. */
const PAGE = 200;
/** All-time history stops after this many pages (1000 balls); the chart then says it shows the newest. */
const MAX_PAGES = 5;

/**
 * Ball speed over time, and the personal best only where more is clearly better (spec 7.6). For U11 to U15
 * there is no best banner unless Settings opts in; the history stays visible as plain data with ranges.
 */
export function SpeedHistory({ bowler, cutoff }: { bowler: BowlerSummary; cutoff: number | null }) {
  const units = useUnits();
  const optIn = useJuniorBests();
  // Newest first, so the latest balls always load; older pages follow until the date range is covered.
  const q = useInfiniteQuery({
    queryKey: ["library", "speed-history", bowler.id],
    queryFn: ({ pageParam }) => api.library({ bowler_id: bowler.id, has_speed: true, sort: "newest", cursor: pageParam, limit: PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: LibraryResponse) => last.next_cursor,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const pages = q.data?.pages ?? [];
  const loaded = pages.flatMap((p) => p.items);
  const oldest = loaded.length ? Date.parse(loaded[loaded.length - 1].created_at) : null;
  const needMore = !!q.hasNextPage && pages.length < MAX_PAGES && (cutoff === null || oldest === null || oldest >= cutoff);
  const { fetchNextPage, isFetchingNextPage } = q;
  useEffect(() => {
    if (needMore && !isFetchingNextPage) void fetchNextPage();
  }, [needMore, isFetchingNextPage, fetchNextPage]);
  const truncated = !!q.hasNextPage && pages.length >= MAX_PAGES && (cutoff === null || oldest === null || oldest >= cutoff);
  const du = displayUnit("km/h", units);
  const junior = isYoungJunior(bowler.age_band);
  const showBest = !junior || optIn;

  const balls = loaded
    .filter((b) => b.speed_kmh && (cutoff === null || Date.parse(b.created_at) >= cutoff))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const best = balls.reduce<(typeof balls)[number] | null>((m, b) => (!m || (b.speed_kmh?.value ?? 0) > (m.speed_kmh?.value ?? 0) ? b : m), null);

  return (
    <Card as="section" aria-labelledby="speed-title">
      <CardHeader level={2} title={<span id="speed-title">Ball speed</span>} subtitle="From balls filmed behind the bowler with the bounce marked" />
      {q.isLoading ? (
        <Skeleton height={180} className="rounded-control" />
      ) : q.error ? (
        <ErrorState compact error={q.error} onRetry={() => q.refetch()} />
      ) : balls.length === 0 ? (
        <Refusal
          reason="No ball speed measured in this date range."
          unlockHint="Film from behind the bowler at 60 fps or more, calibrate the pitch, then mark the bounce on the Ball tab."
          unlockSection="behind"
        />
      ) : (
        <div className="flex flex-col gap-5">
          {showBest && best?.speed_kmh ? (
            <div className="flex flex-wrap items-end justify-between gap-4 rounded-control bg-surface-1 p-4">
              <MetricValue variant="tile" metric={{ ...best.speed_kmh, unit: "km/h" }} label={truncated ? `Best of the newest ${balls.length}` : "Best measured"} countUp={false} />
              <a href={href.ball(best.id, { tab: "ball" })} className="text-sm text-ink-2 underline-offset-2 hover:text-ink-1 hover:underline">
                {best.label || "That ball"}, {formatDate(best.created_at)}
              </a>
              {balls.length > 1 ? (
                <p className="w-full text-caption text-ink-3">The best is the highest measured value. When ranges overlap, the balls may not differ in real speed.</p>
              ) : null}
            </div>
          ) : junior ? (
            <p className="flex gap-2 rounded-control bg-surface-1 p-3 text-sm text-ink-2">
              <Gauge size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
              <span>
                For {ageBandShort(bowler.age_band)} bowlers this page shows speed as plain history, without a personal-best banner. A parent or coach can turn bests on in{" "}
                <a href={href.settings("privacy")} className="text-ink-1 underline underline-offset-2">
                  Settings
                </a>
                .
              </span>
            </p>
          ) : null}
          <IntervalDots
            ariaLabel="Ball speed per ball, with likely ranges"
            height={180}
            unit={` ${du.unit}`}
            xFormat={(v) => (Number.isInteger(v) && balls[v - 1] ? formatDate(balls[v - 1].created_at) : "")}
            yFormat={(v) => v.toFixed(0)}
            points={balls.map((b, i) => ({
              id: b.id,
              x: i + 1,
              value: du.convert(b.speed_kmh!.value),
              ci_low: du.convert(b.speed_kmh!.ci_low),
              ci_high: du.convert(b.speed_kmh!.ci_high),
              label: `${b.label}, ${formatDate(b.created_at)}`,
              href: href.ball(b.id, { tab: "ball" }),
            }))}
          />
          {truncated ? <p className="text-caption text-ink-3">Showing the newest {balls.length} balls with a measured speed.</p> : null}
        </div>
      )}
    </Card>
  );
}
