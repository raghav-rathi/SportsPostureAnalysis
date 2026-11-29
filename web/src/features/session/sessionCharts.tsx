/**
 * The session hero (release cloud, spread, pitch map, speed strip, crease margins) and the drift
 * small multiples. Every number carries its range; missing panels say why and how to unlock them.
 */
import { useMemo } from "react";
import { href } from "../../app/router";
import { displayUnit, formatNumber, useFormat } from "../../lib/format";
import type { BallCard, SessionDrift, SessionSummaryResponse } from "../../lib/types";
import { LENGTH_ZONE_NOTE } from "../../lib/vocabulary";
import {
  IntervalDots,
  MetricValue,
  PitchMap,
  Refusal,
  ScatterEllipse,
  SmallMultiples,
  Tag,
  type IntervalDot,
  type SmallMultiplePanel,
} from "../../ui";
import { useMetricNames } from "../library/ballCards";

const TIGHT_UNITS: Record<string, true> = { "°": true, "%": true, "°/s": true };
const unitSuffix = (u: string) => (!u ? "" : TIGHT_UNITS[u] ? u : ` ${u}`);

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

export function ConsistencyHero({ data, order }: { data: SessionSummaryResponse; order: Map<string, number> }) {
  const fmt = useFormat();
  const dots = useDots();
  const rc = data.release_cloud;
  // A one-sided bound that rounds to zero would read as perfect (spec 9.4), so it reads "below measurement noise".
  const belowNoise = !!rc.spread_cm?.one_sided && !(rc.spread_cm.ci_high !== null && rc.spread_cm.ci_high >= 0.5);
  const lenFmt = (v: number) => formatNumber(displayUnit("m", fmt.units).convert(v), 2);
  const label = (id: string) => `Ball ${order.get(id) ?? "?"}`;

  const scatter = useMemo(
    () =>
      rc.points.map((p) => ({
        id: p.delivery_id,
        x: p.side_m,
        y: p.height_m,
        label: label(p.delivery_id),
        href: href.ball(p.delivery_id),
        ellipse: p.ellipse95 ? { semi_major: p.ellipse95.semi_major_m, semi_minor: p.ellipse95.semi_minor_m, angle_deg: p.ellipse95.angle_deg } : null,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const speed = dots(
    data.speeds.map((s) => ({ id: s.delivery_id, order: order.get(s.delivery_id) ?? 0, value: s.value, ci_low: s.ci_low, ci_high: s.ci_high, label: label(s.delivery_id) })),
    "km/h"
  );
  const crease = dots(
    data.crease.map((c) => ({ id: c.delivery_id, order: order.get(c.delivery_id) ?? 0, value: c.margin_cm, ci_low: c.ci_low, ci_high: c.ci_high, label: label(c.delivery_id) })),
    "cm"
  );
  const ballFormat = (v: number) => (Number.isInteger(v) ? `Ball ${v}` : "");

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className="card-surface flex min-w-0 flex-col gap-4 p-5" aria-labelledby="cloud-title">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-label text-ink-3">Consistency</div>
            <h2 id="cloud-title" className="mt-1 text-title text-ink-1">
              Release point, ball to ball
            </h2>
            <p className="mt-1 max-w-[52ch] text-sm text-ink-3">
              Where the bowling hand let go, seen from the camera. Each ellipse is that ball&apos;s likely range; tap a point to open the ball.
            </p>
          </div>
          {rc.spread_cm && belowNoise ? (
            <div className="flex flex-col gap-1">
              <div className="text-sm text-ink-3">Release spread</div>
              <div className="text-title text-ink-1">Below measurement noise</div>
              <p className="max-w-[28ch] text-caption text-ink-3">The release points sat closer together than this setup can resolve, so no size is given.</p>
            </div>
          ) : rc.spread_cm ? (
            <MetricValue
              variant="hero"
              label="Release spread"
              metric={{ value: rc.spread_cm.value, ci_low: rc.spread_cm.ci_low, ci_high: rc.spread_cm.ci_high, unit: "cm" }}
              oneSided={rc.spread_cm.one_sided ? "upper" : null}
              footer={rc.spread_cm.one_sided ? <p className="text-caption text-ink-3">Within measurement noise, so only an upper bound is honest.</p> : null}
            />
          ) : null}
        </div>
        {scatter.length >= 1 ? (
          <ScatterEllipse
            ariaLabel={`Release points for ${scatter.length} balls, side offset against height`}
            points={scatter}
            group={group}
            height={320}
            xLabel={`Side offset (${displayUnit("m", fmt.units).unit})`}
            yLabel={`Height (${displayUnit("m", fmt.units).unit})`}
            format={lenFmt}
          />
        ) : (
          <Refusal
            label="Release point"
            reason="No ball in this session has a measured release point yet. It needs a calibrated, complete clip."
            unlockSection="calibration"
            unlockHint="Keep both sets of stumps and the creases in view so the pitch can be calibrated."
          />
        )}
        {!rc.spread_cm && scatter.length > 0 ? (
          <p className="text-sm text-ink-3">Spread needs at least three balls from the same camera with a measured release point.</p>
        ) : rc.spread_cm?.note && !belowNoise ? (
          <p className="text-sm text-ink-3">{rc.spread_cm.note}</p>
        ) : null}
      </section>

      <div className="flex min-w-0 flex-col gap-4">
        <section className="card-surface p-5" aria-labelledby="speed-title">
          <h3 id="speed-title" className="text-lg text-ink-1">
            Ball speed
          </h3>
          {speed.points.length ? (
            <IntervalDots
              ariaLabel="Ball speed per ball with likely ranges"
              points={speed.points}
              unit={speed.unit}
              height={150}
              xFormat={ballFormat}
              yFormat={(v) => formatNumber(v, speed.decimals)}
            />
          ) : (
            <Refusal
              variant="inline"
              reason="No ball here has a measured speed. Speed needs a behind-the-bowler clip with the bounce marked on the Ball tab."
              unlockSection="behind"
              className="mt-2"
            />
          )}
        </section>
        <section className="card-surface p-5" aria-labelledby="crease-title">
          <h3 id="crease-title" className="text-lg text-ink-1">
            Front foot and the crease
          </h3>
          <p className="mt-0.5 text-sm text-ink-3">How far the front heel landed behind the popping crease. A practice estimate, not an umpiring call.</p>
          {crease.points.length ? (
            <IntervalDots
              ariaLabel="Front heel distance behind the popping crease per ball"
              points={crease.points}
              unit={crease.unit}
              height={150}
              xFormat={ballFormat}
              yFormat={(v) => formatNumber(v, crease.decimals)}
            />
          ) : (
            <Refusal variant="inline" reason="Needs a calibrated side-on clip with the popping crease in view." unlockSection="calibration" className="mt-2" />
          )}
        </section>
      </div>

      {data.pitch_map.length ? (
        <section className="card-surface p-5 xl:col-span-2" aria-labelledby="pitch-title">
          <h3 id="pitch-title" className="text-lg text-ink-1">
            Where the balls pitched
          </h3>
          <p className="mt-0.5 text-sm text-ink-3">{LENGTH_ZONE_NOTE}</p>
          <div className="mx-auto mt-3 max-w-md">
            <PitchMap
              ariaLabel={`Bounce points for ${data.pitch_map.length} balls`}
              points={data.pitch_map.map((p) => ({ id: p.delivery_id, length_m: p.x_m, line_m: p.z_m, label: label(p.delivery_id), href: href.ball(p.delivery_id) }))}
              height={380}
            />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function mean(v: number[]): number {
  return v.reduce((a, b) => a + b, 0) / v.length;
}

const DRIFT_TAG = {
  real_drift: { tone: "info" as const, word: "Real drift" },
  no_detectable_drift: { tone: "neutral" as const, word: "No detectable drift" },
  insufficient: { tone: "neutral" as const, word: "Not enough balls" },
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
