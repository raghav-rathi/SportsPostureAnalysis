/**
 * The one clock (spec principle 2): video, 3D, charts, metrics and drawings all follow this playhead.
 *
 * - requestAnimationFrame playback advancing `fps * rate` capture frames per wall-clock second, with a
 *   fractional accumulator so the integer frame never drifts.
 * - Optional loop range; without one, playback wraps the whole clip. Shuttle direction for J/K/L.
 * - Event seeking (bfc, ffc, uah, br, ft), previous and next event, and a movable time origin for the
 *   "+12 ms from release" readout.
 * - No keyboard handling here. Bind keys through the keymap with `usePlaybackKeys(regionRef)`.
 *
 * Two contexts: `usePlayback()` re-renders on every frame; `usePlaybackControls()` is stable and never
 * re-renders, for buttons and canvas code that reads `frameRef` / `subscribeFrame`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { EventKey } from "./types";
import { EVENT_ORDER, eventTitle } from "./vocabulary";
import { useKeymap, type KeyBinding } from "./keymap";

export type PlaybackRate = 0.1 | 0.25 | 0.5 | 1;
export const PLAYBACK_RATES: PlaybackRate[] = [0.1, 0.25, 0.5, 1];

export type EventFrames = Partial<Record<EventKey, number | null>>;

export interface PlaybackControls {
  setFrame: (f: number | ((prev: number) => number)) => void;
  setPlaying: (p: boolean | ((prev: boolean) => boolean)) => void;
  togglePlay: () => void;
  setRate: (r: PlaybackRate) => void;
  /** Step by whole frames and pause. */
  step: (delta: number) => void;
  /** Seek to a frame; pauses by default. */
  seek: (f: number, pause?: boolean) => void;
  seekToEvent: (key: EventKey, pause?: boolean) => boolean;
  prevEvent: () => void;
  nextEvent: () => void;
  setLoopRange: (r: [number, number] | null) => void;
  loopIn: () => void;
  loopOut: () => void;
  clearLoop: () => void;
  goStart: () => void;
  goEnd: () => void;
  /** J (-1), K (0), L (+1): pressing the same direction again moves to the next faster rate. */
  shuttle: (dir: -1 | 0 | 1) => void;
  /** Set the readout origin to the playhead, or to an event. */
  setOrigin: (origin: { frame: number } | { event: EventKey }) => void;
  /** Current frame without subscribing to re-renders. */
  frameRef: RefObject<number>;
  /** Called on every frame change; returns an unsubscribe function. */
  subscribeFrame: (listener: (frame: number) => void) => () => void;
}

export interface PlaybackState extends PlaybackControls {
  frame: number;
  numFrames: number;
  fps: number;
  playing: boolean;
  rate: PlaybackRate;
  direction: 1 | -1;
  loopRange: [number, number] | null;
  events: EventFrames;
  /** Milliseconds of the current frame from the clip start (PTS when given). */
  timeMs: number;
  /** Origin of the readout: an event key or a frame. */
  origin: { frame: number; event: EventKey | null };
  /** Milliseconds from the origin (signed). */
  msFromOrigin: number;
  /** Frame time in ms for any frame (PTS when given, else frame / fps). */
  frameTimeMs: (frame: number) => number;
}

const PlaybackStateContext = createContext<PlaybackState | null>(null);
const PlaybackControlsContext = createContext<PlaybackControls | null>(null);

const clampInt = (v: number, lo: number, hi: number) => Math.min(Math.max(Math.round(v), lo), hi);

export interface PlaybackProviderProps {
  numFrames: number;
  fps: number;
  /** Per-frame presentation times in ms (telemetry.frame_pts_ms). Falls back to frame / fps. */
  frameTimesMs?: number[] | null;
  /** Event frames (analysis frame indices). */
  events?: EventFrames;
  initialFrame?: number;
  initialRate?: PlaybackRate;
  /** Default origin event for the readout ("+12 ms from release"). */
  originEvent?: EventKey;
  autoPlay?: boolean;
  /** Called after the playhead settles on a new frame while paused (for URL `t` binding). */
  onSettledFrame?: (frame: number) => void;
  children: ReactNode;
}

