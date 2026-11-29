import { href } from "../../app/router";
import { displayUnit, formatDate } from "../../lib/format";
import { useUnits } from "../../lib/prefs";
import type { MetricDictionaryEntry, ProgressSeries } from "../../lib/types";
import { IntervalDots } from "../../ui";
import type { BaselineView, MeasuredPoint, SessionGroup } from "./progressModel";

/** One metric's points in the chosen view and range, plus its session means and the bowler's baseline. */
export interface MetricTrack {
  series: ProgressSeries;
  dict: MetricDictionaryEntry | null;
  label: string;
  points: MeasuredPoint[];
  groups: SessionGroup[];
  base: BaselineView;
}

/** IntervalDots for one track, in the user's units, with session means and the baseline band. */
export function TrackDots({
  track,
  height,
  xFormat,
  compact,
  reference,
}: {
  track: MetricTrack;
  height: number;
  xFormat: (v: number) => string;
  compact?: boolean;
  reference?: { lo: number; hi: number; label: string } | null;
}) {
  const units = useUnits();
  const du = displayUnit(track.series.unit, units);
  const b = track.base.baseline;
  const multi = track.groups.length > 1;
  return (
    <IntervalDots
      ariaLabel={`${track.label}, each ball with its likely range`}
      height={height}
      unit={du.unit === "°" ? "°" : ` ${du.unit}`}
      xFormat={xFormat}
      yFormat={(v) => (Math.abs(v) >= 10 ? v.toFixed(0) : String(Number(v.toFixed(2))))}
      points={track.points.map((p) => ({
        id: p.delivery_id,
        x: p.order,
        value: du.convert(p.value),
        ci_low: du.convert(p.ci_low),
        ci_high: du.convert(p.ci_high),
        label: formatDate(p.created_at),
        href: compact ? undefined : href.ball(p.delivery_id),
      }))}
      means={multi ? track.groups.map((g) => ({ x0: g.x0 - 0.3, x1: g.x1 + 0.3, value: du.convert(g.mean) })) : []}
      baseline={
        b && b.ci_low != null && b.ci_high != null
          ? {
              lo: du.convert(b.ci_low),
              hi: du.convert(b.ci_high),
              label: `Your baseline, ${track.base.sessionsUsed} earlier session${track.base.sessionsUsed === 1 ? "" : "s"}`,
            }
          : null
      }
      reference={reference ? { lo: du.convert(reference.lo), hi: du.convert(reference.hi), label: reference.label } : null}
    />
  );
}
