/**
 * Read-only video for a shared ball: the clip with the fitted skeleton drawn on each analysis frame, and the
 * sender's drawings when the share includes notes. No editing, no tools: the canvas never takes input.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useUnits } from "../../lib/prefs";
import type { SharedBall } from "../../lib/types";
import { Switch, useTokens } from "../../ui";
import type { WorkbenchLayers } from "../workbench/WorkbenchContext";
import { placeAndDrawChips, type ChipSpec } from "../workbench/stage/labels";
import { drawSkeleton, lineScale } from "../workbench/stage/overlays";
import { paintShape, visibleOnFrame, type ShapeEnv } from "../workbench/stage/shapes";
import { fitAffine, type AffineFit, type P2 } from "../workbench/stage/skeleton";

const LAYERS: WorkbenchLayers = {
  skeleton: true,
  segments: { legs: true, trunk: true, arm: true, lead: true },
  trails: { wrist: false, head: false, com: false },
  angleChips: false,
  drawings: true,
  calibration: false,
  ball: false,
  sigma: false,
};

export interface SharedStageHandle {
  /** Pause and show one analysis frame. */
  seekFrame: (frame: number) => void;
}

export const SharedStage = forwardRef<SharedStageHandle, { ball: SharedBall; usable: boolean }>(function SharedStage({ ball, usable }, ref) {
  const tel = ball.telemetry;
  const tokens = useTokens();
  const units = useUnits();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const shapes = useMemo(() => (ball.share.include_notes ? ball.annotations : []), [ball]);
  const bodyShown = usable && !!tel;
  const vw = Math.max(1, tel?.width || 1280);
  const vh = Math.max(1, tel?.height || 720);
  const n = tel?.num_frames ?? 0;
  const proxyFps = Math.max(1, tel?.proxy_fps || 30);
  const metric = !!ball.fact_sheet?.calibration?.is_metric_calibrated;
  const arm = ball.bowler.bowling_arm;

  const frameOfTime = useCallback(
    (sec: number) => {
      const pts = tel?.frame_pts_ms;
      if (pts && pts.length === n && n > 0) {
        const ms = sec * 1000 + 0.1;
        if (ms <= pts[0]) return 0;
        if (ms >= pts[n - 1]) return n - 1;
        let lo = 0;
        let hi = n - 1;
        while (lo + 1 < hi) {
          const mid = (lo + hi) >> 1;
          if (pts[mid] <= ms) lo = mid;
          else hi = mid;
        }
        return lo;
      }
      return Math.min(Math.max(0, n - 1), Math.max(0, Math.floor(sec * proxyFps + 1e-4)));
    },
    [tel, n, proxyFps]
  );

  const affine = useRef(new Map<number, AffineFit | null>());
  useEffect(() => affine.current.clear(), [tel]);

  const draw = useCallback(() => {
    const c = canvasRef.current;
    const v = videoRef.current;
    if (!c || !v) return;
    const W = c.clientWidth;
    const H = c.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!tel || n === 0 || v.readyState < 2) return;
    const frame = frameOfTime(v.currentTime);
    const s0 = Math.min(W / vw, H / vh) || 1;
    const ox = (W - vw * s0) / 2;
    const oy = (H - vh * s0) / 2;
    const toS = (x: number, y: number): P2 => [ox + x * s0, oy + y * s0];
    const lw = lineScale(W, H, 1);
    if (bodyShown && showSkeleton) drawSkeleton(ctx, tel, frame, toS, arm, LAYERS, tokens, lw, new Set());
    if (!shapes.length) return;
    const env: ShapeEnv = {
      tel,
      body: bodyShown,
      frame,
      arm,
      toS,
      scale: s0,
      tokens,
      units,
      metric,
      affineAt: (fi) => {
        if (!metric) return null;
        if (!affine.current.has(fi)) affine.current.set(fi, fitAffine(tel.joints3d_world_m[fi], tel.joints2d_px[fi], tel.joint_in_frame?.[fi]));
        return affine.current.get(fi) ?? null;
      },
      verticalAt: () => null,
      paintSource: () => undefined,
    };
    const chips: ChipSpec[] = [];
    for (const s of shapes) if (visibleOnFrame(s, frame)) paintShape(ctx, s, env, chips, false);
    const compact = W < 520;
    placeAndDrawChips(ctx, chips, { w: W, h: H }, {
      bg: tokens.bg3,
      ink: tokens.ink1,
      ink2: tokens.ink2,
      line: tokens.line2,
      font: `600 ${compact ? 11 : 13}px "Inter Variable", system-ui, sans-serif`,
      fontSmall: `500 ${compact ? 10 : 12}px "Inter Variable", system-ui, sans-serif`,
    }, { compact });
  }, [tel, n, vw, vh, frameOfTime, bodyShown, showSkeleton, arm, tokens, shapes, units, metric]);

  // Redraw on every presented video frame while playing, and on seeks, loads and resizes.
  useEffect(() => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c) return;
    let raf = 0;
    let vfc = 0;
    let alive = true;
    const loop = () => {
      if (!alive) return;
      draw();
      if (v.paused || v.ended) return;
      if ("requestVideoFrameCallback" in v) vfc = v.requestVideoFrameCallback(loop);
      else raf = requestAnimationFrame(loop);
    };
    const events = ["loadeddata", "seeked", "play", "pause", "timeupdate"] as const;
    for (const e of events) v.addEventListener(e, loop);
    const ro = new ResizeObserver(() => draw());
    ro.observe(c);
    draw();
    return () => {
      alive = false;
      for (const e of events) v.removeEventListener(e, loop);
      ro.disconnect();
      cancelAnimationFrame(raf);
      if (vfc && "cancelVideoFrameCallback" in v) v.cancelVideoFrameCallback(vfc);
    };
  }, [draw]);

  useImperativeHandle(
    ref,
    () => ({
      seekFrame: (frame: number) => {
        const v = videoRef.current;
        if (!v || !tel) return;
        const p = tel.frame_pts_ms?.[frame];
        v.pause();
        // Land inside the frame, never on its boundary.
        v.currentTime = (typeof p === "number" && Number.isFinite(p) ? p / 1000 : frame / proxyFps) + 0.25 / proxyFps;
        v.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      },
    }),
    [tel, proxyFps]
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="relative w-full overflow-hidden rounded-card" style={{ aspectRatio: `${vw} / ${vh}`, background: tokens.videoBg }}>
        <video
          ref={videoRef}
          src={ball.delivery.video_proxy_url}
          className="absolute inset-0 h-full w-full object-contain"
          controls
          muted
          playsInline
          preload="auto"
          aria-label={`Video of ${ball.delivery.label || "the shared ball"}`}
        />
        <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
      </div>
      {bodyShown ? (
        <Switch
          checked={showSkeleton}
          onChange={setShowSkeleton}
          label="Show the skeleton"
          description="The body fitted on each analysed frame. Faded, dashed joints are less certain."
        />
      ) : tel ? (
        <p className="text-sm text-ink-3">The bowler could not be tracked through the whole ball, so the skeleton is not drawn.</p>
      ) : null}
    </div>
  );
});
