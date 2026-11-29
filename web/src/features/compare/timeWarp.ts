/**
 * Compare timing (spec 7.5). Each clip's frames carry a time in ms relative to its own front-foot landing.
 * A is the master clock. B's time is mapped from A's by one of three rules:
 * - "ffc" or "br": a constant offset so the chosen event lines up; everything else runs in real time.
 * - "warp": piecewise-linear between the shared events (back-foot landing, front-foot landing, release,
 *   follow-through), so both clips reach every event together. Outside the first and last shared event B
 *   runs in real time (slope 1) from that event.
 * Mixed frame rates need nothing special: the mapping is in ms and each side shows its nearest frame.
 */
import type { Archetype, BiomechanicalFactSheet, EventKey, TelemetryV2 } from "../../lib/types";

export type SyncMode = "ffc" | "br" | "warp";
export const WARP_EVENTS: EventKey[] = ["bfc", "ffc", "br", "ft"];

export interface ClipTiming {
  /** ms relative to the clip's own front-foot landing, one per analysis frame. */
  times: number[];
  /** Event times in ms (same timebase), when detected. */
  events: Partial<Record<EventKey, number>>;
  /** Event analysis frames. */
  eventFrames: Partial<Record<EventKey, number>>;
  /** 1-sigma timing uncertainty per event in ms (frame quantisation at least). */
  eventSigmaMs: Partial<Record<EventKey, number>>;
  fps: number;
}

function interpTime(times: number[], frame: number): number {
  const i = Math.max(0, Math.min(times.length - 1, Math.floor(frame)));
  const j = Math.min(times.length - 1, i + 1);
  const k = frame - i;
  return times[i] + (times[j] - times[i]) * (j === i ? 0 : k);
}

/** Frame times for a telemetry clip, synthesised from fps when the array is missing or short. */
function clipTimes(n: number, fps: number, rel: number[] | undefined, ffcFrame: number | null): number[] {
  if (rel && rel.length >= n && rel.slice(0, n).every((v) => Number.isFinite(v))) return rel.slice(0, n);
  const f0 = ffcFrame ?? 0;
  return Array.from({ length: n }, (_, i) => ((i - f0) * 1000) / fps);
}

export function timingFromTelemetry(t: TelemetryV2, fs: BiomechanicalFactSheet | null): ClipTiming {
  const n = Math.max(1, t.num_frames || t.joints3d_world_m.length || 1);
  const fps = t.analysis_fps > 0 ? t.analysis_fps : t.proxy_fps > 0 ? t.proxy_fps : 30;
  const ev = fs?.events;
  const raw: Partial<Record<EventKey, { frame_idx: number; frame_float: number; timing_uncertainty_ms: number } | null>> = {
    bfc: ev?.bfc,
    ffc: ev?.ffc,
    uah: ev?.uah,
    br: ev?.br,
    ft: ev?.ft_peak,
  };
  const times = clipTimes(n, fps, t.time_rel_ffc_ms, raw.ffc?.frame_idx ?? null);
  const quant = 1000 / fps / Math.sqrt(12);
  const out: ClipTiming = { times, events: {}, eventFrames: {}, eventSigmaMs: {}, fps };
  for (const key of Object.keys(raw) as EventKey[]) {
    const e = raw[key];
    if (!e || !Number.isFinite(e.frame_idx) || e.frame_idx < 0 || e.frame_idx >= n) continue;
    const ff = Number.isFinite(e.frame_float) ? Math.min(n - 1, Math.max(0, e.frame_float)) : e.frame_idx;
    out.eventFrames[key] = e.frame_idx;
    out.events[key] = interpTime(times, ff);
    out.eventSigmaMs[key] = Math.max(quant, Number.isFinite(e.timing_uncertainty_ms) ? e.timing_uncertainty_ms : 0);
  }
  return out;
}

/** Archetype events arrive as frames (`bfc_frame`, ...); it has no follow-through event. */
export function timingFromArchetype(a: Archetype & { events?: Record<string, number | null> }): ClipTiming {
  const times = a.time_rel_ffc_ms;
  const fps = a.fps && a.fps > 0 ? a.fps : 120;
  const out: ClipTiming = { times, events: {}, eventFrames: {}, eventSigmaMs: {}, fps };
  const ev = a.events ?? {};
  const map: Array<[EventKey, string]> = [
    ["bfc", "bfc_frame"],
    ["ffc", "ffc_frame"],
    ["uah", "uah_frame"],
    ["br", "br_frame"],
    ["ft", "ft_frame"],
  ];
  for (const [key, field] of map) {
    const f = ev[field];
    if (typeof f !== "number" || f < 0 || f >= times.length) continue;
    out.eventFrames[key] = f;
    out.events[key] = times[f];
    out.eventSigmaMs[key] = 0;
  }
  return out;
}

export interface Knot {
  key: EventKey;
  a: number;
  b: number;
}

