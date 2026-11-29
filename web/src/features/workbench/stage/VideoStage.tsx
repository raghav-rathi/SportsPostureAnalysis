/**
 * VideoStage (spec 8.2, contract 15.2): the frame-locked video canvas with every overlay.
 *
 * - The <video> decodes offscreen; each paint composites the decoded frame and the overlays for the SAME
 *   analysis frame onto one canvas. Frame times come from telemetry `frame_pts_ms`; seeks land a quarter
 *   frame inside the target frame, are coalesced while one is in flight, and the last decoded frame (with
 *   its matching skeleton) is held until the next one arrives, so pixels and overlays never tear.
 * - Forward playback at a supported rate runs the video natively and gently locks the shared clock to the
 *   decoded frame; reverse shuttle and paused scrubbing use exact seeks.
 * - Props only, no workbench context, so Compare can reuse it. `frame` falls back to `usePlayback()`.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { usePlaybackOptional } from "../../../lib/playback";
import { useKeymap, type KeyBinding } from "../../../lib/keymap";
import { formatMetric } from "../../../lib/format";
import { useUnits } from "../../../lib/prefs";
import { useCoarsePointer } from "../../../lib/media";
import type { BiomechanicalFactSheet, MetricEstimate, TelemetryV2, TelestratorShape, TelestratorTool } from "../../../lib/types";
import { Spinner, THEME_TOKENS, cx } from "../../../ui";
import type { BallOverlay, WorkbenchFocus, WorkbenchLayers } from "../WorkbenchContext";
import { overlayChipTheme, placeAndDrawChips, roundRect, type ChipSpec, type Rect } from "./labels";
import {
  buildTrail,
  drawBall,
  drawCalibration,
  drawFocusRing,
  drawSkeleton,
  drawTrail,
  focusChip,
  focusRingRadius,
  markScale,
  gravityCalibrated,
  lineScale,
  momentChips,
  type SkeletonStyle,
} from "./overlays";
import { nearestHandle, newShapeId, paintLoupe, paintShape, shapeDistance, visibleOnFrame, type ShapeEnv } from "./shapes";
import type { DrawingCaps } from "./tools";
import {
  ELBOW_GUARDRAIL,
  JI,
  angle2d,
  angle3dAt,
  bowlingElbowIndex,
  clamp,
  fitAffine,
  isP2,
  jointAngleDef,
  jointIndex,
  SMPL24,
  type AffineFit,
  type P2,
} from "./skeleton";

export type DrawTool = "select" | Exclude<TelestratorTool, "cursor">;

export interface VideoStageProps {
  telemetry: TelemetryV2 | null;
  factSheet: BiomechanicalFactSheet | null;
  videoUrl: string;
  arm: "right" | "left";
  layers: WorkbenchLayers;
  /** Analysis frame; falls back to the playback clock. */
  frame?: number;
  /**
   * The review's focus: its joints get a stage-green ring and it gets one label (the metric's value and
   * range, else the caption), whatever the Angles overlay says.
   */
  focus?: WorkbenchFocus | null;
  /** Called when the trail is partly hidden for noisy tracking, or no longer is. */
  onTrailNoisyChange?: (noisy: boolean) => void;
  /** One colour for the whole skeleton (Compare: A white, B stage green). */
  tint?: SkeletonStyle["tint"];
  mirror?: boolean;
  opacity?: number;
  drawings?: TelestratorShape[];
  tool?: DrawTool;
  onDrawingsChange?: (next: TelestratorShape[]) => void;
  /** Tap on the video (select tool), in source-video pixels, with the analysis frame. */
  onTap?: (videoPx: [number, number], frame: number) => void;
  ballOverlay?: BallOverlay;
  /** Pointer and wheel interaction. Default true. */
  interactive?: boolean;
  /** Server frame JPEG for an analysis frame (shown while the video loads or if it fails). */
  frameImageUrl?: (frame: number) => string;
  /** New drawings show on every frame. */
  pinNew?: boolean;
  /** Controlled zoom (1 to 4). */
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
  /** Seek target for wheel stepping and Alt+drag scrubbing (defaults to the playback clock). */
  onSeek?: (frame: number) => void;
  /** Called after a drawing is committed, e.g. to return to the select tool. */
  onDrawingCommitted?: (shape: TelestratorShape) => void;
  /** Person boxes in source pixels (bowler re-track mode). */
  trackBoxes?: Array<{ xyxy: [number, number, number, number]; selected?: boolean }> | null;
  /** Body tracking usable (fact sheet usable): joint taps, snapping and angle readouts. Default true. */
  bodyAvailable?: boolean;
  ariaLabel?: string;
  className?: string;
}

const SNAP_PX = 22;
const PICK_PX = 18;
const ZMIN = 1;
const ZMAX = 4;
const SNAPPING_TOOLS = new Set<DrawTool>(["line", "angle", "arrow", "ruler", "plumb"]);
const TWO_POINT_TOOLS = new Set<DrawTool>(["line", "arrow", "ruler", "plumb", "circle", "spotlight", "magnifier"]);
/** Stage width (CSS px) under which angle chips go compact. */
const COMPACT_STAGE_PX = 560;
/** Focus rings are drawn by the stage itself, so the skeleton gets none. */
const NO_JOINTS = new Set<number>();

/** Screen box around the tracked joints of one frame, padded, for chips to keep clear of. */
function bowlerRect(joints: number[][] | undefined, toS: (x: number, y: number) => P2): Rect | null {
  if (!joints) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of joints) {
    if (!isP2(p)) continue;
    const [sx, sy] = toS(p[0], p[1]);
    x0 = Math.min(x0, sx);
    y0 = Math.min(y0, sy);
    x1 = Math.max(x1, sx);
    y1 = Math.max(y1, sy);
  }
  if (!Number.isFinite(x0)) return null;
  const pad = 10;
  return { x: Math.min(x0, x1) - pad, y: y0 - pad, w: Math.abs(x1 - x0) + pad * 2, h: y1 - y0 + pad * 2 };
}

interface Draft {
  tool: DrawTool;
  pts: P2[];
  snaps: number[];
}

type Drag =
  | { kind: "pan"; start: P2; startPan: P2; moved: boolean }
  | { kind: "scrub"; start: P2; startFrame: number; moved: boolean }
  | { kind: "draw"; start: P2; moved: boolean }
  | { kind: "move"; id: string; start: P2; handle: number | null; orig: TelestratorShape; moved: boolean }
  | { kind: "tap"; start: P2; moved: boolean };

