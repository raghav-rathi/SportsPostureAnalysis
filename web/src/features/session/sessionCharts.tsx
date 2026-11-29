/**
 * Session charts: the release-point cloud with its spread, the drift small multiples, ball speed, the front
 * foot and the crease, and the pitch map. Every number carries its range; missing charts say why and how to
 * unlock them.
 */
import { useMemo, type ReactNode } from "react";
import { href } from "../../app/router";
import { displayUnit, formatNumber, useFormat } from "../../lib/format";
import type { BallCard, SessionDrift, SessionSummaryResponse } from "../../lib/types";
import { LENGTH_ZONE_NOTE } from "../../lib/vocabulary";
import { Card, IntervalDots, MetricValue, PitchMap, Refusal, ScatterEllipse, SmallMultiples, Tag, type IntervalDot, type SmallMultiplePanel } from "../../ui";
import { useMetricNames } from "../library/ballCards";

const TIGHT_UNITS: Record<string, true> = { "°": true, "%": true, "°/s": true };
const unitSuffix = (u: string) => (!u ? "" : TIGHT_UNITS[u] ? u : ` ${u}`);
const ballFormat = (v: number) => (Number.isInteger(v) ? `Ball ${v}` : "");

/** Interval dots converted to the user's units. */
function useDots() {
  const fmt = useFormat();
  return (rows: Array<{ id: string; order: number; value: number | null; ci_low: number | null; ci_high: number | null; label?: string }>, serverUnit: string) => {
    const du = displayUnit(serverUnit, fmt.units);
    const points: IntervalDot[] = rows
      .filter((r) => r.value !== null && r.ci_low !== null && r.ci_high !== null)
      .map((r) => ({
        id: r.id,
        x: r.order,
        value: du.convert(r.value!),
        ci_low: du.convert(Math.min(r.ci_low!, r.ci_high!)),
        ci_high: du.convert(Math.max(r.ci_low!, r.ci_high!)),
        label: r.label,
        href: href.ball(r.id),
      }));
    return { points, unit: unitSuffix(du.unit), decimals: du.decimals };
  };
}

function ChartCard({ id, title, description, aside, children, className }: { id: string; title: string; description?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card as="section" aria-labelledby={`${id}-title`} className={className}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="text-title text-ink-1">
            {title}
          </h3>
          {description ? <p className="mt-1 max-w-[60ch] text-sm text-ink-3">{description}</p> : null}
        </div>
        {aside}
      </div>
      {children}
    </Card>
  );
}