export interface TimeMap {
  mode: SyncMode;
  /** The events both clips share that the map honours (one for ffc and br). */
  knots: Knot[];
  /** True when the requested mode could be honoured; false when an event is missing on one side. */
  exact: boolean;
  aToB: (tA: number) => number;
  bToA: (tB: number) => number;
}

function piecewise(knots: Array<[number, number]>): (t: number) => number {
  return (t: number) => {
    const first = knots[0];
    const last = knots[knots.length - 1];
    if (t <= first[0]) return first[1] + (t - first[0]);
    if (t >= last[0]) return last[1] + (t - last[0]);
    for (let i = 1; i < knots.length; i++) {
      const [x0, y0] = knots[i - 1];
      const [x1, y1] = knots[i];
      if (t <= x1) return y0 + ((t - x0) * (y1 - y0)) / (x1 - x0);
    }
    return last[1] + (t - last[0]);
  };
}

export function buildTimeMap(A: ClipTiming, B: ClipTiming, mode: SyncMode): TimeMap {
  if (mode === "warp") {
    const knots: Knot[] = [];
    for (const key of WARP_EVENTS) {
      const a = A.events[key];
      const b = B.events[key];
      if (a === undefined || b === undefined) continue;
      const prev = knots[knots.length - 1];
      // Keep the map strictly increasing on both sides; an out-of-order event is dropped, not forced.
      if (prev && (a <= prev.a || b <= prev.b)) continue;
      knots.push({ key, a, b });
    }
    if (knots.length >= 2) {
      return {
        mode,
        knots,
        exact: knots.length === WARP_EVENTS.filter((k) => A.events[k] !== undefined && B.events[k] !== undefined).length,
        aToB: piecewise(knots.map((k) => [k.a, k.b])),
        bToA: piecewise(knots.map((k) => [k.b, k.a])),
      };
    }
    // Fewer than two shared events: fall back to the one we have (or front-foot landing).
    const fallback = buildTimeMap(A, B, knots[0]?.key === "br" ? "br" : "ffc");
    return { ...fallback, mode, exact: false };
  }
  const key: EventKey = mode;
  const a = A.events[key];
  const b = B.events[key];
  const exact = a !== undefined && b !== undefined;
  const offset = exact ? b - a : 0;
  return {
    mode,
    knots: exact ? [{ key, a, b }] : [],
    exact,
    aToB: (t) => t + offset,
    bToA: (t) => t - offset,
  };
}

/** Nearest frame to a time, and whether the time lies outside the clip (by more than half a frame). */
export function frameAtTime(times: number[], t: number): { frame: number; outside: boolean } {
  const n = times.length;
  if (n === 0) return { frame: 0, outside: true };
  const half = n > 1 ? Math.abs(times[1] - times[0]) / 2 : 0;
  if (t <= times[0]) return { frame: 0, outside: t < times[0] - half };
  if (t >= times[n - 1]) return { frame: n - 1, outside: t > times[n - 1] + half };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return { frame: t - times[lo] <= times[hi] - t ? lo : hi, outside: false };
}

/** Local pace of B against A at time tA (1 = real time). */
export function paceAt(map: TimeMap, tA: number): number {
  const d = 2;
  return (map.aToB(tA + d) - map.aToB(tA - d)) / (2 * d);
}

export interface PhaseRatio {
  key: string;
  from: EventKey;
  to: EventKey;
  aMs: number;
  bMs: number;
  /** 95% half-widths from event timing uncertainty. */
  aHalf: number;
  bHalf: number;
  ratio: number;
  ratioLo: number;
  ratioHi: number;
}

const PHASES: Array<[EventKey, EventKey]> = [
  ["bfc", "ffc"],
  ["ffc", "br"],
  ["br", "ft"],
];

/** Phase durations on each side and B's duration as a multiple of A's, with 95% ranges. */
export function phaseRatios(A: ClipTiming, B: ClipTiming): PhaseRatio[] {
  const out: PhaseRatio[] = [];
  for (const [from, to] of PHASES) {
    const a0 = A.events[from];
    const a1 = A.events[to];
    const b0 = B.events[from];
    const b1 = B.events[to];
    if (a0 === undefined || a1 === undefined || b0 === undefined || b1 === undefined) continue;
    const aMs = a1 - a0;
    const bMs = b1 - b0;
    if (aMs <= 0 || bMs <= 0) continue;
    const aSd = Math.hypot(A.eventSigmaMs[from] ?? 0, A.eventSigmaMs[to] ?? 0);
    const bSd = Math.hypot(B.eventSigmaMs[from] ?? 0, B.eventSigmaMs[to] ?? 0);
    const ratio = bMs / aMs;
    const rSd = ratio * Math.hypot(aSd / aMs, bSd / bMs);
    out.push({
      key: `${from}_${to}`,
      from,
      to,
      aMs,
      bMs,
      aHalf: 1.96 * aSd,
      bHalf: 1.96 * bSd,
      ratio,
      ratioLo: Math.max(0, ratio - 1.96 * rSd),
      ratioHi: ratio + 1.96 * rSd,
    });
  }
  return out;
}
