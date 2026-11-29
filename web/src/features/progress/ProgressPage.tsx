import { useEffect, useMemo, useRef } from "react";
import { LineChart, Video } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, useQueryParam } from "../../app/router";
import { formatDate } from "../../lib/format";
import { useDictionary, useProgress } from "../../lib/queries";
import type { BallView, BowlerSummary } from "../../lib/types";
import { viewTitle } from "../../lib/vocabulary";
import { ChangeBadge, EmptyState, ErrorState, LinkButton, Section, Segmented, Select, SmallMultiples } from "../../ui";
import { BowlerGate, PageSkeleton } from "./BowlerGate";
import { MetricExplorer } from "./MetricExplorer";
import {
  KEY_METRICS,
  RANGES,
  RANGE_LABEL,
  baselineOf,
  ballOrder,
  cutoffFor,
  measuredPoints,
  sessionGroups,
  viewCounts,
  visibleSeries,
  type RangeKey,
} from "./progressModel";
import { SeasonRecap } from "./SeasonRecap";
import { SpeedHistory } from "./SpeedHistory";
import { TrackDots, type MetricTrack } from "./TrackDots";

export default function ProgressPage() {
  usePageMeta({ title: "Progress" });
  return <BowlerGate what="Progress">{(bowler) => <ProgressView bowler={bowler} />}</BowlerGate>;
}

const VIEWS: BallView[] = ["side_on", "behind", "front_on", "oblique", "fused"];

function ProgressView({ bowler }: { bowler: BowlerSummary }) {
  const q = useProgress(bowler.id, { limit: 500 });
  const dict = useDictionary();
  const [rangeParam, setRange] = useQueryParam<RangeKey>("range", "all", RANGES);
  const [viewParam, setView] = useQueryParam<string>("view", "");
  const [metricParam, setMetric] = useQueryParam<string>("metric", "");
  const explorerRef = useRef<HTMLDivElement>(null);

  const deliveries = useMemo(() => q.data?.deliveries ?? [], [q.data]);
  const views = useMemo(() => viewCounts(deliveries), [deliveries]);
  const view: BallView | null = (VIEWS as string[]).includes(viewParam) ? (viewParam as BallView) : (views[0]?.view ?? null);
  const cutoff = cutoffFor(rangeParam);

  const tracks = useMemo<MetricTrack[]>(() => {
    if (!q.data || !view) return [];
    const order = ballOrder(deliveries, view, cutoff);
    const byKey = new Map((dict.data ?? []).map((d) => [d.key, d]));
    return visibleSeries(q.data.series).map((s) => {
      const points = measuredPoints(s.points, order);
      const groups = sessionGroups(points);
      const d = byKey.get(s.metric_key) ?? null;
      return { series: s, dict: d, label: d?.plain_label || d?.label || s.label, points, groups, base: baselineOf(groups) };
    });
  }, [q.data, dict.data, deliveries, view, cutoff]);

  const orderDates = useMemo(() => {
    if (!view) return new Map<number, string>();
    const order = ballOrder(deliveries, view, cutoff);
    const m = new Map<number, string>();
    for (const d of deliveries) {
      const o = order.get(d.id);
      if (o !== undefined) m.set(o, d.created_at);
    }
    return m;
  }, [deliveries, view, cutoff]);

  const keyTracks = useMemo(() => {
    const eligible = tracks.filter((t) => t.points.length >= 2);
    const ranked = [...eligible].sort((a, b) => rank(a.series.metric_key) - rank(b.series.metric_key) || b.points.length - a.points.length);
    return ranked.slice(0, 6);
  }, [tracks]);

  const selected = tracks.find((t) => t.series.metric_key === metricParam) ?? keyTracks[0] ?? tracks.find((t) => t.points.length > 0) ?? null;

  // A panel link changes `metric`: bring the explorer into view.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (metricParam) explorerRef.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [metricParam]);

  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />;

  if (deliveries.length === 0) {
    return (
      <EmptyState
        icon={<LineChart size={24} strokeWidth={1.75} />}
        title="No balls to track yet"
        body={`Progress shows ${bowler.name}'s numbers over time against their own baseline. Film a few balls from the same angle to start.`}
        action={
          <LinkButton href={href.capture()} variant="primary" icon={<Video size={16} />}>
            New analysis
          </LinkButton>
        }
      />
    );
  }

  const sameDay = new Set([...orderDates.values()].map((iso) => iso.slice(0, 10))).size < 2;
  const xFormat = (v: number) => {
    const iso = Number.isInteger(v) ? orderDates.get(v) : undefined;
    return iso ? (sameDay ? `Ball ${v}` : formatDate(iso)) : "";
  };
  const truncated = q.data.next_cursor !== null;

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <p className="max-w-[64ch] text-base text-ink-2">
          Each ball with its likely range, against {bowler.name.split(" ")[0]}&apos;s own recent sessions. Only balls filmed from the same angle are compared.
          {truncated ? ` Showing the newest ${deliveries.length} of ${q.data.total} balls.` : ""}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="Camera view"
            value={view ?? ""}
            onChange={(e) => setView(e.target.value)}
            options={views.map((v) => ({ value: v.view, label: `${viewTitle(v.view)} (${v.n})` }))}
            containerClassName="min-w-[200px]"
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink-2">Dates</span>
            <Segmented<RangeKey> label="Dates" value={rangeParam} onChange={(r) => setRange(r)} options={RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))} />
          </div>
        </div>
      </div>

      <div ref={explorerRef} className="scroll-mt-20">
        {selected ? (
          <MetricExplorer
            track={selected}
            tracks={tracks}
            view={view}
            xFormat={xFormat}
            onPick={(key) => setMetric(key)}
            bowlerId={bowler.id}
          />
        ) : (
          <EmptyState
            compact
            icon={<LineChart size={20} strokeWidth={1.75} />}
            title={`Nothing measured from ${view ? viewTitle(view).toLowerCase() : "this view"} in this range`}
            body="Pick a longer date range or another camera view."
          />
        )}
      </div>

      <Section
        id="overview"
        title="Key numbers at a glance"
        description={view ? `${viewTitle(view)}, ${RANGE_LABEL[rangeParam].toLowerCase()}. The shaded band is the mean of the previous sessions before the latest one.` : undefined}
      >
        {keyTracks.length ? (
          <SmallMultiples
            minPanelWidth={300}
            panels={keyTracks.map((t) => ({
              id: t.series.metric_key,
              title: t.label,
              href: href.progress({ metric: t.series.metric_key, view: view ?? undefined, range: rangeParam === "all" ? undefined : rangeParam }),
              subtitle: `${t.points.length} balls in ${t.groups.length} session${t.groups.length === 1 ? "" : "s"}`,
              content: (
                <div className="flex flex-col gap-2">
                  <ChangeBadge size="sm" current={t.base.latest} previous={t.base.baseline} unit={t.series.unit} className="self-start" />
                  <TrackDots track={t} height={132} xFormat={xFormat} compact />
                </div>
              ),
            }))}
          />
        ) : (
          <EmptyState
            compact
            title="Needs at least two measured balls from one angle"
            body="Trends start once two balls filmed from the same camera position have the same number measured."
          />
        )}
      </Section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <SpeedHistory bowler={bowler} cutoff={cutoff} />
        <SeasonRecap bowler={bowler} deliveries={deliveries} cutoff={cutoff} rangeLabel={RANGE_LABEL[rangeParam]} />
      </div>
    </div>
  );
}

function rank(key: string): number {
  const i = KEY_METRICS.indexOf(key);
  return i < 0 ? KEY_METRICS.length : i;
}
