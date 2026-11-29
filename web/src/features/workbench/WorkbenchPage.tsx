/**
 * Ball workbench `#/ball/:id` (spec 8.1). Desktop: a fixed 100dvh shell with the stage, transport and
 * timeline, the charts drawer and a 400 px inspector column that alone scrolls. Tablet: the inspector is a
 * right sheet. Phone: a sticky player with its transport and scrubber, the inspector tabs below, and a
 * Tools sheet. `t`, `tab` and `mode` stay in sync with the URL.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Film, PanelRight, PencilRuler, Trash2 } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, setQuery, useQueryInt, useRoute } from "../../app/router";
import { ApiError } from "../../lib/api";
import { useMediaQuery } from "../../lib/media";
import { PlaybackProvider, usePlayback, usePlaybackControls } from "../../lib/playback";
import { useDelivery } from "../../lib/queries";
import type { DeliveryDetail } from "../../lib/types";
import { Button, EmptyState, ErrorState, IconButton, LinkButton, Sheet, Skeleton } from "../../ui";
import { ChartsDrawer } from "./charts/ChartsDrawer";
import { Inspector } from "./inspector/Inspector";
import { LayerList } from "./stage/LayerControls";
import { StageArea, useLayerAvailability } from "./stage/StageArea";
import { ToolDock } from "./stage/ToolDock";
import { UnusablePanel } from "./stage/UnusablePanel";
import { drawingCapabilities, type DrawTool } from "./stage/VideoStage";
import { useDrawings } from "./stage/useDrawings";
import { useRetrack } from "./stage/useRetrack";
import { Timeline } from "./timeline/Timeline";
import { CheckEvents } from "./transport/CheckEvents";
import { TransportBar } from "./transport/TransportBar";
import { useWorkbenchKeys } from "./useWorkbenchKeys";
import { resetRecording, toggleLessonRecording, useRecorder } from "./inspector/recorder";
import { useKeymap } from "../../lib/keymap";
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
      { label: "Library", href: href.library() },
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
            icon={<Trash2 size={24} strokeWidth={1.75} />}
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
    <div className="flex h-full min-h-[70dvh] flex-col gap-0 lg:flex-row" aria-busy="true" aria-label="Loading the ball">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 items-center gap-2 border-b border-line-1 px-3">
          <Skeleton width={220} height={20} />
          <Skeleton width={80} height={24} />
          <Skeleton width={64} height={24} />
        </div>
        <div className="relative min-h-[240px] flex-1 bg-video">
          <div className="absolute inset-0 flex items-center justify-center">
            <Film size={32} strokeWidth={1.5} className="text-ink-4" aria-hidden />
          </div>
        </div>
        <div className="flex h-12 items-center gap-3 border-t border-line-1 px-3">
          <Skeleton width={120} height={32} />
          <Skeleton width={160} height={28} />
          <Skeleton width={320} height={28} />
        </div>
        <div className="h-16 px-3 py-1.5">
          <Skeleton height="100%" />
        </div>
      </div>
      <div className="hidden w-[400px] flex-col gap-3 border-l border-line-1 p-4 xl:flex">
        <Skeleton height={36} />
        <Skeleton height={140} />
        <Skeleton height={96} />
        <Skeleton height={96} />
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

  const drawingsApi = useDrawings(id, detail.annotations);
  const retrack = useRetrack(id, detail.telemetry, wb.refresh);
  const [tool, setTool] = useState<DrawTool>("select");
  const [pinNew, setPinNew] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [chartsOpen, setChartsOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const caps = useMemo(() => drawingCapabilities(detail.fact_sheet, detail.telemetry, usable), [detail.fact_sheet, detail.telemetry, usable]);
  const availability = useLayerAvailability();
  const canCheckEvents = !!detail.fact_sheet && !!detail.telemetry;
  const canRetrack = !!detail.telemetry;
  const rec = useRecorder();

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

  // The focus caption follows its frame; stepping away clears it.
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
    escape: retrack.active ? retrack.cancel : tool !== "select" ? () => setTool("select") : zoom > 1 ? () => setZoom(1) : null,
  });

  const startCheck = () => {
    setChecking(true);
    if (wb.mode !== "video" && wb.mode !== "split") wb.setMode("video");
  };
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
            aria-label="Show ball details"
            aria-expanded={inspectorOpen}
            variant="secondary"
            icon={<PanelRight size={18} strokeWidth={1.75} />}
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
      drawingsApi={drawingsApi}
      pinNew={pinNew}
      setPinNew={setPinNew}
      zoom={zoom}
      setZoom={setZoom}
      retrack={retrack}
      bottomPanel={variant === "phone" ? null : checkPanel}
    />
  );

  if (variant === "phone") {
    return (
      <div ref={regionRef} className="flex flex-col outline-none">
        {header}
        <div className="sticky top-[calc(var(--phone-header-h)+var(--safe-top))] z-[5] bg-surface-1 shadow-card">
          <div className="relative w-full bg-video" style={{ aspectRatio: `${aspect}`, maxHeight: "48dvh" }}>
            {stage}
          </div>
          <TransportBar research={research} variant="phone" />
          <Timeline id={id} aspect={aspect} research={research} filmstrip={false} />
          {checkPanel ? <div className="border-t border-line-1 p-2">{checkPanel}</div> : null}
        </div>
        <div className="flex items-center gap-2 px-3 py-2">
          <Button size="sm" variant="secondary" icon={<PencilRuler size={16} strokeWidth={1.75} />} onClick={() => setToolsOpen(true)}>
            Tools
          </Button>
          {canCheckEvents && !checking ? (
            <Button size="sm" variant="ghost" onClick={startCheck}>
              Check events
            </Button>
          ) : null}
        </div>
        {!usable ? (
          <div className="px-3 pb-3">
            <UnusablePanel detail={detail} onRetrack={retrack.start} compact />
          </div>
        ) : null}
        <Inspector />
        <Sheet open={toolsOpen} onClose={() => setToolsOpen(false)} title="Tools">
          <div className="flex flex-col gap-6 pb-2">
            {wb.mode === "video" || wb.mode === "split" ? (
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
            ) : (
              <p className="text-base text-ink-2">Drawing tools work in the Video and Video+3D views.</p>
            )}
            {usable ? (
              <div className="border-t border-line-1 pt-4">
                <h3 className="mb-3 text-label uppercase text-ink-3">Overlays</h3>
                <LayerList layers={wb.layers} setLayers={wb.setLayers} unavailable={availability} show3d={wb.mode === "split"} />
              </div>
            ) : null}
          </div>
        </Sheet>
      </div>
    );
  }

  const main = (
    <div className="flex min-w-0 flex-1 flex-col">
      {header}
      <div className="relative min-h-0 flex-1">{stage}</div>
      <TransportBar research={research} variant="desktop" onCheckEvents={canCheckEvents ? startCheck : undefined} checkEventsDisabled={checking} />
      <Timeline id={id} aspect={aspect} research={research} />
      <ChartsDrawer open={chartsOpen} onOpenChange={setChartsOpen} />
    </div>
  );

  return (
    <div ref={regionRef} className="relative flex h-full min-h-0 outline-none">
      {main}
      {variant === "desktop" ? (
        <aside aria-label="Ball details" className="flex h-full min-h-0 w-[400px] shrink-0 flex-col border-l border-line-1 bg-surface-1">
          <Inspector className="h-full min-h-0" />
        </aside>
      ) : (
        <Sheet open={inspectorOpen} onClose={() => setInspectorOpen(false)} title="Ball details" hideTitle side="right" width={400} returnFocus={inspectorBtn}>
          <div className="flex h-full min-h-0 flex-col">
            <Inspector className="h-full min-h-0" />
          </div>
        </Sheet>
      )}
    </div>
  );
}
