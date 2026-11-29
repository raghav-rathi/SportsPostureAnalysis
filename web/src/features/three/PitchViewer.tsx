/// <reference types="vite/client" />
/**
 * 3D pitch viewer (spec 8.3, contract 15.2): a studio mannequin on a to-scale pitch (or a studio floor when
 * the clip is not calibrated), six camera presets, a ghost, trails, sigma spheres, strobe poses and event
 * markers. Renders on demand. Lazy-load the default export:
 * `const PitchViewer = lazy(() => import("../three/PitchViewer"))`, with `PitchViewerLoading` as fallback.
 */
import { Component, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { NeutralToneMapping, Vector3 } from "three";
import { Box, Camera, ChevronDown, RotateCcw, TriangleAlert } from "lucide-react";
import type { BowlingArm, TelemetryV2 } from "../../lib/types";
import { usePlaybackOptional } from "../../lib/playback";
import { useReducedMotion } from "../../lib/media";
import { useVocabulary } from "../../lib/vocabulary";
import { Button, EmptyState, IconButton, Menu, Segmented, cx, useMeasure, useTokens } from "../../ui";
import type { ThemeTokens } from "../../ui/tokens";
import { MARKER_KEYS, type MarkerKey, computeEventMarkers } from "./Bodies";
import { DEFAULT_FOV } from "./CameraRig";
import { computeBodyTrack } from "./framing";
import { HEAT_SATURATION_DEG, heatMix } from "./materials";
import Scene from "./Scene";
import { DIFF_SEGMENTS, DIFF_SEGMENT_LABEL, clamp, ffcFrameOf, finite3, heatValue } from "./skeleton";
import { useTrails } from "./Trails";
import { CAMERA_PRESETS, CAMERA_PRESET_LABEL, type CameraPreset, type DiffHeat, type PitchEventFrames, type PitchGhost } from "./types";

export type { CameraPreset, DiffHeat, PitchEventFrames, PitchGhost } from "./types";

export interface PitchViewerProps {
  telemetry: TelemetryV2;
  arm: BowlingArm;
  /** Analysis frame. Falls back to `usePlayback()`. */
  frame?: number;
  /** Controlled camera preset; uncontrolled (starting side-on) when omitted. */
  preset?: CameraPreset;
  onPresetChange?: (preset: CameraPreset) => void;
  calibrated: boolean;
  /** False for unusable clips: no body, trails, ghost or markers. */
  showBody?: boolean;
  showTrails?: boolean;
  showSigma?: boolean;
  eventFrames?: PitchEventFrames;
  ghost?: PitchGhost;
  /** Draw the primary body (A). */
  showPrimary?: boolean;
  /** Colours each segment of A by its angle change against the ghost, only beyond the noise. */
  diffHeat?: DiffHeat | null;
  strobeFrames?: number[] | null;
  /** Small embed (Home, Compare tiles): a preset menu instead of the bar, no legend. */
  compact?: boolean;
  height?: number | string;
}

const EMPTY_EVENTS: PitchEventFrames = {};
/** Canvas options as constants: R3F re-applies changed options, and the host re-renders every frame. */
const CANVAS_CAMERA = { fov: DEFAULT_FOV, near: 0.05, far: 600, position: [6, 1.4, 6] as [number, number, number] };
const CANVAS_GL = { antialias: true, powerPreference: "high-performance" as const };
const CANVAS_DPR: [number, number] = [1, 2];

/** Probed once per page: each probe creates a WebGL context, and browsers cap live contexts at about 16. */
let webglSupport: boolean | null = null;
function hasWebGL(): boolean {
  if (webglSupport !== null) return webglSupport;
  try {
    const c = document.createElement("canvas");
    const ctx = c.getContext("webgl2") ?? c.getContext("webgl");
    ctx?.getExtension("WEBGL_lose_context")?.loseContext();
    webglSupport = !!ctx;
  } catch {
    webglSupport = false;
  }
  return webglSupport;
}

class WebGLBoundary extends Component<{ onRetry: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <FallbackPanel
          title="3D view could not start"
          body="The graphics in this browser stopped responding. The video and every number still work."
          onRetry={() => {
            this.setState({ failed: false });
            this.props.onRetry();
          }}
        />
      );
    }
    return this.props.children;
  }
}