function metricsOf(fs: BiomechanicalFactSheet | null): Record<string, MetricEstimate> {
  if (!fs) return {};
  return { ...fs.metrics, ...(fs.v5_metrics ?? {}), ...(fs.v6_metrics ?? {}) };
}

export function VideoStage({
  telemetry,
  factSheet,
  videoUrl,
  arm,
  layers,
  frame: frameProp,
  focus,
  onTrailNoisyChange,
  tint,
  mirror = false,
  opacity = 1,
  drawings = [],
  tool = "select",
  onDrawingsChange,
  onTap,
  ballOverlay,
  interactive = true,
  frameImageUrl,
  pinNew = false,
  zoom: zoomProp,
  onZoomChange,
  onSeek,
  onDrawingCommitted,
  trackBoxes,
  bodyAvailable = true,
  ariaLabel = "Ball video with overlays",
  className,
}: VideoStageProps) {
  const pb = usePlaybackOptional();
  /** Everything on this canvas sits on a photo: always the stage token set. */
  const tokens = THEME_TOKENS.stage;
  const units = useUnits();
  const clockDriven = frameProp === undefined && pb !== null;
  const rawFrame = frameProp ?? pb?.frame ?? 0;
  const playing = clockDriven ? pb!.playing : false;
  const direction = clockDriven ? pb!.direction : 1;
  const rate = pb?.rate ?? 1;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, dpr: 1 });
  const coarse = useCoarsePointer();
  /** Narrow stages and touch: smaller chips, at most two on screen. */
  const compactChips = coarse || (size.w > 1 && size.w < COMPACT_STAGE_PX);
  const [videoState, setVideoState] = useState<"loading" | "ready" | "error">("loading");
  const [playRefused, setPlayRefused] = useState(false);
  const [selectedJoint, setSelectedJoint] = useState<number | null>(null);
  /** Whole-shape or handle drag in progress: painted locally, committed once on pointer up. */
  const movePreviewRef = useRef<TelestratorShape | null>(null);
  const [selectedShape, setSelectedShape] = useState<string | null>(null);
  const [textPrompt, setTextPrompt] = useState<{ pt: P2; screen: P2; value: string } | null>(null);
  const trailNoisyRef = useRef(false);
  const onTrailNoisyRef = useRef(onTrailNoisyChange);
  onTrailNoisyRef.current = onTrailNoisyChange;
  const [zoomState, setZoomState] = useState(1);
  const [, setTick] = useState(0);
  const zoom = clamp(zoomProp ?? zoomState, ZMIN, ZMAX);
  const setZoom = useCallback(
    (z: number) => {
      const c = clamp(z, ZMIN, ZMAX);
      if (onZoomChange) onZoomChange(c);
      else setZoomState(c);
    },
    [onZoomChange]
  );

  const panRef = useRef<P2>([0, 0]);
  const pendingPanRef = useRef<P2 | null>(null);
  const prevZoomRef = useRef(zoom);
  const hoverRef = useRef<P2 | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const pointersRef = useRef<Map<number, P2>>(new Map());
  const pinchRef = useRef<{ d0: number; z0: number } | null>(null);
  const seekingRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const imgCacheRef = useRef<Map<number, HTMLImageElement>>(new Map());
  const lastImgRef = useRef<{ img: HTMLImageElement; frame: number } | null>(null);
  const wheelAccRef = useRef(0);

  const n = Math.max(1, telemetry?.num_frames || telemetry?.joints2d_px.length || pb?.numFrames || 1);
  const f = clamp(Math.round(rawFrame), 0, n - 1);
  const frameRef = useRef(f);
  frameRef.current = f;
  const lastDecodedRef = useRef(f);
  const lastSyncedRef = useRef(-1);
  const prevFrameRef = useRef(f);
  const nativeRef = useRef(false);
  const pbRef = useRef(pb);
  pbRef.current = pb;

  const vw = Math.max(1, telemetry?.width || 1280);
  const vh = Math.max(1, telemetry?.height || 720);
  const proxyFps = Math.max(1, telemetry?.proxy_fps || 30);
  const analysisFps = Math.max(1, telemetry?.analysis_fps || pb?.fps || 30);
  const pts = telemetry?.frame_pts_ms;
  const metric = !!factSheet?.calibration?.is_metric_calibrated;
  const gravityOk = gravityCalibrated(factSheet, telemetry);
  const seekTo = useCallback(
    (fi: number) => {
      const c = clamp(Math.round(fi), 0, n - 1);
      if (onSeek) onSeek(c);
      else pbRef.current?.seek(c);
    },
    [onSeek, n]
  );

  // ── Frame <-> video time (PTS) ───────────────────────────────────────────
  const videoTimeOf = useCallback(
    (fi: number) => {
      const p = pts?.[fi];
      const t = typeof p === "number" && Number.isFinite(p) ? p / 1000 : fi / proxyFps;
      return t + 0.25 / proxyFps; // land inside the frame, never on its boundary
    },
    [pts, proxyFps]
  );
  const frameOfTime = useCallback(
    (timeSec: number): number => {
      if (pts && pts.length === n) {
        const tMs = timeSec * 1000 + 0.1;
        if (tMs <= pts[0]) return 0;
        if (tMs >= pts[n - 1]) return n - 1;
        let lo = 0;
        let hi = n - 1;
        while (lo + 1 < hi) {
          const mid = (lo + hi) >> 1;
          if (pts[mid] <= tMs) lo = mid;
          else hi = mid;
        }
        return lo;
      }
      return clamp(Math.floor(timeSec * proxyFps + 1e-4), 0, n - 1);
    },
    [pts, n, proxyFps]
  );

  // ── Geometry: source px <-> stage CSS px (zoom, pan, mirror) ─────────────
  const geo = useCallback(() => {
    const W = size.w, H = size.h;
    const s0 = Math.min(W / vw, H / vh) || 1;
    const ox = (W - vw * s0) / 2;
    const oy = (H - vh * s0) / 2;
    const [px, py] = panRef.current;
    const z = zoom;
    const toS = (x: number, y: number): P2 => {
      const sx = W / 2 + px + (ox + x * s0 - W / 2) * z;
      return [mirror ? W - sx : sx, H / 2 + py + (oy + y * s0 - H / 2) * z];
    };
    const toV = (sxIn: number, sy: number): P2 => {
      const sx = mirror ? W - sxIn : sxIn;
      return [((sx - W / 2 - px) / z + W / 2 - ox) / s0, ((sy - H / 2 - py) / z + H / 2 - oy) / s0];
    };
    return { W, H, s0, z, toS, toV, scale: s0 * z };
  }, [size.w, size.h, vw, vh, zoom, mirror]);

  const clampPan = useCallback(
    (p: P2, z: number): P2 => {
      const mx = Math.max(0, (size.w * z - size.w) / 2);
      const my = Math.max(0, (size.h * z - size.h) / 2);
      return [clamp(p[0], -mx, mx), clamp(p[1], -my, my)];
    },
    [size.w, size.h]
  );

  useEffect(() => {
    const prev = prevZoomRef.current || 1;
    if (pendingPanRef.current) {
      panRef.current = clampPan(pendingPanRef.current, zoom);
      pendingPanRef.current = null;
    } else {
      panRef.current = clampPan([(panRef.current[0] * zoom) / prev, (panRef.current[1] * zoom) / prev], zoom);
    }
    prevZoomRef.current = zoom;
  }, [zoom, clampPan]);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)), dpr: Math.min(2.5, window.devicePixelRatio || 1) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ── Derived data ─────────────────────────────────────────────────────────
  const trails = useMemo(
    () =>
      telemetry
        ? { wrist: buildTrail(telemetry, "bowling_wrist", arm), head: buildTrail(telemetry, "head", arm), com: buildTrail(telemetry, "com", arm) }
        : { wrist: null, head: null, com: null },
    [telemetry, arm]
  );
  const highlight = useMemo(
    () => new Set((focus?.joints ?? []).map(jointIndex).filter((j): j is number => j !== null)),
    [focus?.joints]
  );
  const metrics = useMemo(() => metricsOf(factSheet), [factSheet]);
  const events = useMemo(() => {
    const ev = factSheet?.events;
    const g = (e: { frame_idx: number } | null | undefined) => (e && Number.isFinite(e.frame_idx) ? e.frame_idx : null);
    return { bfc: g(ev?.bfc), ffc: g(ev?.ffc), uah: g(ev?.uah), br: g(ev?.br) };
  }, [factSheet]);
  const release = useMemo(() => {
    const rf = factSheet?.ball?.anchors?.release_frame;
    if (typeof rf !== "number" || !telemetry) return null;
    const w = telemetry.joints2d_px[rf]?.[arm === "right" ? JI.rwri : JI.lwri];
    return isP2(w) ? { frame: rf, px: [w[0], w[1]] as P2 } : null;
  }, [factSheet, telemetry, arm]);

  const affineCache = useRef<Map<number, AffineFit | null>>(new Map());
  useEffect(() => affineCache.current.clear(), [telemetry]);
  const affineAt = useCallback(
    (fi: number) => {
      if (!telemetry || !metric) return null;
      if (affineCache.current.has(fi)) return affineCache.current.get(fi) ?? null;
      const a = fitAffine(telemetry.joints3d_world_m[fi], telemetry.joints2d_px[fi], telemetry.joint_in_frame?.[fi]);
      affineCache.current.set(fi, a);
      return a;
    },
    [telemetry, metric]
  );
  const verticalAt = useCallback(
    (fi: number): { dir: P2; sigmaDeg: number } | null => {
      if (!gravityOk || !telemetry) return null;
      const sigmaDeg = Math.max(0.5, factSheet?.calibration?.gravity_sigma_deg ?? 2);
      const a = metric ? affineAt(fi) : null;
      if (a) {
        const dx = a.u[1], dy = a.v[1];
        const L = Math.hypot(dx, dy);
        if (L > 1e-6) return { dir: [dx / L, dy / L], sigmaDeg };
      }
      const wf = telemetry.mcc_wireframe_2d;
      const b = wf?.stump_middle_base, t = wf?.stump_middle_top;
      if (isP2(b) && isP2(t)) {
        const dx = t[0] - b[0], dy = t[1] - b[1];
        const L = Math.hypot(dx, dy);
        if (L > 1) return { dir: [dx / L, dy / L], sigmaDeg };
      }
      // Gravity from the stumps without a wireframe: the camera roll is calibrated, image up is vertical.
      return { dir: [0, -1], sigmaDeg };
    },
    [gravityOk, telemetry, factSheet, metric, affineAt]
  );

  const nearestJoint = useCallback(
    (screen: P2, maxPx: number, fi: number): number | null => {
      if (!telemetry || !bodyAvailable) return null;
      const g = geo();
      const jp = telemetry.joints2d_px[fi];
      const inFr = telemetry.joint_in_frame?.[fi];
      if (!jp) return null;
      let best: number | null = null;
      let bestD = maxPx;
      for (let i = 0; i < jp.length; i++) {
        if (inFr && inFr[i] === false) continue;
        const p = jp[i];
        if (!isP2(p)) continue;
        const [qx, qy] = g.toS(p[0], p[1]);
        const d = Math.hypot(qx - screen[0], qy - screen[1]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    },
    [geo, telemetry, bodyAvailable]
  );

  // ── Frame image fallback ─────────────────────────────────────────────────
  /** Stage controls overlaid on this canvas (marked `data-stage-reserve`), in canvas CSS pixels. */
  const stageControlRects = (): Rect[] => {
    const wrap = wrapRef.current;
    const cv = canvasRef.current;
    if (!wrap || !cv) return [];
    const root = wrap.closest("[data-stage-root]") ?? wrap;
    const c = cv.getBoundingClientRect();
    const out: Rect[] = [];
    root.querySelectorAll("[data-stage-reserve]").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      if (r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom) return;
      out.push({ x: r.left - c.left, y: r.top - c.top, w: r.width, h: r.height });
    });
    return out;
  };
  const drawRef = useRef<() => void>(() => undefined);
  const frameImage = useCallback(
    (fi: number): { img: HTMLImageElement; frame: number } | null => {
      if (!frameImageUrl) return null;
      const cache = imgCacheRef.current;
      let img = cache.get(fi);
      if (!img) {
        const created = new Image();
        created.decoding = "async";
        created.onload = () => {
          lastImgRef.current = { img: created, frame: fi };
          drawRef.current();
        };
        created.src = frameImageUrl(fi);
        cache.set(fi, created);
        if (cache.size > 120) {
          const k = cache.keys().next().value;
          if (k !== undefined) cache.delete(k);
        }
        img = created;
      }
      if (img.complete && img.naturalWidth > 0) {
        lastImgRef.current = { img, frame: fi };
        return lastImgRef.current;
      }
      return lastImgRef.current;
    },
    [frameImageUrl]
  );
  useEffect(() => {
    imgCacheRef.current.clear();
    lastImgRef.current = null;
  }, [frameImageUrl, videoUrl]);

  // ─────────────────────────────────────────────────────────────────────────
  // Paint
  // ─────────────────────────────────────────────────────────────────────────
  const draw = () => {
    const cv = canvasRef.current;
    if (!cv || size.w < 2) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const g = geo();
    const { W, H } = g;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = tokens.videoBg;
    ctx.fillRect(0, 0, W, H);

    // 1. Pick the pixels and the analysis frame `rf` they belong to.
    const vid = videoRef.current;
    let src: CanvasImageSource | null = null;
    let rf = f;
    const cachedExact = () => {
      const exact = imgCacheRef.current.get(f);
      return exact && exact.complete && exact.naturalWidth > 0 ? exact : null;
    };
    if (vid && videoState === "ready" && vid.readyState >= 2) {
      if (vid.seeking || seekingRef.current) {
        const exact = cachedExact();
        if (exact) src = exact;
        else {
          src = vid;
          rf = lastDecodedRef.current; // hold the last decoded frame with its own skeleton
        }
      } else {
        const vf = frameOfTime(vid.currentTime);
        lastDecodedRef.current = vf;
        if (nativeRef.current) {
          src = vid;
          rf = vf;
          const p = pbRef.current;
          if (p && vf !== lastSyncedRef.current) {
            lastSyncedRef.current = vf;
            const lr = p.loopRange;
            const lo = lr ? lr[0] : 0;
            const hi = lr ? lr[1] : n - 1;
            if (vf >= lo && vf <= hi && vf !== frameRef.current) p.setFrame(vf);
          }
        } else if (vf === f) {
          src = vid;
        } else {
          const exact = cachedExact();
          if (exact) src = exact;
          else {
            src = vid;
            rf = vf;
          }
        }
      }
    } else {
      const fb = frameImage(f);
      if (fb) {
        src = fb.img;
        rf = fb.frame;
      }
    }

    const [x0, y0] = g.toS(0, 0);
    const dw = vw * g.scale, dh = vh * g.scale;
    const paintSource = (c: CanvasRenderingContext2D) => {
      if (!src) return;
      c.save();
      if (mirror) {
        c.translate(W, 0);
        c.scale(-1, 1);
      }
      try {
        c.drawImage(src, mirror ? W - x0 : x0, y0, dw, dh);
      } catch {
        /* decode race: skip this paint */
      }
      c.restore();
    };
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    paintSource(ctx);

    const lw = lineScale(W, H, g.z);
    const chips: ChipSpec[] = [];
    let floating: string | null = null;
    const reserved: Array<{ x: number; y: number; w: number; h: number }> = [];

    if (telemetry) {
      // 2. Calibration wireframe.
      if (layers.calibration && telemetry.is_crease_calibrated && telemetry.mcc_wireframe_2d) {
        drawCalibration(ctx, telemetry.mcc_wireframe_2d, g.toS, tokens, lw);
      }
      // 3. Trails under the skeleton.
      let noisy = false;
      const tail = Math.max(3, Math.round(0.6 * analysisFps));
      if (layers.trails.wrist && trails.wrist) noisy = drawTrail(ctx, g.toS, trails.wrist, rf, tail, tokens.overlay.trailArm, lw * 0.9, false) || noisy;
      if (layers.trails.head && trails.head) noisy = drawTrail(ctx, g.toS, trails.head, rf, tail, tokens.overlay.trail, lw * 0.7, true) || noisy;
      if (layers.trails.com && trails.com) noisy = drawTrail(ctx, g.toS, trails.com, rf, tail * 2, tokens.overlay.trail, lw * 0.7, true) || noisy;
      if (noisy !== trailNoisyRef.current) {
        trailNoisyRef.current = noisy;
        queueMicrotask(() => onTrailNoisyRef.current?.(noisy));
      }
      // 4. Skeleton.
      if (layers.skeleton) drawSkeleton(ctx, telemetry, rf, g.toS, arm, layers, tokens, NO_JOINTS, { tint });
      // 5. Focus: green rings on its joints and its one label, whatever the overlay layers say.
      if (focus) {
        const jp = telemetry.joints2d_px[rf];
        for (const i of highlight) {
          const p = jp?.[i];
          if (!isP2(p)) continue;
          const [x, y] = g.toS(p[0], p[1]);
          drawFocusRing(ctx, x, y, focusRingRadius(markScale(telemetry, g.toS)), tokens);
        }
        const fc = focusChip(focus, metrics, rf, telemetry, arm, g.toS, (m) => formatMetric(m, units));
        if (fc.chip) chips.push(fc.chip);
        floating = fc.floating;
      }
      // 6. Angle labels near this moment: at most four on screen with the focus label (two when compact), nearest moment first.
      if (layers.angleChips) {
        const limit = Math.max(0, (compactChips ? 2 : 4) - chips.length);
        chips.push(...momentChips(metrics, events, rf, telemetry, arm, g.toS, (m) => formatMetric(m, units), limit, focus?.metricKey));
      }
      // 7. Tapped joint.
      if (selectedJoint !== null && bodyAvailable) {
        const jp = telemetry.joints2d_px[rf]?.[selectedJoint];
        if (isP2(jp)) {
          const anchor = g.toS(jp[0], jp[1]);
          const def = jointAngleDef(selectedJoint, arm);
          ctx.save();
          ctx.beginPath();
          ctx.arc(anchor[0], anchor[1], lw * 3 + 4, 0, Math.PI * 2);
          ctx.strokeStyle = tokens.overlay.halo;
          ctx.lineWidth = 4.5;
          ctx.stroke();
          ctx.strokeStyle = tokens.overlay.joint;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
          if (!def) chips.push({ anchor, lines: [jointPlainName(selectedJoint)], priority: 20 });
          else if (def.bowlingElbow) chips.push({ anchor, lines: [...ELBOW_GUARDRAIL], priority: 20 });
          else {
            const p = telemetry.joints2d_px[rf];
            const [a, b, c] = def.tri;
            const d2 = isP2(p?.[a]) && isP2(p?.[b]) && isP2(p?.[c]) ? angle2d(p[a] as P2, p[b] as P2, p[c] as P2) : NaN;
            const drawn = Number.isFinite(d2) ? `${Math.round(d2)}° drawn on the image` : null;
            const a3 = angle3dAt(telemetry.joints3d_world_m, telemetry.joint_uncertainties_m, rf, def.tri);
            chips.push(
              a3
                ? { anchor, label: def.label, value: `${Math.round(a3.deg)}°`, lines: [`likely ${Math.round(a3.lo)} to ${Math.round(a3.hi)}°`, ...(drawn ? [drawn] : [])], priority: 20 }
                : { anchor, lines: drawn ? [def.label, drawn] : [def.label], priority: 20 }
            );
          }
        }
      }
    }

    // 8. Ball marks.
    if (layers.ball) drawBall(ctx, ballOverlay, release, rf, g.toS, tokens, chips);

    // 8b. Person boxes for the re-track tap: white, the selected one in stage green.
    if (trackBoxes?.length) {
      ctx.save();
      for (const b of trackBoxes) {
        const [a0, a1] = g.toS(b.xyxy[0], b.xyxy[1]);
        const [b0, b1] = g.toS(b.xyxy[2], b.xyxy[3]);
        const x = Math.min(a0, b0), y = Math.min(a1, b1);
        const w = Math.abs(b0 - a0), h = Math.abs(b1 - a1);
        ctx.setLineDash(b.selected ? [] : [6, 5]);
        ctx.lineWidth = 5;
        ctx.strokeStyle = tokens.overlay.halo;
        ctx.strokeRect(x, y, w, h);
        ctx.lineWidth = 2;
        ctx.strokeStyle = b.selected ? tokens.overlay.accent : tokens.overlay.joint;
        ctx.strokeRect(x, y, w, h);
      }
      ctx.restore();
    }
    // 9. Drawings.
    const env: ShapeEnv = { tel: telemetry, body: bodyAvailable, frame: rf, arm, toS: g.toS, scale: g.scale, tokens, units, metric, affineAt, verticalAt, paintSource };
    if (layers.drawings) {
      const mp = movePreviewRef.current;
      for (const s of mp ? drawings.map((sh) => (sh.id === mp.id ? mp : sh)) : drawings) {
        if (!visibleOnFrame(s, rf)) continue;
        paintShape(ctx, s, env, chips, s.id === selectedShape);
      }
    }
    // Draft preview.
    const d = draftRef.current;
    const hv = hoverRef.current;
    if (d && d.pts.length) {
      const preview: TelestratorShape = {
        id: "draft",
        frame: rf,
        type: d.tool === "select" ? "line" : d.tool,
        points: d.tool === "freehand" || !hv || (d.tool !== "angle" && d.pts.length >= 2) ? d.pts : [...d.pts, snapPoint(hv, d.tool, rf).pt],
        snap_joints: d.snaps,
      };
      paintShape(ctx, preview, env, chips, false);
    }
    // Snap target ring under the pointer.
    if (hv && SNAPPING_TOOLS.has(tool) && telemetry) {
      const sn = snapPoint(hv, tool, rf);
      if (sn.joint >= 0) {
        const [sx, sy] = g.toS(sn.pt[0], sn.pt[1]);
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, 9, 0, Math.PI * 2);
        ctx.strokeStyle = tokens.overlay.halo;
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.strokeStyle = tokens.data.draw;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }
    // Live magnifier under the pointer.
    if (tool === "magnifier" && hv && !(d && d.pts.length)) {
      paintLoupe(ctx, g.toS(hv[0], hv[1]), Math.min(110, Math.max(60, W * 0.09)), 2.5, paintSource, tokens.data.draw, tokens.overlay.halo);
    }

    // 10. A focus caption with no joint to anchor to (top centre), then the chips.
    const chipTheme = overlayChipTheme(compactChips);
    if (floating) {
      ctx.save();
      ctx.font = chipTheme.font;
      const tw = Math.min(W - 32, ctx.measureText(floating).width + 24);
      const th = 28;
      const rx = (W - tw) / 2;
      const ry = 12;
      ctx.fillStyle = chipTheme.bg;
      roundRect(ctx, rx, ry, tw, th, chipTheme.radius ?? 6);
      ctx.fill();
      ctx.fillStyle = chipTheme.ink;
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.fillText(floating, W / 2, ry + th / 2 + 0.5, tw - 24);
      ctx.restore();
      reserved.push({ x: rx, y: ry, w: tw, h: th });
    }
    // Chips keep off the stage controls, and off the bowler whenever another spot fits.
    let avoid: Rect[] = [];
    if (chips.length) {
      reserved.push(...stageControlRects());
      const b = telemetry ? bowlerRect(telemetry.joints2d_px[rf], g.toS) : null;
      if (b) avoid = [b];
    }
    placeAndDrawChips(ctx, chips, { w: W, h: H }, chipTheme, { reserved, avoid, compact: compactChips });

    // 10. Minimap when zoomed.
    if (g.z > 1.2) {
      const mw = 120, mh = (120 * vh) / vw;
      const mx = W - mw - 12, my = H - mh - 12;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = tokens.bg0;
      ctx.fillRect(mx, my, mw, mh);
      ctx.strokeStyle = tokens.line3;
      ctx.lineWidth = 1;
      ctx.strokeRect(mx + 0.5, my + 0.5, mw - 1, mh - 1);
      const tl = g.toV(mirror ? W : 0, 0);
      const br = g.toV(mirror ? 0 : W, H);
      ctx.strokeStyle = tokens.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(
        mx + (clamp(tl[0], 0, vw) / vw) * mw,
        my + (clamp(tl[1], 0, vh) / vh) * mh,
        ((clamp(br[0], 0, vw) - clamp(tl[0], 0, vw)) / vw) * mw,
        ((clamp(br[1], 0, vh) - clamp(tl[1], 0, vh)) / vh) * mh
      );
      ctx.restore();
    }
  };

  drawRef.current = draw;

  function snapPoint(v: P2, t: DrawTool, fi: number): { pt: P2; joint: number } {
    if (!SNAPPING_TOOLS.has(t) || !telemetry || !bodyAvailable) return { pt: v, joint: -1 };
    const g = geo();
    const j = nearestJoint(g.toS(v[0], v[1]), SNAP_PX, fi);
    const p = j !== null ? telemetry.joints2d_px[fi]?.[j] : null;
    return j !== null && isP2(p) ? { pt: [p[0], p[1]], joint: j } : { pt: v, joint: -1 };
  }

  // Repaint on any input change.
  useEffect(() => {
    drawRef.current();
  });

  // ── Video sync ───────────────────────────────────────────────────────────
  const requestSeek = useCallback(
    (fi: number) => {
      const v = videoRef.current;
      if (!v || videoState !== "ready" || v.readyState < 1) {
        drawRef.current();
        return;
      }
      const t = videoTimeOf(fi);
      const cur = frameOfTime(v.currentTime);
      if (!seekingRef.current && !v.seeking && cur === fi && Math.abs(v.currentTime - t) < 0.45 / proxyFps) {
        lastDecodedRef.current = cur;
        drawRef.current();
        return;
      }
      if (seekingRef.current || v.seeking) {
        pendingSeekRef.current = fi; // coalesce: only the latest target survives
        return;
      }
      seekingRef.current = true;
      pendingSeekRef.current = null;
      try {
        v.currentTime = t;
      } catch {
        seekingRef.current = false;
      }
    },
    [videoState, videoTimeOf, frameOfTime, proxyFps]
  );

  const onSeeked = useCallback(() => {
    seekingRef.current = false;
    const v = videoRef.current;
    if (v && v.readyState >= 2) lastDecodedRef.current = frameOfTime(v.currentTime);
    const p = pendingSeekRef.current;
    if (p !== null) {
      pendingSeekRef.current = null;
      requestSeek(p);
      return;
    }
    drawRef.current();
  }, [requestSeek, frameOfTime]);

  useEffect(() => {
    seekingRef.current = false;
    pendingSeekRef.current = null;
    lastSyncedRef.current = -1;
    setVideoState("loading");
    setPlayRefused(false);
  }, [videoUrl]);

  const vRate = (analysisFps * rate) / proxyFps;
  const native = playing && direction > 0 && vRate >= 0.0625 && vRate <= 16 && videoState === "ready" && !playRefused;
  nativeRef.current = native;

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (native) {
      v.playbackRate = vRate;
      lastSyncedRef.current = -1;
      const target = videoTimeOf(frameRef.current);
      if (frameOfTime(v.currentTime) !== frameRef.current && Math.abs(v.currentTime - target) > 0.45 / proxyFps) {
        seekingRef.current = true;
        try {
          v.currentTime = target;
        } catch {
          seekingRef.current = false;
        }
      }
      v.play().catch((err: unknown) => {
        // Autoplay refused (e.g. iOS Low Power Mode): per-frame seeks take over. A pause interrupting play is an AbortError.
        if (err instanceof DOMException && err.name === "NotAllowedError") setPlayRefused(true);
      });
    } else {
      if (!v.paused) v.pause();
      if (videoState === "ready") requestSeek(frameRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, vRate]);

  useEffect(() => {
    const prev = prevFrameRef.current;
    prevFrameRef.current = f;
    const v = videoRef.current;
    if (native && v) {
      const target = videoTimeOf(f);
      const jumped = f < prev || Math.abs(f - prev) > 2;
      if (jumped || (!seekingRef.current && !v.seeking && Math.abs(v.currentTime - target) > 3 / proxyFps)) requestSeek(f);
      if (v.ended) v.play().catch(() => undefined);
    } else {
      requestSeek(f);
    }
  }, [f, native, requestSeek, videoTimeOf, proxyFps]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      drawRef.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // ── Zoom ─────────────────────────────────────────────────────────────────
  const zoomAround = useCallback(
    (sx: number, sy: number, z1: number) => {
      const g = geo();
      const z = clamp(z1, ZMIN, ZMAX);
      const k = z / g.z;
      const [px, py] = panRef.current;
      const cx0 = mirror ? g.W - sx : sx;
      pendingPanRef.current = [cx0 - g.W / 2 - (cx0 - g.W / 2 - px) * k, sy - g.H / 2 - (sy - g.H / 2 - py) * k];
      setZoom(z);
    },
    [geo, setZoom, mirror]
  );

  // Wheel: one frame per notch; Ctrl/pinch zooms. Needs a non-passive listener.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        zoomAround(e.clientX - r.left, e.clientY - r.top, zoomRefLatest.current * Math.exp(-e.deltaY * 0.01));
        return;
      }
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const notch = e.deltaMode === 1 ? 1 : 50;
      wheelAccRef.current += delta / notch;
      const steps = Math.trunc(wheelAccRef.current);
      if (steps !== 0) {
        wheelAccRef.current -= steps;
        seekTo(frameRef.current + Math.sign(steps) * Math.min(5, Math.abs(steps)));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [interactive, zoomAround, seekTo]);
  const zoomRefLatest = useRef(zoom);
  zoomRefLatest.current = zoom;

  // ── Pointer ──────────────────────────────────────────────────────────────
  const local = (e: ReactPointerEvent): P2 => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const commit = useCallback(
    (shape: Omit<TelestratorShape, "id" | "frame">) => {
      const full: TelestratorShape = { id: newShapeId(), frame: frameRef.current, ...shape, ...(pinNew ? { pinned_all_frames: true } : {}) };
      onDrawingsChange?.([...drawings, full]);
      onDrawingCommitted?.(full);
    },
    [drawings, onDrawingsChange, onDrawingCommitted, pinNew]
  );

  const shapeEnvNow = useCallback((): ShapeEnv => {
    const g = geo();
    return {
      tel: telemetry,
      body: bodyAvailable,
      frame: frameRef.current,
      arm,
      toS: g.toS,
      scale: g.scale,
      tokens,
      units,
      metric,
      affineAt,
      verticalAt,
      paintSource: () => undefined,
    };
  }, [geo, telemetry, bodyAvailable, arm, tokens, units, metric, affineAt, verticalAt]);

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const s = local(e);
    pointersRef.current.set(e.pointerId, s);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]), z0: zoom };
      dragRef.current = null;
      return;
    }
    if (textPrompt) return;
    if (e.altKey) {
      dragRef.current = { kind: "scrub", start: s, startFrame: frameRef.current, moved: false };
      return;
    }
    const g = geo();
    const v = g.toV(s[0], s[1]);
    if (tool === "select") {
      if (layers.drawings && onDrawingsChange && !onTap) {
        const env = shapeEnvNow();
        let hit: TelestratorShape | null = null;
        let best = 10;
        for (const sh of drawings) {
          if (!visibleOnFrame(sh, frameRef.current)) continue;
          const dd = shapeDistance(sh, env, s);
          if (dd < best) {
            best = dd;
            hit = sh;
          }
        }
        if (hit) {
          setSelectedShape(hit.id);
          setSelectedJoint(null);
          dragRef.current = { kind: "move", id: hit.id, start: s, handle: nearestHandle(hit, env, s, 12), orig: hit, moved: false };
          return;
        }
      }
      setSelectedShape(null);
      if (zoom > 1.01 && !onTap) {
        dragRef.current = { kind: "pan", start: s, startPan: [...panRef.current] as P2, moved: false };
      } else {
        dragRef.current = { kind: "tap", start: s, moved: false };
      }
      return;
    }
    if (!onDrawingsChange) return;
    setSelectedShape(null);
    setSelectedJoint(null);
    if (tool === "text") {
      setTextPrompt({ pt: v, screen: s, value: "" });
      return;
    }
    const sn = snapPoint(v, tool, frameRef.current);
    if (tool === "angle") {
      const d = draftRef.current?.tool === "angle" ? draftRef.current : { tool, pts: [], snaps: [] };
      d.pts = [...d.pts, sn.pt];
      d.snaps = [...d.snaps, sn.joint];
      draftRef.current = d;
      if (d.pts.length >= 3) {
        draftRef.current = null;
        commit({ type: "angle", points: d.pts.slice(0, 3), ...(d.snaps.some((j) => j >= 0) ? { snap_joints: d.snaps.slice(0, 3) } : {}) });
      }
      setTick((t) => t + 1);
      return;
    }
    const existing = draftRef.current;
    if (existing && existing.tool === tool && TWO_POINT_TOOLS.has(tool) && existing.pts.length === 1) {
      // Second click of a click-click two-point drawing.
      draftRef.current = null;
      finishTwoPoint(tool, [existing.pts[0], sn.pt], [existing.snaps[0], sn.joint]);
      return;
    }
    draftRef.current = { tool, pts: [sn.pt], snaps: [sn.joint] };
    dragRef.current = { kind: "draw", start: s, moved: false };
    setTick((t) => t + 1);
  };

  const finishTwoPoint = (t: DrawTool, p: P2[], snaps: number[]) => {
    if (t === "select" || t === "angle" || t === "freehand" || t === "text") return;
    const g = geo();
    const a = g.toS(p[0][0], p[0][1]);
    const b = g.toS(p[1][0], p[1][1]);
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 4) return;
    const useSnaps = SNAPPING_TOOLS.has(t) && snaps.some((j) => j >= 0);
    commit({ type: t, points: p, ...(useSnaps ? { snap_joints: snaps } : {}) });
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const s = local(e);
    const g = geo();
    hoverRef.current = g.toV(s[0], s[1]);
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, s);
    if (pinchRef.current && pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAround((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (pinchRef.current.z0 * d) / Math.max(1, pinchRef.current.d0));
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      const dx = s[0] - drag.start[0];
      const dy = s[1] - drag.start[1];
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      if (drag.kind === "pan") {
        panRef.current = clampPan([drag.startPan[0] + (mirror ? -dx : dx), drag.startPan[1] + dy], zoom);
      } else if (drag.kind === "scrub") {
        const pxPerFrame = Math.max(3, Math.min(14, g.W / n));
        seekTo(drag.startFrame + Math.round(dx / pxPerFrame));
      } else if (drag.kind === "draw" && draftRef.current) {
        const d = draftRef.current;
        const v = g.toV(s[0], s[1]);
        if (d.tool === "freehand") {
          const last = d.pts[d.pts.length - 1];
          if (Math.hypot(v[0] - last[0], v[1] - last[1]) * g.scale > 2.5) d.pts.push(v);
        }
      } else if (drag.kind === "move" && drag.moved && onDrawingsChange) {
        const dv: P2 = [(mirror ? -dx : dx) / g.scale, dy / g.scale];
        const o = drag.orig;
        const next: TelestratorShape = { ...o };
        if (drag.handle !== null) {
          const v = g.toV(s[0], s[1]);
          const sn = snapPoint(v, o.type, frameRef.current);
          next.points = o.points.map((p, k) => (k === drag.handle ? sn.pt : p));
          if (o.snap_joints || sn.joint >= 0) {
            const snaps = o.points.map((_, k) => o.snap_joints?.[k] ?? -1);
            snaps[drag.handle] = sn.joint;
            next.snap_joints = snaps.some((j) => j >= 0) ? snaps : undefined;
          }
        } else {
          next.points = o.points.map((p) => [p[0] + dv[0], p[1] + dv[1]] as [number, number]);
          // Moved as a whole: no longer anchored, except an angle vertex on the bowling-arm elbow stays on it
          // so the guardrail keeps refusing a number.
          const elbow = bowlingElbowIndex(arm);
          next.snap_joints = o.type === "angle" && o.snap_joints?.[1] === elbow ? o.points.map((_, k) => (k === 1 ? elbow : -1)) : undefined;
        }
        if (!next.snap_joints) delete next.snap_joints;
        movePreviewRef.current = next;
      }
    }
    drawRef.current();
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.kind === "move") {
      const mp = movePreviewRef.current;
      movePreviewRef.current = null;
      if (drag.moved && mp && onDrawingsChange) onDrawingsChange(drawings.map((sh) => (sh.id === mp.id ? mp : sh)));
      drawRef.current();
      return;
    }
    const s = local(e);
    const g = geo();
    if (drag.kind === "tap" && !drag.moved) {
      const v = g.toV(s[0], s[1]);
      if (onTap) {
        onTap([v[0], v[1]], frameRef.current);
        return;
      }
      const j = nearestJoint(s, PICK_PX, frameRef.current);
      setSelectedJoint((cur) => (j === null ? null : cur === j ? null : j));
      return;
    }
    if (drag.kind === "draw" && draftRef.current) {
      const d = draftRef.current;
      if (d.tool === "freehand") {
        draftRef.current = null;
        if (d.pts.length >= 2) commit({ type: "freehand", points: d.pts });
      } else if (drag.moved) {
        draftRef.current = null;
        const v = g.toV(s[0], s[1]);
        const sn = snapPoint(v, d.tool, frameRef.current);
        finishTwoPoint(d.tool, [d.pts[0], sn.pt], [d.snaps[0], sn.joint]);
      }
      // Not moved: keep the one-point draft for click-click drawing.
    }
    drawRef.current();
  };

  const onPointerLeave = () => {
    hoverRef.current = null;
    drawRef.current();
  };

  // Tool change cancels drafts.
  useEffect(() => {
    draftRef.current = null;
    setTextPrompt(null);
    if (tool !== "select") setSelectedJoint(null);
  }, [tool]);

  // Stage keys: delete the selected drawing, Escape cancels.
  const keyBindings = useMemo<KeyBinding[]>(
    () => [
      {
        keys: ["delete", "backspace"],
        description: "Delete the selected drawing",
        group: "Drawing",
        when: () => !!selectedShape && !!onDrawingsChange,
        run: () => {
          onDrawingsChange?.(drawings.filter((s) => s.id !== selectedShape));
          setSelectedShape(null);
        },
      },
      {
        keys: "escape",
        description: "Cancel the drawing or selection",
        group: "Drawing",
        when: () => !!draftRef.current || selectedShape !== null || selectedJoint !== null,
        run: () => {
          draftRef.current = null;
          setSelectedShape(null);
          setSelectedJoint(null);
          drawRef.current();
        },
      },
    ],
    [selectedShape, selectedJoint, drawings, onDrawingsChange]
  );
  useKeymap(keyBindings, { region: wrapRef, enabled: interactive });

  const textDoneRef = useRef(false);
  useEffect(() => {
    if (textPrompt) textDoneRef.current = false;
  }, [textPrompt?.pt]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitText = () => {
    // Enter submits and the unmounting input may also blur: commit once.
    if (!textPrompt || textDoneRef.current) return;
    textDoneRef.current = true;
    const label = textPrompt.value.trim();
    if (label) commit({ type: "text", points: [textPrompt.pt], label });
    setTextPrompt(null);
  };

  const cursor = !interactive
    ? "default"
    : tool === "select"
      ? onTap
        ? "crosshair"
        : zoom > 1.01
          ? "grab"
          : "default"
      : tool === "text"
        ? "text"
        : "crosshair";

  const loading = videoState === "loading" && !lastImgRef.current;

  return (
    <div ref={wrapRef} data-theme="stage" className={cx("relative h-full w-full select-none overflow-hidden bg-video outline-none", className)}>
      <video
        ref={videoRef}
        src={videoUrl}
        data-stage-video
        muted
        playsInline
        preload="auto"
        aria-hidden
        tabIndex={-1}
        style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none", left: 0, top: 0 }}
        onLoadedData={() => {
          setVideoState("ready");
          const v = videoRef.current;
          if (v && v.readyState >= 1) {
            if (frameOfTime(v.currentTime) !== frameRef.current) {
              seekingRef.current = true;
              try {
                v.currentTime = videoTimeOf(frameRef.current);
              } catch {
                seekingRef.current = false;
              }
            } else {
              lastDecodedRef.current = frameRef.current;
            }
          }
          requestAnimationFrame(() => drawRef.current());
        }}
        onError={() => setVideoState("error")}
        onSeeked={onSeeked}
      />
      <canvas
        ref={canvasRef}
        data-stage-canvas
        width={Math.max(1, Math.round(size.w * size.dpr))}
        height={Math.max(1, Math.round(size.h * size.dpr))}
        style={{ width: size.w || "100%", height: size.h || "100%", cursor, touchAction: interactive ? "none" : "auto", display: "block", opacity }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerLeave}
        role="img"
        aria-label={ariaLabel}
      />
      {loading ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Spinner />
        </div>
      ) : null}
      {videoState === "error" && !frameImageUrl ? (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-base text-ink-2">
          The video could not be loaded. Check that the studio is running, then reload.
        </div>
      ) : null}
      {textPrompt ? (
        <form
          className="absolute z-[1] flex items-center gap-2 rounded-control border border-line-2 bg-surface-3 p-1.5 shadow-pop"
          style={{ left: clamp(textPrompt.screen[0], 8, Math.max(8, size.w - 268)), top: clamp(textPrompt.screen[1], 8, Math.max(8, size.h - 52)) }}
          onSubmit={(e) => {
            e.preventDefault();
            commitText();
          }}
        >
          <input
            autoFocus
            aria-label="Text for the drawing"
            placeholder="Type a note, Enter to place"
            maxLength={80}
            value={textPrompt.value}
            onChange={(e) => setTextPrompt((p) => (p ? { ...p, value: e.target.value } : p))}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setTextPrompt(null);
              }
            }}
            onBlur={commitText}
            className="h-9 w-[220px] rounded-chip border border-line-2 bg-surface-2 px-2 text-base text-ink-1 outline-none focus:border-accent-line"
          />
        </form>
      ) : null}
    </div>
  );
}

const JOINT_PLAIN: Record<string, string> = {
  pelv: "Pelvis",
  spi1: "Lower spine",
  spi2: "Mid spine",
  spi3: "Upper spine",
  neck: "Neck",
  head: "Head",
  lcla: "Left collarbone",
  rcla: "Right collarbone",
};

function jointPlainName(idx: number): string {
  return JOINT_PLAIN[SMPL24[idx]] ?? "Joint";
}

/** Whether the ruler (calibrated metres), plumb line (calibrated gravity) and angle tool (usable body) are available for a clip. */
export function drawingCapabilities(factSheet: BiomechanicalFactSheet | null, telemetry: TelemetryV2 | null, usable: boolean): DrawingCaps {
  return { ruler: !!factSheet?.calibration?.is_metric_calibrated, plumb: gravityCalibrated(factSheet, telemetry), angle: usable };
}
