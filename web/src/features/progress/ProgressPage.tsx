import { useMemo } from "react";
import { SlidersHorizontal } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, useQueryParam } from "../../app/router";
import { formatDate } from "../../lib/format";
import { dropSuperseded } from "../../lib/metrics";
import { useDictionary, usePlan, useProgress } from "../../lib/queries";
import type { BallView, BowlerSummary } from "../../lib/types";
import { viewTitle } from "../../lib/vocabulary";
import { Button, Disclosure, ErrorState, LinkButton, Popover, Select, SmallMultiples } from "../../ui";
import { useSampleBowlerIds } from "../../lib/bowler";
import { BowlerGate, PageSkeleton } from "./BowlerGate";
import { BackendChangeBadge, MetricExplorer, MetricPicker, referenceOf } from "./MetricExplorer";
import { KEY_METRICS, RANGES, RANGE_LABEL, baselineOf, ballOrder, cutoffFor, measuredPoints, sessionGroups, viewCounts, visibleSeries, type RangeKey } from "./progressModel";
import { SeasonRecap } from "./SeasonRecap";
import { SpeedHistory } from "./SpeedHistory";
import { TrackDots, type MetricTrack } from "./TrackDots";

export default function ProgressPage() {
  usePageMeta({ title: "Progress", description: "How your numbers change over time. Only balls filmed from the same spot are compared." });
  return <BowlerGate what="Progress">{(bowler) => <ProgressView bowler={bowler} />}</BowlerGate>;
}

const VIEWS: BallView[] = ["side_on", "behind", "front_on", "oblique", "fused"];

