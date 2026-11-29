/**
 * Pure helpers shared by the inspector tabs, the charts drawer and the report: merged metric lists grouped
 * by phase, the one focus, capture summary, key-moment tiles and kinogram frames, and frame timing.
 * Nothing here derives a status word: statuses come only from the backend `verdict`.
 */
import type { FilmGuideSection } from "../../../app/router";
import type {
  BallView,
  CaptureCheck,
  CaptureCheckGrade,
  BallPayload,
  EventKey,
  MetricDictionaryEntry,
  MetricEstimate,
  MetricPhase,
  TelemetryV2,
} from "../../../lib/types";
import { dropSuperseded } from "../../../lib/metrics";
import { EVENT_ORDER, PHASE_ORDER, eventTitle } from "../../../lib/vocabulary";

export type EventFrames = Record<EventKey, number | null>;

/** The ICC verdict is permanently refused and is never listed as a number; it has its own fixed row. */
export function isListedMetricKey(key: string): boolean {
  return !/elbow_legality|icc_/i.test(key);
}

/** metrics, v5_metrics and v6_metrics merged (later wins for the same key), plus the ball metrics. */
export function mergedMetrics(detail: BallPayload): MetricEstimate[] {
  const fs = detail.fact_sheet;
  if (!fs) return [];
  const out: Record<string, MetricEstimate> = { ...fs.metrics, ...(fs.v5_metrics ?? {}), ...(fs.v6_metrics ?? {}) };
  if (fs.ball) {
    for (const m of [fs.ball.speed_kmh, fs.ball.avg_speed_kmh, fs.ball.length_from_stumps_m, fs.ball.line_from_middle_m]) {
      if (m?.key && !out[m.key]) out[m.key] = { ...m, phase: m.phase ?? "ball" };
    }
  }
  return Object.entries(out)
    .filter(([k]) => isListedMetricKey(k))
    .map(([k, m]) => ({ ...m, key: m.key || k }));
}

export function metricMap(detail: BallPayload): Record<string, MetricEstimate> {
  const map: Record<string, MetricEstimate> = {};
  for (const m of mergedMetrics(detail)) map[m.key] = m;
  return map;
}

/** Group a metric into a display phase: the backend phase, then the dictionary phase, then "other". */
export function phaseOf(m: MetricEstimate, dict?: Record<string, MetricDictionaryEntry>): MetricPhase | "other" {
  return m.phase ?? dict?.[m.key]?.phase ?? "other";
}

export function plainLabel(m: MetricEstimate, dict?: Record<string, MetricDictionaryEntry>): string {
  return m.plain_label || dict?.[m.key]?.plain_label || m.label || m.key;
}

/** A metric is measured when the backend gives a value with both bounds and does not suppress it. */
export function isMeasured(m: MetricEstimate | null | undefined): m is MetricEstimate & { value: number; ci_low: number; ci_high: number } {
  return (
    !!m &&
    !m.suppressed &&
    m.observability !== "refused" &&
    m.observability !== "unmeasurable" &&
    m.value !== null &&
    m.ci_low !== null &&
    m.ci_high !== null &&
    Number.isFinite(m.value) &&
    Number.isFinite(m.ci_low) &&
    Number.isFinite(m.ci_high)
  );
}

export interface PhaseGroup {
  phase: MetricPhase | "other";
  label: string;
  metrics: MetricEstimate[];
}

const PHASE_TITLE: Record<MetricPhase | "other", string> = {
  runup: "Run-up",
  bfc: "Back-foot landing",
  ffc: "Front-foot landing",
  release: "Release",
  follow_through: "Follow-through",
  ball: "Ball",
  timing: "Timing",
  session: "Session",
  other: "Other measures",
};

