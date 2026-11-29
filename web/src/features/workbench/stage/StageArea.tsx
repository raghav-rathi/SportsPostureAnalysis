/**
 * The stage (v7 spec 5.2): an inverted card holding the video, the 3D view, both, or the moments. Controls sit in
 * the stage scope: the view switch top left, and exactly two buttons top right, Overlays (the layer list in a
 * popover) and Draw (shows the tool strip). Nothing else floats over the video unless the user asked for it.
 * Both gives the video its aspect-fit width at full stage height and the 3D pane the rest (at least 320 px,
 * otherwise the panes stack). Unusable clips show only the raw video and a one-line reason.
 */
import { Suspense, lazy, useCallback, useMemo, useState, type ReactNode } from "react";
import { CircleAlert, PencilLine, X } from "lucide-react";
import { api } from "../../../lib/api";
import { usePlayback } from "../../../lib/playback";
import { Button, Segmented, cx } from "../../../ui";
import { PitchViewerLoading } from "../../three/PitchViewerLoading";
import { MomentsStage } from "../inspector/MomentsStage";
import { useRecorder } from "../inspector/recorder";
import { useWorkbench, type StageMode } from "../WorkbenchContext";
import { GhostMenu } from "./GhostMenu";
import { OverlaysButton, type LayerAvailability } from "./LayerControls";
import { ToolDock } from "./ToolDock";
import { TOOLS } from "./tools";
import { unusableReason } from "./UnusablePanel";
import { VideoStage, drawingCapabilities, type DrawTool } from "./VideoStage";
import type { DrawingsApi } from "./useDrawings";
import type { RetrackState } from "./useRetrack";
import { useSize } from "./useSize";

const PitchViewer = lazy(() => import("../../three/PitchViewer"));

const MIN_3D_PX = 320;

export interface StageAreaProps {
  variant: "desktop" | "phone";
  tool: DrawTool;
  setTool: (t: DrawTool) => void;
  /** The tool strip is showing (desktop). */
  drawOn: boolean;
  setDrawOn: (on: boolean) => void;
  drawingsApi: DrawingsApi;
  pinNew: boolean;
  setPinNew: (v: boolean) => void;
  zoom: number;
  setZoom: (z: number) => void;
  retrack: RetrackState;
  /** Called when part of a trail is hidden for noise, so the Overlays list can say why. */
  onTrailNoisyChange?: (noisy: boolean) => void;
  trailNoisy: boolean;
  /** Floating panel at the bottom of the stage (Check the moments). */
  bottomPanel?: ReactNode;
}

export function useLayerAvailability(): LayerAvailability {
  const wb = useWorkbench();
  const tel = wb.detail.telemetry;
  const fs = wb.detail.fact_sheet;
  return {
    calibration: tel?.is_crease_calibrated ? null : "Off: the pitch is not calibrated for this clip. Calibrate it from the More menu.",
    ball: wb.ballOverlay || fs?.ball?.anchors ? null : "Mark the bounce in the Ball flight tab first",
    com: tel?.com_2d_px || tel?.trails?.["2d_px"]?.com ? null : "Not available for this clip",
  };
}