export function PlaybackProvider({
  numFrames,
  fps,
  frameTimesMs,
  events = {},
  initialFrame = 0,
  initialRate = 0.25,
  originEvent = "br",
  autoPlay = false,
  onSettledFrame,
  children,
}: PlaybackProviderProps) {
  const n = Math.max(1, Math.floor(numFrames || 1));
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;

  const [frame, setFrameState] = useState(() => clampInt(initialFrame, 0, n - 1));
  const [playing, setPlayingState] = useState(autoPlay);
  const [rate, setRateState] = useState<PlaybackRate>(initialRate);
  const [loopRange, setLoopRangeState] = useState<[number, number] | null>(null);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [originState, setOriginState] = useState<{ frame: number } | { event: EventKey }>({ event: originEvent });

  const posRef = useRef(frame);
  const frameRef = useRef(frame);
  const playingRef = useRef(playing);
  const rateRef = useRef(rate);
  const loopRef = useRef(loopRange);
  const dirRef = useRef(direction);
  const eventsRef = useRef(events);
  const frameListeners = useRef(new Set<(f: number) => void>());
  playingRef.current = playing;
  rateRef.current = rate;
  loopRef.current = loopRange;
  dirRef.current = direction;
  eventsRef.current = events;

  const commitFrame = useCallback((f: number) => {
    if (f === frameRef.current) return;
    frameRef.current = f;
    setFrameState(f);
    frameListeners.current.forEach((l) => l(f));
  }, []);

  useEffect(() => {
    const c = clampInt(frameRef.current, 0, n - 1);
    posRef.current = c;
    commitFrame(c);
    setLoopRangeState((r) => (r ? [clampInt(r[0], 0, n - 1), clampInt(r[1], 0, n - 1)] : r));
  }, [n, commitFrame]);

  const setFrame = useCallback(
    (f: number | ((prev: number) => number)) => {
      const next = typeof f === "function" ? f(frameRef.current) : f;
      if (!Number.isFinite(next)) return;
      const c = clampInt(next, 0, n - 1);
      posRef.current = c;
      commitFrame(c);
    },
    [n, commitFrame]
  );

  const setPlaying = useCallback((p: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof p === "function" ? p(playingRef.current) : p;
    playingRef.current = next;
    if (!next) {
      dirRef.current = 1;
      setDirection(1);
    }
    setPlayingState(next);
  }, []);

  const togglePlay = useCallback(() => {
    dirRef.current = 1;
    setDirection(1);
    setPlaying((p) => !p);
  }, [setPlaying]);

  const setLoopRange = useCallback(
    (r: [number, number] | null) => {
      if (!r) return setLoopRangeState(null);
      const lo = clampInt(Math.min(r[0], r[1]), 0, n - 1);
      const hi = clampInt(Math.max(r[0], r[1]), 0, n - 1);
      setLoopRangeState(hi > lo ? [lo, hi] : null);
    },
    [n]
  );

  const step = useCallback(
    (delta: number) => {
      setPlaying(false);
      setFrame((f) => f + delta);
    },
    [setFrame, setPlaying]
  );

  const seek = useCallback(
    (f: number, pause = true) => {
      if (pause) setPlaying(false);
      setFrame(f);
    },
    [setFrame, setPlaying]
  );

  const eventFrames = useCallback(
    () =>
      EVENT_ORDER.map((k) => eventsRef.current[k])
        .filter((f): f is number => typeof f === "number" && Number.isFinite(f))
        .sort((a, b) => a - b),
    []
  );

  const seekToEvent = useCallback(
    (key: EventKey, pause = true) => {
      const f = eventsRef.current[key];
      if (typeof f !== "number" || !Number.isFinite(f)) return false;
      seek(f, pause);
      return true;
    },
    [seek]
  );

  const prevEvent = useCallback(() => {
    const cur = frameRef.current;
    const prev = eventFrames().filter((f) => f < cur).pop();
    if (prev !== undefined) seek(prev);
  }, [eventFrames, seek]);

  const nextEvent = useCallback(() => {
    const cur = frameRef.current;
    const next = eventFrames().find((f) => f > cur);
    if (next !== undefined) seek(next);
  }, [eventFrames, seek]);

  const loopIn = useCallback(() => {
    const cur = frameRef.current;
    const hi = loopRef.current ? loopRef.current[1] : n - 1;
    setLoopRange([cur, Math.max(hi, cur + 1)]);
  }, [n, setLoopRange]);

  const loopOut = useCallback(() => {
    const cur = frameRef.current;
    const lo = loopRef.current ? loopRef.current[0] : 0;
    setLoopRange([Math.min(lo, cur - 1), cur]);
  }, [setLoopRange]);

  const clearLoop = useCallback(() => setLoopRangeState(null), []);
  const goStart = useCallback(() => seek(loopRef.current ? loopRef.current[0] : 0), [seek]);
  const goEnd = useCallback(() => seek(loopRef.current ? loopRef.current[1] : n - 1), [seek, n]);

  const shuttle = useCallback(
    (dir: -1 | 0 | 1) => {
      if (dir === 0) return setPlaying(false);
      if (playingRef.current && dirRef.current === dir) {
        const i = PLAYBACK_RATES.indexOf(rateRef.current);
        setRateState(PLAYBACK_RATES[Math.min(PLAYBACK_RATES.length - 1, i + 1)]);
      }
      dirRef.current = dir;
      setDirection(dir);
      playingRef.current = true;
      setPlayingState(true);
    },
    [setPlaying]
  );

  const setOrigin = useCallback((o: { frame: number } | { event: EventKey }) => setOriginState(o), []);

  const subscribeFrame = useCallback((listener: (f: number) => void) => {
    frameListeners.current.add(listener);
    return () => {
      frameListeners.current.delete(listener);
    };
  }, []);

  // rAF clock
  useEffect(() => {
    if (!playing || n <= 1) return;
    let raf = 0;
    let last = performance.now();
    posRef.current = frameRef.current;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); // clamp tab-switch jumps
      last = now;
      const lr = loopRef.current;
      const lo = lr ? lr[0] : 0;
      const hi = lr ? lr[1] : n - 1;
      const span = Math.max(1, hi - lo + 1);
      let pos = posRef.current + dirRef.current * dt * safeFps * rateRef.current;
      if (lr && (pos < lo - 1 || pos > hi + 1)) pos = dirRef.current > 0 ? lo : hi;
      if (pos >= hi + 1) pos = lo + ((pos - lo) % span);
      else if (pos < lo) pos = hi + 1 - ((lo - pos) % span);
      posRef.current = pos;
      commitFrame(clampInt(Math.floor(pos), lo, hi));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, n, safeFps, commitFrame]);

  // Settled-frame callback (debounced, paused only) for URL binding.
  const settledRef = useRef(onSettledFrame);
  settledRef.current = onSettledFrame;
  useEffect(() => {
    if (playing || !settledRef.current) return;
    const t = window.setTimeout(() => settledRef.current?.(frame), 250);
    return () => window.clearTimeout(t);
  }, [frame, playing]);

  const frameTimeMs = useCallback(
    (f: number) => {
      const pts = frameTimesMs?.[f];
      return typeof pts === "number" && Number.isFinite(pts) ? pts : (f / safeFps) * 1000;
    },
    [frameTimesMs, safeFps]
  );

  const origin = useMemo(() => {
    if ("event" in originState) {
      const f = events[originState.event];
      if (typeof f === "number" && Number.isFinite(f)) return { frame: f, event: originState.event };
      return { frame: 0, event: null };
    }
    return { frame: clampInt(originState.frame, 0, n - 1), event: null };
  }, [originState, events, n]);

  const controls = useMemo<PlaybackControls>(
    () => ({
      setFrame,
      setPlaying,
      togglePlay,
      setRate: setRateState,
      step,
      seek,
      seekToEvent,
      prevEvent,
      nextEvent,
      setLoopRange,
      loopIn,
      loopOut,
      clearLoop,
      goStart,
      goEnd,
      shuttle,
      setOrigin,
      frameRef,
      subscribeFrame,
    }),
    [setFrame, setPlaying, togglePlay, step, seek, seekToEvent, prevEvent, nextEvent, setLoopRange, loopIn, loopOut, clearLoop, goStart, goEnd, shuttle, setOrigin, subscribeFrame]
  );

  const state = useMemo<PlaybackState>(
    () => ({
      ...controls,
      frame,
      numFrames: n,
      fps: safeFps,
      playing,
      rate,
      direction,
      loopRange,
      events,
      timeMs: frameTimeMs(frame),
      origin,
      msFromOrigin: frameTimeMs(frame) - frameTimeMs(origin.frame),
      frameTimeMs,
    }),
    [controls, frame, n, safeFps, playing, rate, direction, loopRange, events, frameTimeMs, origin]
  );

  return (
    <PlaybackControlsContext.Provider value={controls}>
      <PlaybackStateContext.Provider value={state}>{children}</PlaybackStateContext.Provider>
    </PlaybackControlsContext.Provider>
  );
}