/** Grouped by phase in spec order; within a group measured rows come first, then refusals. */
export function groupByPhase(metrics: MetricEstimate[], dict?: Record<string, MetricDictionaryEntry>): PhaseGroup[] {
  const groups = new Map<MetricPhase | "other", MetricEstimate[]>();
  for (const m of metrics) {
    const p = phaseOf(m, dict);
    groups.set(p, [...(groups.get(p) ?? []), m]);
  }
  const order: Array<MetricPhase | "other"> = [...PHASE_ORDER, "other"];
  return order
    .filter((p) => groups.has(p))
    .map((p) => ({
      phase: p,
      label: PHASE_TITLE[p],
      metrics: groups.get(p)!.sort((a, b) => Number(isMeasured(b)) - Number(isMeasured(a)) || plainLabel(a, dict).localeCompare(plainLabel(b, dict))),
    }));
}

/** Film guide section that a refusal reason points at (only picks the "How to unlock" link target). */
export function unlockSectionFor(reason: string | null | undefined, view?: BallView | null): FilmGuideSection {
  const r = (reason ?? "").toLowerCase();
  if (/calibrat|stump|crease|pitch|tripod|pan/.test(r)) return "calibration";
  if (/fps|frame rate|slow.?mo|frames per/.test(r)) return "fps";
  if (/behind|rear/.test(r)) return "behind";
  if (/side.?on|side view/.test(r)) return "side_on";
  if (/front.?on/.test(r)) return "front_on";
  if (/two phones|second camera|dual/.test(r)) return "dual";
  if (/light|dark|blur/.test(r)) return "lighting";
  if (view === "behind") return "side_on";
  return "framing";
}

// ─────────────────────────────────────────────────────────────────────────────
// Capture
// ─────────────────────────────────────────────────────────────────────────────

const STORY_GRADE: Record<string, CaptureCheckGrade> = { great: "clear", partial: "fair", limited: "rough", unusable: "unusable" };

export interface CaptureSummary {
  grade: CaptureCheckGrade;
  check: CaptureCheck;
  viewLabel: string;
  fps: number;
  fpsLabel: string;
  summary: string | null;
}

/**
 * The capture card reads `fact_sheet.capture_check`. Payloads without it (older analyses) fall back to the
 * story's capture block, translated into the same shape: the backend's grade and its own reasons.
 */