export function StageArea({
  variant,
  tool,
  setTool,
  drawOn,
  setDrawOn,
  drawingsApi,
  pinNew,
  setPinNew,
  zoom,
  setZoom,
  retrack,
  onTrailNoisyChange,
  trailNoisy,
  bottomPanel,
}: StageAreaProps) {
  const wb = useWorkbench();
  const { frame } = usePlayback();
  const { detail, usable, layers, mode } = wb;
  const tel = detail.telemetry;
  const fs = detail.fact_sheet;
  const [measureRef, { width, height: stageH }] = useSize<HTMLDivElement>();
  const phone = variant === "phone";
  const availability = useLayerAvailability();
  const caps = useMemo(() => drawingCapabilities(fs, tel, usable), [fs, tel, usable]);
  // A finished re-track rewrites the proxy video and frames at the same URLs, so bust the browser cache.
  const v = retrack.mediaVersion ? `v=${encodeURIComponent(retrack.mediaVersion)}` : "";
  const frameImageUrl = useCallback((f: number) => `${api.deliveries.frameUrl(wb.id, f, 960)}${v ? `&${v}` : ""}`, [wb.id, v]);
  const aspect = tel ? tel.width / Math.max(1, tel.height) : 16 / 9;
  const calibrated = !!tel?.is_crease_calibrated;
  const [reasonOpen, setReasonOpen] = useState(true);

  // Unusable: raw video, no skeleton, labels, trails, calibration or ball marks.
  const effectiveLayers = useMemo(
    () =>
      usable
        ? layers
        : { ...layers, skeleton: false, angleChips: false, trails: { wrist: false, head: false, com: false }, calibration: false, ball: false },
    [usable, layers]
  );

  const tapHandler = retrack.active ? retrack.onTap : wb.stageTapHandler ?? undefined;
  const video = (
    <VideoStage
      telemetry={tel}
      factSheet={fs}
      videoUrl={`${api.deliveries.videoUrl(wb.id)}${v ? `?${v}` : ""}`}
      frameImageUrl={frameImageUrl}
      arm={wb.arm}
      layers={effectiveLayers}
      focus={usable ? wb.focus : null}
      onTrailNoisyChange={onTrailNoisyChange}
      drawings={drawingsApi.drawings}
      onDrawingsChange={drawingsApi.setDrawings}
      tool={retrack.active || wb.stageTapHandler ? "select" : tool}
      onTap={tapHandler}
      ballOverlay={usable ? wb.ballOverlay : null}
      pinNew={pinNew}
      zoom={zoom}
      onZoomChange={setZoom}
      trackBoxes={retrack.active ? retrack.boxesAt(frame) : null}
      bodyAvailable={usable}
      onDrawingCommitted={(s) => (s.type === "text" ? setTool("select") : undefined)}
      ariaLabel={`${detail.delivery.label || "Ball"} video, frame ${frame}`}
    />
  );

  const pitch = tel ? (
    <Suspense fallback={<PitchViewerLoading height="100%" compact={phone} />}>
      <PitchViewer
        telemetry={tel}
        arm={wb.arm}
        calibrated={calibrated}
        showBody={usable}
        showTrails={layers.trails.wrist || layers.trails.head || layers.trails.com}
        showSigma={layers.sigma}
        eventFrames={wb.events}
        ghost={wb.ghostData ? { ...wb.ghostData, style: "wireframe", visible: true } : undefined}
        compact={phone}
        height="100%"
      />
    </Suspense>
  ) : null;

  // Pane sizing from the measured stage.
  const fitW = Math.round(stageH * aspect);
  const sideBySide = mode === "split" && width - fitW >= MIN_3D_PX;

  let body: ReactNode;
  if (!usable || mode === "video") {
    body = <div className="absolute inset-0">{video}</div>;
  } else if (mode === "split") {
    body = sideBySide ? (
      <div className="absolute inset-0 flex">
        <div className="relative h-full shrink-0" style={{ width: fitW }}>
          {video}
        </div>
        <div className="relative h-full min-w-0 flex-1 border-l border-line-1">{pitch}</div>
      </div>
    ) : (
      <div className="absolute inset-0 flex flex-col">
        <div className="relative min-h-0 flex-1">{video}</div>
        <div className="relative min-h-0 flex-1 border-t border-line-1">{pitch}</div>
      </div>
    );
  } else if (mode === "3d") {
    body = <div className="absolute inset-0">{pitch}</div>;
  } else {
    body = (
      <div className="absolute inset-0 overflow-y-auto bg-surface-1">
        <MomentsStage />
      </div>
    );
  }

  const drawable = (mode === "video" || mode === "split") && !retrack.active && !wb.stageTapHandler;
  const activeTool = TOOLS.find((t) => t.id === tool) ?? null;
  // The 3D view and the moments are drawn on paper, so their controls use the paper tokens.
  const onPaper = mode === "3d" || mode === "moments";

  return (
    <div ref={measureRef} data-stage-root className="relative h-full w-full overflow-hidden bg-video">
      {body}
      <div data-theme={onPaper ? undefined : "stage"} className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-start gap-2 p-3">
        <div className="flex w-full items-start justify-between gap-2">
          {!phone ? (
            <div data-stage-reserve className="pointer-events-auto rounded-control bg-surface-0 backdrop-blur-md">
              <StageViewSwitch />
            </div>
          ) : null}
          {!phone && (mode === "video" || mode === "split") ? (
            <div data-stage-reserve className="pointer-events-auto flex items-center gap-1.5">
              {usable ? <OverlaysButton layers={layers} setLayers={wb.setLayers} unavailable={availability} show3d={mode === "split"} trailNoisy={trailNoisy} /> : null}
              <Button
                size="sm"
                variant="secondary"
                aria-pressed={drawOn}
                icon={<PencilLine size={16} strokeWidth={1.5} />}
                onClick={() => setDrawOn(!drawOn)}
                className={cx("backdrop-blur-md", drawOn ? "!bg-surface-4 !text-ink-1 !shadow-[0_0_0_1px_var(--line-3)]" : "bg-surface-0")}
                disabled={!drawable}
              >
                Draw
              </Button>
            </div>
          ) : null}
        </div>
        {!phone && drawOn && drawable ? (
          <div data-stage-reserve className="pointer-events-none flex max-w-full flex-col items-start gap-1.5">
            <ToolDock
              variant="strip"
              tool={tool}
              onTool={setTool}
              caps={caps}
              drawingsApi={drawingsApi}
              frame={frame}
              pinNew={pinNew}
              onPinNew={setPinNew}
              zoom={zoom}
              onZoom={setZoom}
            />
            {activeTool && activeTool.id !== "select" ? (
              <p role="status" className="max-w-[560px] rounded-control bg-surface-0 px-2.5 py-1 text-caption text-ink-2 backdrop-blur-md">
                <span className="text-ink-1">{activeTool.label}:</span> {activeTool.hint}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {usable && !phone && (mode === "3d" || mode === "split") ? (
        <div className="pointer-events-none absolute bottom-4 right-3">
          <GhostMenu />
        </div>
      ) : null}
      {retrack.active ? (
        <div data-theme="stage" className={cx("absolute inset-x-0 flex justify-center px-3", phone ? "bottom-2" : "bottom-4")}>
          <div className="flex items-center gap-3 rounded-full bg-surface-0 py-1.5 pl-4 pr-1.5 backdrop-blur-md">
            <span className="text-sm text-ink-1">Tap the bowler on this frame. Step to a frame where they are clear.</span>
            <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.5} />} onClick={retrack.cancel}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {retrack.progressText ? (
        <div data-theme="stage" className="absolute bottom-4 left-1/2 -translate-x-1/2">
          <div data-stage-reserve className="rounded-full bg-surface-0 px-3 py-1 text-caption text-ink-2 backdrop-blur-md" role="status">
            {retrack.progressText}
          </div>
        </div>
      ) : null}
      {!usable && !retrack.active && reasonOpen ? (
        <div data-theme="stage" className="absolute inset-x-0 bottom-3 flex justify-center px-3">
          <p className="flex max-w-[560px] items-start gap-2 rounded-card bg-surface-0 py-2 pl-3 pr-1 text-sm text-ink-1 backdrop-blur-md" role="status">
            <CircleAlert size={16} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1">{unusableReason(detail)}</span>
            <button type="button" aria-label="Hide the reason" onClick={() => setReasonOpen(false)} className="grid h-6 w-6 shrink-0 place-items-center rounded-control text-ink-3 hover:text-ink-1">
              <X size={14} strokeWidth={1.5} />
            </button>
          </p>
        </div>
      ) : null}
      {bottomPanel ? <div className="absolute inset-x-0 bottom-4 flex justify-center px-4">{bottomPanel}</div> : null}
    </div>
  );
}

/** Video, 3D, Both, Moments. Over the stage on desktop; under the timeline on phones, so nothing covers the picture. */
export function StageViewSwitch({ block }: { block?: boolean }) {
  const wb = useWorkbench();
  const { usable, mode } = wb;
  // A lesson records the stage canvas: switching view would remount it and freeze the recording.
  const rec = useRecorder();
  const locked = (rec.phase === "starting" || rec.phase === "recording" || rec.phase === "paused") && rec.kind === "lesson";
  const lockOf = (m: StageMode) => locked && m !== mode;
  const options = [
    { value: "video" as StageMode, label: "Video", disabled: lockOf("video") },
    { value: "3d" as StageMode, label: "3D", disabled: !usable || lockOf("3d") },
    { value: "split" as StageMode, label: "Both", ariaLabel: "Video and 3D", disabled: !usable || lockOf("split") },
    { value: "moments" as StageMode, label: "Moments", disabled: !usable || lockOf("moments") },
  ];
  // On touch screens each segment gets a 44 px hit area.
  return (
    <Segmented
      label="Stage view"
      size="sm"
      value={mode}
      onChange={wb.setMode}
      options={options}
      block={block}
      className="coarse:[&_button]:min-h-target coarse:[&_button]:min-w-target"
    />
  );
}