function FallbackPanel({ title, body, onRetry }: { title: string; body: string; onRetry?: () => void }) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-surface-1">
      <EmptyState
        compact
        icon={<TriangleAlert size={20} strokeWidth={1.75} />}
        title={title}
        body={body}
        action={
          onRetry ? (
            <Button size="sm" variant="secondary" onClick={onRetry} icon={<RotateCcw size={14} />}>
              Try again
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}

const glass = "border border-line-2 bg-surface-1/80 shadow-card backdrop-blur-md";

function cameraWorld(telemetry: TelemetryV2, focus: number[] | undefined): Vector3 | null {
  const c = telemetry.camera_position_world_m;
  if (!finite3(c)) return null;
  const v = new Vector3(c[0], c[1] - (telemetry.y_ground_offset_m || 0), c[2]);
  if (finite3(focus)) {
    const d = Math.hypot(v.x - focus[0], v.z - focus[2]);
    if (!(d > 1.5 && d < 90)) return null;
  }
  return v;
}

export function PitchViewer({
  telemetry,
  arm,
  frame: frameProp,
  preset: presetProp,
  onPresetChange,
  calibrated,
  showBody = true,
  showTrails = false,
  showSigma = false,
  eventFrames = EMPTY_EVENTS,
  ghost,
  showPrimary = true,
  diffHeat = null,
  strobeFrames = null,
  compact = false,
  height,
}: PitchViewerProps) {
  const tokens = useTokens();
  const vocab = useVocabulary();
  const reducedMotion = useReducedMotion();
  const playback = usePlaybackOptional();
  const [measureRef, width] = useMeasure<HTMLDivElement>();

  const n = telemetry.joints3d_world_m?.length ?? 0;
  const frame = n > 0 ? clamp(Math.round(frameProp ?? playback?.frame ?? 0), 0, n - 1) : 0;
  const frameRef = useRef(frame);
  const invalidateRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    frameRef.current = frame;
    invalidateRef.current?.();
  }, [frame]);

  const [innerPreset, setInnerPreset] = useState<CameraPreset>(presetProp ?? "side_on");
  const preset = presetProp ?? innerPreset;
  const [nonce, setNonce] = useState(0);
  const choosePreset = (p: CameraPreset) => {
    setInnerPreset(p);
    setNonce((x) => x + 1);
    onPresetChange?.(p);
  };

  const [canvasKey, setCanvasKey] = useState(0);
  const [contextLost, setContextLost] = useState(false);
  const webgl = useMemo(hasWebGL, []);
  // The dev-only renderer handle must not keep the last scene alive after this viewer unmounts.
  useEffect(() => () => void delete (window as unknown as { __r3f?: unknown }).__r3f, []);
  const cancelRef = useRef(0);
  const labelRefs = useRef<Partial<Record<MarkerKey, HTMLDivElement | null>>>({});

  // Stable event identity so callers passing a fresh object each render do not rebuild the track.
  const { bfc, ffc, uah, br, ft } = eventFrames;
  const events = useMemo<PitchEventFrames>(() => ({ bfc, ffc, uah, br, ft }), [bfc, ffc, uah, br, ft]);
  const track = useMemo(() => computeBodyTrack(telemetry, arm, events), [telemetry, arm, events]);
  const trails = useTrails(telemetry, arm);
  const markers = useMemo(() => computeEventMarkers(telemetry, arm, events), [telemetry, arm, events]);
  const camWorld = useMemo(() => cameraWorld(telemetry, telemetry.joints3d_world_m?.[ffcFrameOf(telemetry, ffc)]?.[0]), [telemetry, ffc]);
  const strobe = useMemo(() => (strobeFrames && strobeFrames.length ? strobeFrames : null), [strobeFrames]);
  const ghostOn = !!ghost && ghost.visible !== false && showBody;
  const trailsShown = showBody && showTrails && (trails.wrist || trails.head || trails.com);

  const containerStyle = { height: height ?? "100%" };
  const narrow = compact || (width > 0 && width < 720);
  // Hosts overlay their own controls top-left, so the camera bar lives top-right and folds into a menu early.
  const cameraMenu = narrow || (width > 0 && width < 1000);

  if (n === 0) {
    return (
      <div className="relative grid place-items-center overflow-hidden rounded-card border border-line-1 bg-surface-1" style={containerStyle}>
        <EmptyState
          compact
          icon={<Box size={20} strokeWidth={1.75} />}
          title="No 3D body for this ball"
          body="The 3D pose was not reconstructed for this clip, so there is nothing to show here. The video view still works."
        />
      </div>
    );
  }

  const presetLabel = CAMERA_PRESET_LABEL[preset];
  const matchFallback = preset === "match" && !camWorld;

  return (
    <div
      ref={measureRef}
      className="relative isolate overflow-hidden rounded-card border border-line-1"
      style={{ ...containerStyle, background: tokens.stage3d.sky }}
    >
      {!webgl ? (
        <FallbackPanel title="3D view is not available" body="This browser cannot draw 3D graphics. The video and every number still work." />
      ) : contextLost ? (
        <FallbackPanel
          title="3D view paused"
          body="The graphics context was lost, often after the device ran low on memory."
          onRetry={() => {
            setContextLost(false);
            setCanvasKey((k) => k + 1);
          }}
        />
      ) : (
        <WebGLBoundary onRetry={() => setCanvasKey((k) => k + 1)}>
          <div
            className="absolute inset-0"
            role="img"
            aria-label={`3D view of the bowler, ${presetLabel} camera. Drag to orbit, scroll or pinch to zoom.`}
          >
            <Canvas
              key={canvasKey}
              frameloop="demand"
              shadows
              dpr={CANVAS_DPR}
              camera={CANVAS_CAMERA}
              gl={CANVAS_GL}
              onCreated={({ gl, invalidate, scene, camera, get }) => {
                gl.toneMapping = NeutralToneMapping;
                gl.toneMappingExposure = 1;
                invalidateRef.current = invalidate;
                if (import.meta.env.DEV) (window as unknown as { __r3f: unknown }).__r3f = { gl, invalidate, scene, camera, get };
                gl.domElement.addEventListener("webglcontextlost", (ev) => {
                  ev.preventDefault();
                  setContextLost(true);
                });
              }}
            >
              <Scene
                telemetry={telemetry}
                arm={arm}
                tokens={tokens}
                frameRef={frameRef}
                calibrated={calibrated}
                showBody={showBody}
                showTrails={showTrails}
                showSigma={showSigma}
                eventFrames={events}
                ghost={ghost ?? null}
                showPrimary={showPrimary}
                diffHeat={diffHeat}
                strobeFrames={strobe}
                preset={preset}
                nonce={nonce}
                reducedMotion={reducedMotion}
                cancelRef={cancelRef}
                labelRefs={labelRefs}
                camWorld={camWorld}
                track={track}
                trails={trails}
                markers={markers}
              />
            </Canvas>
          </div>
        </WebGLBoundary>
      )}

      {/* Soft vignette toward the horizon colour. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: `radial-gradient(ellipse 75% 70% at 50% 45%, ${tokens.stage3d.sky}00 55%, ${tokens.stage3d.sky}A6 100%)` }}
      />
      {/* Event labels, positioned by the scene each render. */}
      {showBody && webgl && !contextLost && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {markers.map((m) => (
            <div
              key={m.key}
              ref={(el) => {
                labelRefs.current[m.key] = el;
              }}
              className="absolute left-0 top-0 whitespace-nowrap rounded-chip border border-line-2 bg-surface-1/85 px-1.5 py-0.5 text-caption text-ink-1 shadow-card backdrop-blur-sm transition-opacity duration-fast"
              style={{ visibility: "hidden" }}
            >
              {vocab.eventChip(m.key)}
            </div>
          ))}
        </div>
      )}

      <div className="absolute right-3 top-3 flex items-center gap-2">
        {!calibrated && <SceneChip>Pitch not calibrated</SceneChip>}
        {matchFallback && <SceneChip>{narrow ? "Phone position unknown" : "Phone position unknown, showing side-on"}</SceneChip>}
        {cameraMenu ? (
          <Menu
            label="Camera"
            placement="bottom-end"
            items={CAMERA_PRESETS.map((p) => ({ id: p, label: CAMERA_PRESET_LABEL[p], checked: p === preset, onSelect: () => choosePreset(p) }))}
            trigger={(props) => (
              <button
                {...props}
                type="button"
                className={cx(
                  glass,
                  "inline-flex h-9 min-h-target items-center gap-1.5 rounded-control px-3 text-sm font-medium text-ink-1 transition-colors duration-fast ease-std hover:bg-surface-3/90"
                )}
              >
                <Camera size={15} strokeWidth={1.75} className="text-ink-3" />
                {presetLabel}
                <ChevronDown size={14} className="text-ink-3" />
              </button>
            )}
          />
        ) : (
          <Segmented
            label="Camera"
            size="sm"
            value={preset}
            onChange={choosePreset}
            options={CAMERA_PRESETS.map((p) => ({ value: p, label: CAMERA_PRESET_LABEL[p] }))}
            className={cx(glass, "bg-surface-1/80")}
          />
        )}
        <IconButton
          aria-label="Reset camera"
          variant="overlay"
          size="sm"
          onClick={() => setNonce((x) => x + 1)}
          className={glass}
          icon={<RotateCcw size={15} strokeWidth={1.75} />}
        />
      </div>

      {(!compact || diffHeat) && (
        <Legend
          tokens={tokens}
          compact={compact}
          trails={trailsShown ? trails : null}
          sigma={showBody && showSigma && showPrimary}
          ghost={ghostOn ? ghost : null}
          strobeCount={showBody && strobe ? strobe.length : 0}
          diffHeat={showBody && showPrimary ? diffHeat : null}
        />
      )}
    </div>
  );
}

