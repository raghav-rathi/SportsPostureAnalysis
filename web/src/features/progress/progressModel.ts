/**
 * Pure helpers for Progress: filtering by view and date range, ball order, session means and the bowler's own
 * baseline (spec 7.6, 9.3). Nothing here derives a status: change verdicts go through ChangeBadge's rule.
 */
import { sigmaFromInterval, type IntervalLike } from "../../lib/stats";
import type { BallView, ProgressPoint, ProgressResponse, ProgressSeries } from "../../lib/types";

export type RangeKey = "30d" | "90d" | "365d" | "all";
export const RANGES: RangeKey[] = ["30d", "90d", "365d", "all"];
export const RANGE_LABEL: Record<RangeKey, string> = { "30d": "30 days", "90d": "90 days", "365d": "12 months", all: "All time" };
const RANGE_DAYS: Record<RangeKey, number | null> = { "30d": 30, "90d": 90, "365d": 365, all: null };

/** Never shown: the ICC elbow verdict (`icc_elbow_legality_verdict`) is permanently refused (AGENTS.md). */
const HIDDEN_PREFIX = "icc_";

/** Order of the overview panels; the first eligible ones in the chosen view are shown. */
export const KEY_METRICS = [
  "runup_speed_mps",
  "front_knee_br_deg",
  "front_knee_change_ffc_br_deg",
  "trunk_flexion_br_deg",
  "stride_length_pct_stature",
  "release_height_m",
  "release_hand_height_m",
  "arm_angle_release_deg",
  "shoulder_counter_rotation_deg",
  "bfc_to_ffc_ms",
  "ffc_to_br_ms",
  "thorax_lat_flex_br_deg",
  "head_fall_away_ffc_to_br_deg",
  "release_side_m",
  "max_hip_shoulder_sep_deg",
  "com_ffc_speed_mps",
];

export interface MeasuredPoint {
  delivery_id: string;
  session_id: string;
  created_at: string;
  view: BallView;
  value: number;
  ci_low: number;
  ci_high: number;
  /** Chronological ball order within the filtered set (1-based). */
  order: number;
}

export function visibleSeries(series: ProgressSeries[]): ProgressSeries[] {
  return series.filter((s) => !s.metric_key.startsWith(HIDDEN_PREFIX));
}

export function cutoffFor(range: RangeKey, now = Date.now()): number | null {
  const days = RANGE_DAYS[range];
  return days === null ? null : now - days * 86_400_000;
}

/** Ball order (oldest first) over the deliveries that pass the filters, so every chart shares one x axis. */
export function ballOrder(deliveries: ProgressResponse["deliveries"], view: BallView, cutoff: number | null): Map<string, number> {
  const kept = deliveries
    .filter((d) => d.view === view && (cutoff === null || Date.parse(d.created_at) >= cutoff))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return new Map(kept.map((d, i) => [d.id, i + 1]));
}

export function measuredPoints(points: ProgressPoint[], order: Map<string, number>): MeasuredPoint[] {
  const out: MeasuredPoint[] = [];
  for (const p of points) {
    const o = order.get(p.delivery_id);
    if (o === undefined || p.value === null || p.ci_low === null || p.ci_high === null) continue;
    out.push({ ...p, value: p.value, ci_low: p.ci_low, ci_high: p.ci_high, order: o });
  }
  return out.sort((a, b) => a.order - b.order);
}

export interface SessionGroup {
  session_id: string;
  points: MeasuredPoint[];
  x0: number;
  x1: number;
  mean: number;
}

export function sessionGroups(points: MeasuredPoint[]): SessionGroup[] {
  const map = new Map<string, MeasuredPoint[]>();
  for (const p of points) map.set(p.session_id, [...(map.get(p.session_id) ?? []), p]);
  return [...map.entries()]
    .map(([session_id, pts]) => ({
      session_id,
      points: pts,
      x0: Math.min(...pts.map((p) => p.order)),
      x1: Math.max(...pts.map((p) => p.order)),
      mean: pts.reduce((s, p) => s + p.value, 0) / pts.length,
    }))
    .sort((a, b) => a.x0 - b.x0);
}

/**
 * Mean of a set of balls with the standard error of that mean. The SE is the larger of the spread-based SE
 * and the measurement SE (each ball's own sigma), so a tight cluster of uncertain balls is not over-trusted.
 */
export interface MeanInterval extends IntervalLike {
  n: number;
  se: number | null;
}

export function meanInterval(points: MeasuredPoint[]): MeanInterval {
  const n = points.length;
  if (n === 0) return { value: null, ci_low: null, ci_high: null, n: 0, se: null };
  const mean = points.reduce((s, p) => s + p.value, 0) / n;
  const measSe = Math.sqrt(points.reduce((s, p) => s + sigmaFromInterval(p.ci_low, p.ci_high) ** 2, 0)) / n;
  const sd = n > 1 ? Math.sqrt(points.reduce((s, p) => s + (p.value - mean) ** 2, 0) / (n - 1)) : 0;
  const se = Math.max(measSe, n > 1 ? sd / Math.sqrt(n) : 0);
  return { value: mean, ci_low: mean - 1.96 * se, ci_high: mean + 1.96 * se, n, se };
}

/** Sessions that form the baseline: the last N sessions before the latest one. */
export const BASELINE_SESSIONS = 3;

export interface BaselineView {
  latest: MeanInterval | null;
  baseline: MeanInterval | null;
  sessionsUsed: number;
}

export function baselineOf(groups: SessionGroup[]): BaselineView {
  if (groups.length === 0) return { latest: null, baseline: null, sessionsUsed: 0 };
  const latest = meanInterval(groups[groups.length - 1].points);
  const prior = groups.slice(Math.max(0, groups.length - 1 - BASELINE_SESSIONS), groups.length - 1);
  const pts = prior.flatMap((g) => g.points);
  return { latest, baseline: pts.length >= 2 ? meanInterval(pts) : null, sessionsUsed: prior.length };
}

export function viewCounts(deliveries: ProgressResponse["deliveries"]): Array<{ view: BallView; n: number }> {
  const m = new Map<BallView, number>();
  for (const d of deliveries) if (d.view !== "unknown") m.set(d.view, (m.get(d.view) ?? 0) + 1);
  return [...m.entries()].map(([view, n]) => ({ view, n })).sort((a, b) => b.n - a.n);
}