/** The full clock; re-renders every frame. Throws outside a PlaybackProvider. */
export function usePlayback(): PlaybackState {
  const ctx = useContext(PlaybackStateContext);
  if (!ctx) throw new Error("usePlayback must be used inside <PlaybackProvider>.");
  return ctx;
}

/** `null` outside a provider (components that also render standalone, such as a 3D poster). */
export function usePlaybackOptional(): PlaybackState | null {
  return useContext(PlaybackStateContext);
}

/** Stable controls; never re-renders on frame changes. */
export function usePlaybackControls(): PlaybackControls {
  const ctx = useContext(PlaybackControlsContext);
  if (!ctx) throw new Error("usePlaybackControls must be used inside <PlaybackProvider>.");
  return ctx;
}

/**
 * The spec 8.5 transport keys, registered on a region through the keymap (never window-wide):
 * Space, arrows and , . (Shift: 5), J K L, [ ], Alt+1 to Alt+5, I, O, Alt+I, Home, End, T.
 * Feature-specific keys (G, Z, 1 to 9, P, + -, R) are registered by the workbench itself.
 */
export function usePlaybackKeys(region: RefObject<HTMLElement>, options: { fallback?: boolean; enabled?: boolean } = {}) {
  const c = usePlaybackControls();
  const bindings = useMemo<KeyBinding[]>(() => {
    const group = "Playback";
    const list: KeyBinding[] = [
      { keys: "space", run: c.togglePlay, description: "Play or pause", group },
      { keys: ["arrowleft", ","], run: () => c.step(-1), description: "Back 1 frame", group },
      { keys: ["arrowright", "."], run: () => c.step(1), description: "Forward 1 frame", group },
      { keys: ["shift+arrowleft", "<"], run: () => c.step(-5), description: "Back 5 frames", group },
      { keys: ["shift+arrowright", ">"], run: () => c.step(5), description: "Forward 5 frames", group },
      { keys: "j", run: () => c.shuttle(-1), description: "Shuttle backwards (again: faster)", group },
      { keys: "k", run: () => c.shuttle(0), description: "Pause", group },
      { keys: "l", run: () => c.shuttle(1), description: "Shuttle forwards (again: faster)", group },
      { keys: "[", run: c.prevEvent, description: "Previous event", group },
      { keys: "]", run: c.nextEvent, description: "Next event", group },
      { keys: "i", run: c.loopIn, description: "Loop in", group },
      { keys: "o", run: c.loopOut, description: "Loop out", group },
      { keys: "alt+i", run: c.clearLoop, description: "Clear loop", group },
      { keys: "home", run: c.goStart, description: "Start of loop or clip", group },
      { keys: "end", run: c.goEnd, description: "End of loop or clip", group },
      { keys: "t", run: () => c.setOrigin({ frame: c.frameRef.current ?? 0 }), description: "Set time origin here", group },
    ];
    EVENT_ORDER.forEach((key, i) => {
      list.push({ keys: `alt+${i + 1}`, run: () => c.seekToEvent(key), description: `Jump to ${eventTitle(key).toLowerCase()}`, group });
    });
    return list;
  }, [c]);
  useKeymap(bindings, { region, fallback: options.fallback, enabled: options.enabled });
}
