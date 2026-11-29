/**
 * The stage (spec 8.1): mode switch (Video, Video+3D, 3D, Moments), overlay chips, the tool dock and the
 * panes. Video+3D gives the video its aspect-fit width at full stage height and the 3D pane the rest (at
 * least 320 px, otherwise the panes stack). Unusable clips show only the raw video and the explanation.
 */
import { Suspense, lazy, useCallback, useMemo, type ReactNode } from "react";
import { Box, Clapperboard, Columns2, LayoutGrid, X } from "lucide-react";
import { api } from "../../../lib/api";
import { usePlayback } from "../../../lib/playback";
import { Button, Segmented, cx } from "../../../ui";
import { PitchViewerLoading } from "../../three/PitchViewerLoading";
import { MomentsStage } from "../inspector/MomentsStage";
import { useWorkbench, type StageMode } from "../WorkbenchContext";
import { useSize } from "./useSize";
import { LayerChips, type LayerAvailability } from "./LayerControls";
import { GhostMenu } from "./GhostMenu";
import { ToolDock } from "./ToolDock";
import { UnusablePanel } from "./UnusablePanel";
import { VideoStage, drawingCapabilities, type DrawTool } from "./VideoStage";
import type { DrawingsApi } from "./useDrawings";
import type { RetrackState } from "./useRetrack";
import { useRecorder } from "../inspector/recorder";

const PitchViewer = lazy(() => import("../../three/PitchViewer"));

const MIN_3D_PX = 320;

export interface StageAreaProps {
  variant: "desktop" | "phone";
  tool: DrawTool;
  setTool: (t: DrawTool) => void;
  drawingsApi: DrawingsApi;
  pinNew: boolean;
  setPinNew: (v: boolean) => void;
  zoom: number;
  setZoom: (z: number) => void;
  retrack: RetrackState;
  /** Floating panel at the bottom of the stage (Check events). */
  bottomPanel?: ReactNode;
}

export function useLayerAvailability(): LayerAvailability {
  const wb = useWorkbench();
  const tel = wb.detail.telemetry;
  const fs = wb.detail.fact_sheet;
  return {
    calibration: tel?.is_crease_calibrated ? null : "Pitch not calibrated for this clip",
    ball: wb.ballOverlay || fs?.ball?.anchors ? null : "Mark the bounce in the Ball tab first",
    com: tel?.com_2d_px || tel?.trails?.["2d_px"]?.com ? null : "Not available for this clip",
  };
}

export function StageArea({ variant, tool, setTool, drawingsApi, pinNew, setPinNew, zoom, setZoom, retrack, bottomPanel }: StageAreaProps) {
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

  // Unusable: raw video, no skeleton, chips, trails, calibration or ball marks.
  const effectiveLayers = useMemo(
    () =>
      usable
        ? layers
        : { ...layers, skeleton: false, angleChips: false, trails: { wrist: false, head: false, com: false }, calibration: false, ball: false },
    [usable, layers]
  );

  // A lesson records this stage canvas: switching view would remount it and freeze the recording.
  const rec = useRecorder();
  const locked = (rec.phase === "starting" || rec.phase === "recording" || rec.phase === "paused") && rec.kind === "lesson";
  const lockOf = (m: StageMode) => locked && m !== mode;
  const modeOptions = [
    { value: "video" as StageMode, label: phone ? "" : "Video", ariaLabel: "Video", icon: <Clapperboard size={16} strokeWidth={1.75} />, disabled: lockOf("video") },
    { value: "split" as StageMode, label: phone ? "" : "Video+3D", ariaLabel: "Video and 3D", icon: <Columns2 size={16} strokeWidth={1.75} />, disabled: !usable || lockOf("split") },
    { value: "3d" as StageMode, label: phone ? "" : "3D", ariaLabel: "3D", icon: <Box size={16} strokeWidth={1.75} />, disabled: !usable || lockOf("3d") },
    { value: "moments" as StageMode, label: phone ? "" : "Moments", ariaLabel: "Moments", icon: <LayoutGrid size={16} strokeWidth={1.75} />, disabled: !usable || lockOf("moments") },
  ];

  const tapHandler = retrack.active ? retrack.onTap : wb.stageTapHandler ?? undefined;
  const video = (
    <VideoStage
      telemetry={tel}
      factSheet={fs}
      videoUrl={`${api.deliveries.videoUrl(wb.id)}${v ? `?${v}` : ""}`}
      frameImageUrl={frameImageUrl}
      arm={wb.arm}
      layers={effectiveLayers}
      highlightJoints={usable ? wb.focus?.joints : undefined}
      caption={usable ? wb.focus?.caption : null}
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

  const showDock = !phone && (mode === "video" || mode === "split") && !retrack.active && !wb.stageTapHandler;
  const showChips = !phone && usable && (mode === "video" || mode === "split");

  return (
    <div ref={measureRef} data-stage-root className="relative h-full w-full overflow-hidden bg-video">
      {body}
      {/* Top overlay row: mode switch and overlay chips. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
        <div data-stage-reserve className="pointer-events-auto rounded-control bg-surface-0/70 backdrop-blur-md">
          <Segmented label="Stage view" size="sm" value={mode} onChange={wb.setMode} options={modeOptions} />
        </div>
        {showChips ? <LayerChips layers={layers} setLayers={wb.setLayers} unavailable={availability} show3d={mode === "split"} /> : null}
      </div>
      {showDock ? (
        <div className="pointer-events-none absolute bottom-3 left-3 top-16 flex items-center">
          <div data-stage-reserve className="flex">
            <ToolDock
              variant="dock"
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
          </div>
        </div>
      ) : null}
      {usable && !phone && (mode === "3d" || mode === "split") ? (
        <div className="pointer-events-none absolute bottom-4 right-3">
          <GhostMenu />
        </div>
      ) : null}
      {retrack.active ? (
        <div className={cx("absolute inset-x-0 flex justify-center px-3", phone ? "bottom-2" : "bottom-4")}>
          <div className="flex items-center gap-3 rounded-full border border-line-2 bg-surface-3/95 py-1.5 pl-4 pr-1.5 shadow-pop backdrop-blur-md">
            <span className="text-sm text-ink-1">Tap the bowler on this frame. Step to a frame where they are clear.</span>
            <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.75} />} onClick={retrack.cancel}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {retrack.progressText ? (
        <div data-stage-reserve className="absolute right-3 top-14 rounded-full bg-surface-0/80 px-3 py-1 text-caption text-ink-2 backdrop-blur" role="status">
          {retrack.progressText}
        </div>
      ) : null}
      {!usable && !retrack.active && !phone ? (
        <div className="absolute inset-x-0 bottom-4 flex justify-center px-4">
          <UnusablePanel detail={detail} onRetrack={retrack.start} className="w-full max-w-[560px]" />
        </div>
      ) : null}
      {bottomPanel ? <div className="absolute inset-x-0 bottom-4 flex justify-center px-4">{bottomPanel}</div> : null}
    </div>
  );
}