/** Where the bowling hand let go, ball to ball, with the session spread. */
export function ReleaseCard({ data, order }: { data: SessionSummaryResponse; order: Map<string, number> }) {
  const fmt = useFormat();
  const rc = data.release_cloud;
  // A one-sided bound that rounds to zero would read as perfect (spec 9.4), so it reads "below measurement noise".
  const belowNoise = !!rc.spread_cm?.one_sided && !(rc.spread_cm.ci_high !== null && rc.spread_cm.ci_high >= 0.5);
  const lenUnit = displayUnit("m", fmt.units);
  const scatter = useMemo(
    () =>
      rc.points.map((p) => ({
        id: p.delivery_id,
        x: p.side_m,
        y: p.height_m,
        label: `Ball ${order.get(p.delivery_id) ?? "?"}`,
        href: href.ball(p.delivery_id),
        ellipse: p.ellipse95 ? { semi_major: p.ellipse95.semi_major_m, semi_minor: p.ellipse95.semi_minor_m, angle_deg: p.ellipse95.angle_deg } : null,
      })),
    [rc.points, order]
  );
  const centre = rc.centroid ?? (rc.points.length ? { side_m: mean(rc.points.map((p) => p.side_m)), height_m: mean(rc.points.map((p) => p.height_m)) } : null);
  const group =
    rc.session_ellipse95 && centre
      ? {
          cx: centre.side_m,
          cy: centre.height_m,
          ellipse: { semi_major: rc.session_ellipse95.semi_major_m, semi_minor: rc.session_ellipse95.semi_minor_m, angle_deg: rc.session_ellipse95.angle_deg },
          label: "Session, 95% of release points",
        }
      : null;

  const spread =
    rc.spread_cm && belowNoise ? (
      <div className="flex flex-col gap-1">
        <span className="text-label text-ink-3">Release spread</span>
        <span className="text-title text-ink-1">Below measurement noise</span>
        <span className="max-w-[28ch] text-caption text-ink-3">The points sat closer together than this setup can measure.</span>
      </div>
    ) : rc.spread_cm ? (
      <MetricValue
        variant="tile"
        label="Release spread"
        metric={{ value: rc.spread_cm.value, ci_low: rc.spread_cm.ci_low, ci_high: rc.spread_cm.ci_high, unit: "cm" }}
        oneSided={rc.spread_cm.one_sided ? "upper" : null}
        footer={rc.spread_cm.one_sided ? <p className="text-caption text-ink-3">Within measurement noise, so only an upper bound is honest.</p> : null}
      />
    ) : null;

  return (
    <ChartCard id="release" title="Release point, ball to ball" description="Where the hand let go, seen from the camera. Tap a point to open that ball." aside={spread}>
      {scatter.length >= 1 ? (
        <ScatterEllipse
          ariaLabel={`Release points for ${scatter.length} balls, side offset against height`}
          points={scatter}
          group={group}
          height={300}
          xLabel={`Side offset (${lenUnit.unit})`}
          yLabel={`Height (${lenUnit.unit})`}
          format={(v) => formatNumber(lenUnit.convert(v), 2)}
        />
      ) : (
        <Refusal
          label="Release point"
          reason="No ball here has a measured release point yet. It needs a calibrated, complete clip."
          unlockSection="calibration"
          unlockHint="Keep both sets of stumps and the creases in view so the pitch can be calibrated."
        />
      )}
      {!rc.spread_cm && scatter.length > 0 ? (
        <p className="mt-3 text-sm text-ink-3">Spread needs at least three balls from the same camera with a measured release point.</p>
      ) : rc.spread_cm?.note && !belowNoise ? (
        <p className="mt-3 text-sm text-ink-3">{rc.spread_cm.note}</p>
      ) : null}
    </ChartCard>
  );
}

export function SpeedCard({ data, order }: { data: SessionSummaryResponse; order: Map<string, number> }) {
  const dots = useDots();
  const speed = dots(
    data.speeds.map((s) => ({ id: s.delivery_id, order: order.get(s.delivery_id) ?? 0, value: s.value, ci_low: s.ci_low, ci_high: s.ci_high, label: `Ball ${order.get(s.delivery_id) ?? "?"}` })),
    "km/h"
  );
  return (
    <ChartCard id="speed" title="Ball speed">
      {speed.points.length ? (
        <IntervalDots
          ariaLabel="Ball speed per ball with likely ranges"
          points={speed.points}
          unit={speed.unit}
          height={160}
          xFormat={ballFormat}
          yFormat={(v) => formatNumber(v, speed.decimals)}
        />
      ) : (
        <Refusal variant="inline" reason="No ball here has a measured speed. Film from behind the bowler and mark the bounce on the ball page." unlockSection="behind" />
      )}
    </ChartCard>
  );
}

export function CreaseCard({ data, order }: { data: SessionSummaryResponse; order: Map<string, number> }) {
  const dots = useDots();
  const crease = dots(
    data.crease.map((c) => ({ id: c.delivery_id, order: order.get(c.delivery_id) ?? 0, value: c.margin_cm, ci_low: c.ci_low, ci_high: c.ci_high, label: `Ball ${order.get(c.delivery_id) ?? "?"}` })),
    "cm"
  );
  return (
    <ChartCard id="crease" title="Front foot and the crease" description="How far the front heel landed behind the popping crease. A practice guide, not an umpire's call.">
      {crease.points.length ? (
        <IntervalDots
          ariaLabel="Front heel distance behind the popping crease per ball"
          points={crease.points}
          unit={crease.unit}
          height={160}
          xFormat={ballFormat}
          yFormat={(v) => formatNumber(v, crease.decimals)}
        />
      ) : (
        <Refusal variant="inline" reason="Needs a calibrated side-on clip with the popping crease in view." unlockSection="calibration" />
      )}
    </ChartCard>
  );
}

