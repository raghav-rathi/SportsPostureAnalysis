/**
 * Ball page `#/ball/:id` (v7 spec 5.2). The video is the page. Desktop: one header row, then the stage as an
 * inverted card on paper with the transport, the timeline and the closed Charts bar under it, and the 400 px
 * inspector (Review, Numbers, Ball flight, Notes) on the right; only the inspector body scrolls. Tablet: the
 * inspector is a right sheet. Phone: a sticky player with its transport and scrubber, then the inspector as the
 * page body (the review step first), and one sheet for overlays and drawing. `t`, `tab`, `mode`, `step` and
 * `check` stay in the URL.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Film, Layers, PanelRight, Trash2, X } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, setQuery, useQueryInt, useRoute } from "../../app/router";
import { ApiError } from "../../lib/api";
import { useKeymap } from "../../lib/keymap";
import { useMediaQuery } from "../../lib/media";
import { PlaybackProvider, usePlayback, usePlaybackControls } from "../../lib/playback";
import { useDelivery } from "../../lib/queries";
import type { DeliveryDetail } from "../../lib/types";
import { Button, EmptyState, ErrorState, IconButton, LinkButton, Sheet, Skeleton, cx } from "../../ui";
import { WorkbenchActionsCtx, type WorkbenchActions } from "./actions";
import { ChartsDrawer } from "./charts/ChartsDrawer";
import { Inspector } from "./inspector/Inspector";
import { resetRecording, toggleLessonRecording, useRecorder } from "./inspector/recorder";
import { LayerList } from "./stage/LayerControls";
import { StageArea, StageViewSwitch, useLayerAvailability } from "./stage/StageArea";
import { ToolDock } from "./stage/ToolDock";
import { drawingCapabilities, type DrawTool } from "./stage/VideoStage";
import { useDrawings } from "./stage/useDrawings";
import { useRetrack } from "./stage/useRetrack";
import { Timeline } from "./timeline/Timeline";
import { CheckEvents } from "./transport/CheckEvents";
import { MomentButtons, TransportBar } from "./transport/TransportBar";
import { useWorkbenchKeys } from "./useWorkbenchKeys";
import { WorkbenchHeader } from "./WorkbenchHeader";
import { WorkbenchProvider, eventFramesOf, useWorkbench } from "./WorkbenchContext";

export default function WorkbenchPage() {
  const route = useRoute();
  const id = route.params.id ?? "";
  const q = useDelivery(id);
  const detail = q.data;
  const label = detail?.delivery.label || "Ball";
  usePageMeta({
    title: label,
    crumbs: [
      { label: "Balls", href: href.library() },
      ...(detail?.delivery.session_id ? [{ label: "Session", href: href.session(detail.delivery.session_id) }] : []),
    ],
  });

  if (q.isPending) return <WorkbenchSkeleton />;
  if (q.isError || !detail) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="flex h-full items-center justify-center p-6">
        {notFound ? (
          <EmptyState
            icon={<Trash2 size={24} strokeWidth={1.5} />}
            title="This ball is not here"
            body="It may have been deleted. Deleted balls stay in Recently deleted for 30 days."
            action={
              <LinkButton href={href.settings("deleted")} variant="secondary">
                Open Recently deleted
              </LinkButton>
            }
          />
        ) : (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
        )}
      </div>
    );
  }
  return <BallWorkbench key={id} id={id} detail={detail} />;
}

function WorkbenchSkeleton() {
  return (
    <div className="flex h-full min-h-[70dvh] flex-col bg-surface-1 px-4" aria-busy="true" aria-label="Loading the ball">
      <div className="flex h-14 items-center gap-3">
        <Skeleton width={220} height={24} />
        <Skeleton width={200} height={16} />
      </div>
      <div className="flex min-h-0 flex-1 gap-4 pb-4">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="relative min-h-[240px] flex-1 rounded-card bg-video">
            <div className="absolute inset-0 flex items-center justify-center">
              <Film size={32} strokeWidth={1.5} className="text-video-ink opacity-40" aria-hidden />
            </div>
          </div>
          <Skeleton height={32} />
          <Skeleton height={56} />
        </div>
        <div className="hidden w-[400px] flex-col gap-3 xl:flex">
          <Skeleton height={36} />
          <Skeleton height={140} />
          <Skeleton height={96} />
        </div>
      </div>
    </div>
  );
}

function BallWorkbench({ id, detail }: { id: string; detail: DeliveryDetail }) {
  const tel = detail.telemetry;
  const [t] = useQueryInt("t");
  const events = useMemo(() => eventFramesOf(detail), [detail]);
  const initialFrame = useMemo(() => t ?? events.br ?? events.ffc ?? 0, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const frameTimes = tel?.time_rel_ffc_ms?.length === tel?.num_frames ? tel?.time_rel_ffc_ms : tel?.frame_pts_ms;
  const onSettled = useCallback((f: number) => setQuery({ t: f }), []);
  return (
    <PlaybackProvider
      numFrames={tel?.num_frames ?? detail.fact_sheet?.audit?.num_frames ?? 1}
      fps={tel?.analysis_fps ?? detail.fact_sheet?.audit?.fps ?? 30}
      frameTimesMs={frameTimes}
      events={events}
      initialFrame={initialFrame}
      onSettledFrame={onSettled}
    >
      <WorkbenchProvider id={id} detail={detail}>
        <WorkbenchLayout />
      </WorkbenchProvider>
    </PlaybackProvider>
  );
}

function WorkbenchLayout() {
  const wb = useWorkbench();
  const { detail, id, usable } = wb;
  const pb = usePlayback();
  const controls = usePlaybackControls();
  const desktop = useMediaQuery("(min-width: 1280px)");
  const tablet = useMediaQuery("(min-width: 768px)");
  const variant = desktop ? "desktop" : tablet ? "tablet" : "phone";
  const regionRef = useRef<HTMLDivElement>(null);
  const inspectorBtn = useRef<HTMLButtonElement>(null);
  const toolsBtn = useRef<HTMLButtonElement>(null);

  const drawingsApi = useDrawings(id, detail.annotations);
  const retrack = useRetrack(id, detail.telemetry, wb.refresh);
  const [tool, setTool] = useState<DrawTool>("select");
  const [drawOn, setDrawOnState] = useState(false);
  const [pinNew, setPinNew] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [chartsOpen, setChartsOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [trailNoisy, setTrailNoisy] = useState(false);
  const caps = useMemo(() => drawingCapabilities(detail.fact_sheet, detail.telemetry, usable), [detail.fact_sheet, detail.telemetry, usable]);
  const availability = useLayerAvailability();
  const canCheckEvents = !!detail.fact_sheet && !!detail.telemetry;
  const canRetrack = !!detail.telemetry;
  const rec = useRecorder();

  // Turning Draw off returns to select; picking a tool by its key shows the strip.
  const setDrawOn = useCallback((on: boolean) => {
    setDrawOnState(on);
    if (!on) setTool("select");
  }, []);
  useEffect(() => {
    if (tool !== "select") setDrawOnState(true);
  }, [tool]);

  // A recording never outlives the ball it belongs to. This lives here, not in the Inspector, so closing the
  // tablet inspector sheet (which unmounts it) keeps a voice-over running.
  useEffect(() => () => resetRecording(), [id]);

  useKeymap([
    {
      keys: "r",
      description: rec.phase === "recording" ? "Pause the voice-over" : "Record a voice-over",
      group: "Notes",
      run: () => {
        if (wb.inspectorTab !== "notes") wb.setInspectorTab("notes");
        toggleLessonRecording();
      },
    },
  ]);

  // URL `t` changed from outside (a link to a frame of this ball): seek there.
  const [t] = useQueryInt("t");
  useEffect(() => {
    if (t !== null && t !== controls.frameRef.current) controls.seek(t);
  }, [t, controls]);

  // The focus follows its frame; stepping away clears it.
  const prevFrame = useRef(pb.frame);
  useEffect(() => {
    if (prevFrame.current === pb.frame) return;
    prevFrame.current = pb.frame;
    if (wb.focus && wb.focus.frame !== null && wb.focus.frame !== pb.frame) wb.setFocus(null);
  }, [pb.frame, wb]);

  // Starting retrack or a stage tap mode cancels drawing tools.
  useEffect(() => {
    if (retrack.active || wb.stageTapHandler) setTool("select");
  }, [retrack.active, wb.stageTapHandler]);

  useWorkbenchKeys({
    region: regionRef,
    tool,
    setTool,
    caps,
    pinNew,
    setPinNew,
    zoom,
    setZoom,
    drawingsApi,
    drawingEnabled: !retrack.active && !wb.stageTapHandler && (wb.mode === "video" || wb.mode === "split"),
    escape: retrack.active ? retrack.cancel : tool !== "select" ? () => setTool("select") : drawOn ? () => setDrawOn(false) : zoom > 1 ? () => setZoom(1) : null,
  });

  const startCheck = useCallback(() => {
    setChecking(true);
    if (wb.mode !== "video" && wb.mode !== "split") wb.setMode("video");
  }, [wb]);
  const actions = useMemo<WorkbenchActions>(
    () => ({ checkMoments: canCheckEvents ? startCheck : null, checking, retrack: canRetrack ? retrack.start : null }),
    [canCheckEvents, checking, canRetrack, startCheck, retrack.start]
  );
  const checkPanel = checking ? <CheckEvents region={regionRef} onClose={() => setChecking(false)} /> : null;
  const research = wb.researchView;
  const aspect = detail.telemetry ? detail.telemetry.width / Math.max(1, detail.telemetry.height) : 16 / 9;

  const header = (
    <WorkbenchHeader
      detail={detail}
      compact={variant === "phone"}
      onCheckEvents={startCheck}
      canCheckEvents={canCheckEvents}
      onRetrack={retrack.start}
      canRetrack={canRetrack}
      trailing={
        variant === "tablet" ? (
          <IconButton
            ref={inspectorBtn}
            size="sm"
            aria-label="Show the review"
            aria-expanded={inspectorOpen}
            variant="secondary"
            icon={<PanelRight size={18} strokeWidth={1.5} />}
            onClick={() => setInspectorOpen(true)}
          />
        ) : null
      }
    />
  );

  const stage = (
    <StageArea
      variant={variant === "phone" ? "phone" : "desktop"}
      tool={tool}
      setTool={setTool}
      drawOn={drawOn}
      setDrawOn={setDrawOn}
      drawingsApi={drawingsApi}
      pinNew={pinNew}
      setPinNew={setPinNew}
      zoom={zoom}
      setZoom={setZoom}
      retrack={retrack}
      onTrailNoisyChange={setTrailNoisy}
      trailNoisy={trailNoisy}
      bottomPanel={variant === "phone" ? null : checkPanel}
    />
  );

  if (variant === "phone") {
    return (
      <WorkbenchActionsCtx.Provider value={actions}>
        <div ref={regionRef} className={cx("flex flex-col bg-surface-1 outline-none", toolsOpen && "pb-[45dvh]")}>
          {header}
          {/* Only the video and one slim transport row stay on screen, so at least half the screen is left to read. */}
          <div data-sticky-player className="sticky top-[calc(var(--phone-header-h)+var(--safe-top))] z-[5] border-b border-line-1 bg-surface-1">
            <div className="relative w-full bg-video" style={{ aspectRatio: `${aspect}`, maxHeight: "30dvh" }}>
              {stage}
            </div>
            <TransportBar research={research} variant="phone" />
          </div>
          <div className="flex flex-col gap-1 pt-1">
            <div className="flex overflow-x-auto px-3 [scrollbar-width:none]">
              <MomentButtons research={research} compact />
            </div>
            <Timeline id={id} aspect={aspect} research={research} filmstrip={false} />
            {checkPanel ? <div className="p-2">{checkPanel}</div> : null}
            <div className="flex items-center justify-between gap-2 px-4 pt-1">
              <StageViewSwitch />
              {wb.mode === "video" || wb.mode === "split" ? (
                <Button
                  ref={toolsBtn}
                  size="sm"
                  variant="secondary"
                  aria-expanded={toolsOpen}
                  icon={<Layers size={16} strokeWidth={1.5} />}
                  onClick={() => setToolsOpen((o) => !o)}
                  title="Overlays and drawing"
                  className="coarse:min-h-target"
                >
                  Tools
                </Button>
              ) : null}
            </div>
          </div>
          <Inspector />
          {toolsOpen ? (
            <ToolsPanel
              onClose={() => {
                setToolsOpen(false);
                toolsBtn.current?.focus();
              }}
            >
              {usable ? (
                <section className="flex flex-col gap-3">
                  <h3 className="text-label text-ink-3">Overlays</h3>
                  <LayerList layers={wb.layers} setLayers={wb.setLayers} unavailable={availability} show3d={wb.mode === "split"} trailNoisy={trailNoisy} />
                </section>
              ) : null}
              <section className="flex flex-col gap-3 border-t border-line-1 pt-4">
                <h3 className="text-label text-ink-3">Draw</h3>
                <ToolDock
                  variant="sheet"
                  tool={tool}
                  onTool={(next) => {
                    setTool(next);
                    setToolsOpen(false);
                  }}
                  caps={caps}
                  drawingsApi={drawingsApi}
                  frame={pb.frame}
                  pinNew={pinNew}
                  onPinNew={setPinNew}
                  zoom={zoom}
                  onZoom={setZoom}
                />
              </section>
            </ToolsPanel>
          ) : null}
        </div>
      </WorkbenchActionsCtx.Provider>
    );
  }

  return (
    <WorkbenchActionsCtx.Provider value={actions}>
      <div ref={regionRef} className="flex h-full min-h-0 flex-col bg-surface-1 px-4 outline-none">
        {header}
        <div className="flex min-h-0 flex-1 gap-4">
          <div className="flex min-w-0 flex-1 flex-col pb-2">
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-card bg-video">{stage}</div>
            <TransportBar research={research} variant="desktop" />
            <Timeline id={id} aspect={aspect} research={research} className="!px-0" />
            <ChartsDrawer open={chartsOpen} onOpenChange={setChartsOpen} />
          </div>
          {variant === "desktop" ? (
            <aside aria-label="Review and details" className="-mr-4 flex h-full min-h-0 w-[400px] shrink-0 flex-col border-l border-line-1">
              <Inspector className="h-full min-h-0" />
            </aside>
          ) : (
            <Sheet open={inspectorOpen} onClose={() => setInspectorOpen(false)} title="Review and details" hideTitle side="right" width={400} returnFocus={inspectorBtn}>
              <div className="flex h-full min-h-0 flex-col">
                <Inspector className="h-full min-h-0" />
              </div>
            </Sheet>
          )}
        </div>
      </div>
    </WorkbenchActionsCtx.Provider>
  );
}

/**
 * Phones: overlays and drawing in a low panel at the bottom (at most 45% of the height) with no scrim, so the
 * sticky video above stays visible and each toggle's effect shows at once. Escape or Close puts it away.
 */
function ToolsPanel({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => panelRef.current?.focus(), []);
  useKeymap([{ keys: "escape", description: "Close overlays and drawing", group: "Stage", global: true, run: onClose }]);
  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby="tools-panel-title"
      className="pop-surface fixed inset-x-0 bottom-0 z-layer flex max-h-[45dvh] flex-col rounded-b-none pb-[var(--safe-bottom)] outline-none"
    >
      <div className="flex shrink-0 items-center gap-3 px-4 pt-2">
        <h2 id="tools-panel-title" className="min-w-0 flex-1 text-base text-ink-1">
          Overlays and drawing
        </h2>
        <IconButton aria-label="Close" icon={<X size={18} strokeWidth={1.5} />} onClick={onClose} className="-mr-2" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pb-4">{children}</div>
    </section>
  );
}