function SceneChip({ children }: { children: ReactNode }) {
  return (
    <span className={cx(glass, "inline-flex h-8 items-center rounded-chip px-2.5 text-caption text-ink-2")}>{children}</span>
  );
}

function Dot({ colour, dashed }: { colour: string; dashed?: boolean }) {
  return dashed ? (
    <span aria-hidden="true" className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: colour }} />
  ) : (
    <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ background: colour }} />
  );
}

function Legend({
  tokens,
  compact,
  trails,
  sigma,
  ghost,
  strobeCount,
  diffHeat,
}: {
  tokens: ThemeTokens;
  compact: boolean;
  trails: { wrist: unknown; head: unknown; com: unknown } | null;
  sigma: boolean;
  ghost: PitchGhost | null | undefined;
  strobeCount: number;
  diffHeat: DiffHeat | null;
}) {
  const changed = useMemo(() => {
    if (!diffHeat) return [];
    return DIFF_SEGMENTS.filter((s) => {
      const d = heatValue(diffHeat.segmentDeltaDeg, s);
      const noise = heatValue(diffHeat.noiseDeg, s) ?? 0;
      return d != null && d > noise;
    });
  }, [diffHeat]);
  const heatStops = useMemo(
    () => [0, 0.5, 1].map((t) => `#${heatMix(tokens, t * HEAT_SATURATION_DEG).getHexString()}`),
    [tokens]
  );
  const rows: ReactNode[] = [];
  if (!compact && trails) {
    rows.push(
      <span key="trails" className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
        {trails.wrist ? (
          <span className="inline-flex items-center gap-1.5">
            <Dot colour={tokens.data.wrist} />
            Wrist path
          </span>
        ) : null}
        {trails.head ? (
          <span className="inline-flex items-center gap-1.5">
            <Dot colour={tokens.data.head} />
            Head path
          </span>
        ) : null}
        {trails.com ? (
          <span className="inline-flex items-center gap-1.5">
            <Dot colour={tokens.data.com} />
            Centre of mass
          </span>
        ) : null}
      </span>
    );
  }
  if (!compact && sigma) {
    rows.push(
      <span key="sigma" className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block h-3 w-3 rounded-full border border-line-3 bg-ink-1/10" />
        Spheres show each joint's likely range (1 sigma)
      </span>
    );
  }
  if (!compact && ghost) {
    rows.push(
      <span key="ghost" className="flex flex-col gap-0.5">
        <span className="inline-flex items-center gap-1.5">
          <Dot colour={tokens.data.ghost} dashed />
          <span className="text-ink-1">{ghost.label}</span>
          <span>{ghost.mirror ? "mirrored, " : ""}lined up at front-foot landing</span>
        </span>
        {ghost.disclaimer ? <span className="text-ink-3">{ghost.disclaimer}</span> : null}
      </span>
    );
  }
  if (!compact && strobeCount > 0) {
    rows.push(
      <span key="strobe">
        {strobeCount} poses, the earliest faintest
      </span>
    );
  }
  if (diffHeat) {
    rows.push(
      <span key="heat" className="flex flex-col gap-1">
        <span className="inline-flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full border border-line-2" style={{ background: tokens.mannequin }} />
            Within noise
          </span>
          <span aria-hidden="true" className="inline-block h-2 w-16 rounded-full" style={{ background: `linear-gradient(90deg, ${heatStops.join(",")})` }} />
          <span className="tabular">{HEAT_SATURATION_DEG}° beyond</span>
        </span>
        {!compact && (
          <span className="text-ink-3">
            {changed.length === 0
              ? "No segment differs beyond the noise at this moment."
              : `Differs beyond noise: ${changed.map((s) => DIFF_SEGMENT_LABEL[s].toLowerCase()).join(", ")}.`}
          </span>
        )}
      </span>
    );
  }
  if (rows.length === 0) return null;
  return (
    <div
      className={cx(
        glass,
        "pointer-events-none absolute bottom-3 left-3 flex max-w-[min(30rem,calc(100%-1.5rem))] flex-col gap-1.5 rounded-control px-3 py-2 text-caption text-ink-2"
      )}
    >
      {rows}
    </div>
  );
}

export default PitchViewer;