function ProgressView({ bowler }: { bowler: BowlerSummary }) {
  const q = useProgress(bowler.id, { limit: 500 });
  const dict = useDictionary();
  const plan = usePlan(bowler.id);
  const sampleBowler = useSampleBowlerIds().isSample(bowler);
  const [rangeParam, setRange] = useQueryParam<RangeKey>("range", "all", RANGES);
  const [viewParam, setView] = useQueryParam<string>("view", "");
  const [metricParam, setMetric] = useQueryParam<string>("metric", "");

  const deliveries = useMemo(() => q.data?.deliveries ?? [], [q.data]);
  const views = useMemo(() => viewCounts(deliveries), [deliveries]);
  const view: BallView | null = (VIEWS as string[]).includes(viewParam) ? (viewParam as BallView) : (views[0]?.view ?? null);
  const cutoff = cutoffFor(rangeParam);

  const order = useMemo(() => (view ? ballOrder(deliveries, view, cutoff) : new Map<string, number>()), [deliveries, view, cutoff]);
  const tracks = useMemo<MetricTrack[]>(() => {
    if (!q.data || !view) return [];
    const byKey = new Map((dict.data ?? []).map((d) => [d.key, d]));
    const all = visibleSeries(q.data.series).map((s) => {
      const points = measuredPoints(s.points, order);
      const groups = sessionGroups(points);
      const d = byKey.get(s.metric_key) ?? null;
      return { series: s, dict: d, label: d?.plain_label || d?.label || s.label, points, groups, base: baselineOf(groups) };
    });
    // One track per quantity: an older key is dropped when its replacement has points too.
    return dropSuperseded(all, dict.data, (t) => t.series.metric_key, (t) => t.points.length > 0);
  }, [q.data, dict.data, view, order]);

  const orderDates = useMemo(() => {
    const m = new Map<number, string>();
    for (const d of deliveries) {
      const o = order.get(d.id);
      if (o !== undefined) m.set(o, d.created_at);
    }
    return m;
  }, [deliveries, order]);

  const ranked = useMemo(
    () => tracks.filter((t) => t.points.length > 0).sort((a, b) => rank(a.series.metric_key) - rank(b.series.metric_key) || b.points.length - a.points.length),
    [tracks]
  );
  // Opens on the focus from the plan, else the first measured number with a published range.
  const focusKey = plan.data?.focus?.metric_key ?? null;
  const selected =
    tracks.find((t) => t.series.metric_key === metricParam) ??
    tracks.find((t) => t.series.metric_key === focusKey && t.points.length > 0) ??
    ranked.find((t) => referenceOf(t) !== null) ??
    ranked[0] ??
    null;
  const isFocus = !!selected && selected.series.metric_key === focusKey;
  const others = ranked.filter((t) => t.points.length >= 2 && t !== selected).slice(0, 6);

  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />;

  const sameDay = new Set([...orderDates.values()].map((iso) => iso.slice(0, 10))).size < 2;
  const xFormat = (v: number) => {
    const iso = Number.isInteger(v) ? orderDates.get(v) : undefined;
    return iso ? (sameDay ? `Ball ${v}` : formatDate(iso)) : "";
  };
  const truncated = q.data.next_cursor !== null;
  const ballsInView = order.size;
  const enough = !!selected && selected.points.length >= 2;
  const viewWord = view ? viewTitle(view).toLowerCase() : "one spot";
  const filterCount = (viewParam ? 1 : 0) + (rangeParam !== "all" ? 1 : 0);

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-2">
        <div className="flex items-end gap-2">
          <MetricPicker track={selected} tracks={tracks} onPick={(key) => setMetric(key)} />
          <Popover
            label="Filter progress"
            placement="bottom-end"
            width={300}
            trigger={(p) => (
              <Button {...p} variant="secondary" icon={<SlidersHorizontal size={16} strokeWidth={1.5} />} aria-label={filterCount ? `Filter, ${filterCount} on` : "Filter"}>
                <span className="hidden sm:inline">Filter</span>
                {filterCount ? <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ink-1 px-1.5 text-label text-accent-ink">{filterCount}</span> : null}
              </Button>
            )}
          >
            <div className="flex flex-col gap-4">
              <Select
                label="Camera view"
                value={view ?? ""}
                onChange={(e) => setView(e.target.value)}
                placeholder={views.length ? undefined : "No balls yet"}
                options={views.map((v) => ({ value: v.view, label: `${viewTitle(v.view)} (${v.n})` }))}
                hint="Only balls from the same view are compared."
              />
              <Select label="Dates" value={rangeParam} onChange={(e) => setRange(e.target.value as RangeKey)} options={RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))} />
            </div>
          </Popover>
        </div>
        <p className="text-label text-ink-3 tabular">
          {[isFocus ? "Your focus" : null, sampleBowler ? "Sample balls" : null, view ? viewTitle(view) : null, RANGE_LABEL[rangeParam], `${ballsInView} ${ballsInView === 1 ? "ball" : "balls"}`]
            .filter(Boolean)
            .join(" · ")}
          {truncated ? ` · newest ${deliveries.length} of ${q.data.total}` : ""}
        </p>
      </div>

      {selected && enough ? (
        <MetricExplorer track={selected} view={view} xFormat={xFormat} />
      ) : (
        <div className="flex flex-col items-start gap-4">
          <p className="max-w-[60ch] text-lg text-ink-2">
            {deliveries.length === 0
              ? `Progress needs at least two balls filmed from the same spot, and ${bowler.name.split(" ")[0]} has none yet.`
              : `Progress needs at least two balls filmed ${viewWord} with this number measured${selected ? `, and there ${selected.points.length === 1 ? "is 1" : `are ${selected.points.length}`} so far` : ""}.`}
          </p>
          <LinkButton href={href.capture()} variant="primary">
            Analyse a ball
          </LinkButton>
          {selected && deliveries.length > 0 ? <div className="w-full pt-4"><MetricExplorer track={selected} view={view} xFormat={xFormat} /></div> : null}
        </div>
      )}

      {others.length ? (
        <Disclosure label="More numbers at a glance">
          <SmallMultiples
            minPanelWidth={280}
            className="pt-2"
            panels={others.map((t) => ({
              id: t.series.metric_key,
              title: t.label,
              href: href.progress({ metric: t.series.metric_key, view: viewParam || undefined, range: rangeParam === "all" ? undefined : rangeParam }),
              subtitle: `${t.points.length} balls in ${t.groups.length} session${t.groups.length === 1 ? "" : "s"}`,
              content: (
                <div className="flex flex-col gap-2">
                  <BackendChangeBadge track={t} className="self-start" />
                  <TrackDots track={t} height={120} xFormat={xFormat} compact />
                </div>
              ),
            }))}
          />
        </Disclosure>
      ) : null}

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