export function PitchCard({ data, order }: { data: SessionSummaryResponse; order: Map<string, number> }) {
  if (!data.pitch_map.length) return null;
  return (
    <ChartCard id="pitch" title="Where the balls pitched" description={LENGTH_ZONE_NOTE}>
      <div className="mx-auto max-w-md">
        <PitchMap
          ariaLabel={`Bounce points for ${data.pitch_map.length} balls`}
          points={data.pitch_map.map((p) => ({ id: p.delivery_id, length_m: p.x_m, line_m: p.z_m, label: `Ball ${order.get(p.delivery_id) ?? "?"}`, href: href.ball(p.delivery_id) }))}
          height={360}
        />
      </div>
    </ChartCard>
  );
}

function mean(v: number[]): number {
  return v.reduce((a, b) => a + b, 0) / v.length;
}

/** Words for the backend's drift verdict. */
const DRIFT_TAG = {
  real_drift: { tone: "accent" as const, word: "Real drift" },
  no_detectable_drift: { tone: "neutral" as const, word: "No clear drift" },
  insufficient: { tone: "sample" as const, word: "Not enough balls" },
};

export function DriftMultiples({ drift, order }: { drift: SessionDrift[]; order: Map<string, number> }) {
  const dots = useDots();
  const fmt = useFormat();
  const names = useMetricNames();
  const panels: SmallMultiplePanel[] = drift.map((d) => {
    const s = dots(
      d.points.map((p) => ({ id: p.delivery_id, order: order.get(p.delivery_id) ?? p.order, value: p.value, ci_low: p.ci_low, ci_high: p.ci_high, label: `Ball ${order.get(p.delivery_id) ?? p.order}` })),
      d.unit
    );
    const tag = DRIFT_TAG[d.trend.verdict];
    // The slope is a number, so it carries its interval; without one it is not shown.
    const slopeText =
      d.trend.verdict === "real_drift" && d.trend.slope_per_ball !== null
        ? fmt.metric({ value: d.trend.slope_per_ball, ci_low: d.trend.ci_low, ci_high: d.trend.ci_high, unit: d.unit })
        : null;
    const slope = slopeText ? `${d.trend.slope_per_ball! > 0 ? "+" : ""}${slopeText.valueWithUnit} per ball, ${slopeText.interval}` : null;
    return {
      id: d.metric_key,
      title: names(d.metric_key, d.label),
      href: href.metric(d.metric_key),
      aside: <Tag tone={tag.tone}>{tag.word}</Tag>,
      subtitle: slope ?? undefined,
      content: (
        <div className="flex flex-col gap-2">
          {s.points.length ? (
            <IntervalDots
              ariaLabel={`${d.label} per ball with likely ranges`}
              points={s.points}
              unit={s.unit}
              height={140}
              xFormat={(v) => (Number.isInteger(v) ? String(v) : "")}
              yFormat={(v) => formatNumber(v, s.decimals)}
            />
          ) : (
            <p className="text-sm text-ink-3">No ball has this measured with a range.</p>
          )}
          {d.trend.plain ? <p className="text-caption text-ink-3">{d.trend.plain}</p> : null}
        </div>
      ),
    };
  });
  return <SmallMultiples panels={panels} minPanelWidth={300} />;
}

/** Ball order in the session: oldest first, matching "Ball 1, Ball 2". */
export function ballOrder(balls: BallCard[]): Map<string, number> {
  const sorted = [...balls].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return new Map(sorted.map((b, i) => [b.id, i + 1]));
}