export function captureSummary(detail: BallPayload): CaptureSummary | null {
  const fs = detail.fact_sheet;
  const story = detail.story;
  const fps = fs?.audit?.fps ?? story?.capture.fps ?? 0;
  if (fs?.capture_check) {
    return {
      grade: fs.capture_check.grade,
      check: fs.capture_check,
      viewLabel: story?.capture.view_label ?? "",
      fps,
      fpsLabel: story?.capture.fps_label ?? `${Math.round(fps)} fps`,
      summary: story?.capture.summary ?? null,
    };
  }
  if (!story) return null;
  const c = story.capture;
  const grade = STORY_GRADE[c.grade] ?? "rough";
  const seen = new Set<string>();
  const checks: CaptureCheck["checks"] = [];
  for (const miss of c.cannot_see) {
    if (seen.has(miss.reason_plain)) continue;
    seen.add(miss.reason_plain);
    checks.push({ id: miss.checkpoint_id, label: miss.reason_plain, status: "warn", detail: "", fix: null });
  }
  for (const w of fs?.audit?.warnings ?? []) {
    if (!seen.has(w)) {
      seen.add(w);
      checks.push({ id: `audit_${checks.length}`, label: w, status: "warn", detail: "", fix: null });
    }
  }
  const unlocks = c.next_clip_tip ? [{ label: "More checks", how: c.next_clip_tip }] : [];
  return {
    grade,
    check: { grade, checks, measured: c.measured_count, total: c.total_count, unlocks },
    viewLabel: c.view_label,
    fps,
    fpsLabel: c.fps_label,
    summary: c.summary,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Focus
// ─────────────────────────────────────────────────────────────────────────────

export interface FocusInfo {
  title: string;
  explanation: string;
  whatToTry: string;
  metricKey: string | null;
  frame: number | null;
  drillId: string | null;
}

/**
 * The one focus is the backend's top takeaway when it is a focus or watch item (a measured metric whose
 * interval clears a sourced threshold). Anything else means nothing clearly needs work.
 */
export function focusOf(detail: BallPayload): FocusInfo | null {
  const t = detail.story?.top_takeaway;
  if (!t || (t.kind !== "focus" && t.kind !== "watch")) return null;
  const cp = detail.story?.checkpoints.find((c) => c.id === t.checkpoint_id);
  return {
    title: t.title,
    explanation: t.plain_explanation,
    whatToTry: t.what_to_try,
    metricKey: cp?.metric_key ?? null,
    frame: t.frame_idx,
    drillId: t.linked_drill_id,
  };
}

/** The closest call when there is no focus (an uncertain or capture takeaway), for context only. */
export function closestCall(detail: BallPayload): { title: string; explanation: string; whatToTry: string } | null {
  const t = detail.story?.top_takeaway;
  if (!t || t.kind === "focus" || t.kind === "watch") return null;
  return { title: t.title, explanation: t.plain_explanation, whatToTry: t.what_to_try };
}

/**
 * Three to six key numbers: the focus metric, metrics with a backend verdict, then the rest of the measured ones.
 * With the dictionary, an older key for the same quantity is left out so no number shows twice.
 */
export function keyMetrics(detail: BallPayload, focusKey: string | null, max = 6, dict?: MetricDictionaryEntry[]): MetricEstimate[] {
  const all = dropSuperseded(mergedMetrics(detail), dict, (m) => m.key, isMeasured).filter(isMeasured);
  const story = detail.story;
  const priority = new Map<string, number>();
  if (focusKey) priority.set(focusKey, 0);
  story?.headline_stats.forEach((h, i) => priority.has(h.metric_key) || priority.set(h.metric_key, 1 + i * 0.01));
  story?.checkpoints.forEach((c, i) => priority.has(c.metric_key) || priority.set(c.metric_key, 2 + i * 0.01));
  const rank = (m: MetricEstimate) => {
    const p = priority.get(m.key);
    if (p !== undefined) return p;
    const status = m.verdict?.status;
    if (status && status !== "no_reference" && status !== "uncertain" && status !== "not_visible") return 3;
    if (m.observability === "high") return 4;
    return 5;
  };
  return all.sort((a, b) => rank(a) - rank(b)).slice(0, max);
}

// ─────────────────────────────────────────────────────────────────────────────
// Frames and timing
// ─────────────────────────────────────────────────────────────────────────────

/** Real time per analysis frame in ms (time_rel_ffc_ms when present, else frame / analysis fps), relative to `origin`. */
export function frameTimesRel(tel: TelemetryV2, origin: number | null): number[] {
  const n = tel.num_frames;
  const fps = tel.analysis_fps || 30;
  const rel = tel.time_rel_ffc_ms?.length === n ? tel.time_rel_ffc_ms : Array.from({ length: n }, (_, i) => (i * 1000) / fps);
  const o = origin !== null && origin >= 0 && origin < n ? rel[origin] : 0;
  return rel.map((t) => t - o);
}

/** Nearest frame to a time on the `times` axis. */
export function nearestFrame(times: number[], ms: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(times[i] - ms);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** "-110 ms" style label for a frame relative to release (or front-foot landing when release is missing). */
export function relLabel(tel: TelemetryV2 | null, events: EventFrames, frame: number): string {
  if (!tel) return `frame ${frame}`;
  const origin = events.br ?? events.ffc;
  const times = frameTimesRel(tel, origin);
  const ms = Math.round(times[frame] ?? 0);
  const ref = events.br !== null ? "release" : "front-foot landing";
  if (ms === 0) return `at ${ref}`;
  return `${ms > 0 ? "+" : "-"}${Math.abs(ms)} ms from ${ref}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Moments and kinogram
// ─────────────────────────────────────────────────────────────────────────────

export interface MomentTileModel {
  frame: number;
  keys: EventKey[];
}

/** Key positions at each event frame. Events are never moved: events sharing a frame share one tile. */
export function momentTiles(events: EventFrames): MomentTileModel[] {
  const byFrame = new Map<number, EventKey[]>();
  for (const k of EVENT_ORDER) {
    const f = events[k];
    if (f === null) continue;
    byFrame.set(f, [...(byFrame.get(f) ?? []), k]);
  }
  return [...byFrame.entries()].sort((a, b) => a[0] - b[0]).map(([frame, keys]) => ({ frame, keys }));
}

export function eventsTitle(keys: EventKey[], label: (k: EventKey, title: boolean) => string = (k) => eventTitle(k)): string {
  return keys.map((k, i) => label(k, i === 0)).join(" and ");
}

/** Eight kinogram frames: every distinct event frame, filled with evenly spaced frames across the delivery stride. */
export function kinogramFrames(events: EventFrames, numFrames: number, fps: number, count = 8): number[] {
  const keyFrames = [...new Set(EVENT_ORDER.map((k) => events[k]).filter((f): f is number => f !== null))].sort((a, b) => a - b);
  if (numFrames <= 0) return [];
  const pre = Math.max(1, Math.round(0.08 * fps));
  const post = Math.max(2, Math.round(0.16 * fps));
  const start = Math.max(0, (keyFrames[0] ?? Math.floor(numFrames * 0.2)) - pre);
  const lastKey = keyFrames[keyFrames.length - 1];
  const end = Math.min(numFrames - 1, events.ft !== null ? events.ft : (lastKey ?? Math.floor(numFrames * 0.8)) + post);
  const chosen = new Set<number>(keyFrames.slice(0, count));
  if (start < (keyFrames[0] ?? Infinity)) chosen.add(start);
  // Fill the widest gaps first so the strip reads evenly.
  let guard = 0;
  while (chosen.size < count && guard++ < 64) {
    const sorted = [...chosen, end].filter((f, i, a) => a.indexOf(f) === i).sort((a, b) => a - b);
    let gapAt = -1;
    let gap = 1;
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i + 1] - sorted[i] > gap) {
        gap = sorted[i + 1] - sorted[i];
        gapAt = i;
      }
    }
    if (!chosen.has(end)) {
      chosen.add(end);
      continue;
    }
    if (gapAt < 0) break;
    chosen.add(Math.round((sorted[gapAt] + sorted[gapAt + 1]) / 2));
  }
  return [...chosen].sort((a, b) => a - b).slice(0, count);
}

/** Bowler box over a frame range from the 2D joints (in-frame joints only), padded and fitted to `aspect` (w/h). */
export function bowlerBox(tel: TelemetryV2, frames: number[], aspect = 3 / 4, pad = 0.14): [number, number, number, number] | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const f of frames) {
    const joints = tel.joints2d_px[f];
    if (!joints) continue;
    const inFrame = tel.joint_in_frame?.[f];
    joints.forEach((p, j) => {
      if (inFrame && inFrame[j] === false) return;
      if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
      x0 = Math.min(x0, p[0]);
      y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]);
      y1 = Math.max(y1, p[1]);
    });
  }
  if (!Number.isFinite(x0)) return null;
  let w = x1 - x0;
  let h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  w *= 1 + pad * 2;
  h *= 1 + pad * 2;
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  // Keep inside the frame where possible.
  w = Math.min(w, tel.width);
  h = Math.min(h, tel.height);
  const left = Math.min(Math.max(0, cx - w / 2), Math.max(0, tel.width - w));
  const top = Math.min(Math.max(0, cy - h / 2), Math.max(0, tel.height - h));
  return [left, top, w, h];
}

/** One crop per frame, all the same size (the largest single-frame box) so the figure keeps its scale, each centred on its own bowler. */
export function kinogramBoxes(tel: TelemetryV2, frames: number[], aspect = 3 / 4): Array<[number, number, number, number] | null> {
  const own = frames.map((f) => bowlerBox(tel, [f], aspect, 0.12));
  const w = Math.max(0, ...own.map((b) => (b ? b[2] : 0)));
  const h = Math.max(0, ...own.map((b) => (b ? b[3] : 0)));
  if (!w || !h) return own;
  return own.map((b) => {
    if (!b) return null;
    const cx = b[0] + b[2] / 2;
    const cy = b[1] + b[3] / 2;
    const left = Math.min(Math.max(0, cx - w / 2), Math.max(0, tel.width - w));
    const top = Math.min(Math.max(0, cy - h / 2), Math.max(0, tel.height - h));
    return [left, top, w, h];
  });
}
