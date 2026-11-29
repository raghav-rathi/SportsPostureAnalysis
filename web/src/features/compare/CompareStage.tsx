import { lazy, Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Link2, Link2Off, Pause, Play, RotateCcw, Timer } from "lucide-react";
import { api } from "../../lib/api";
import { formatSignedMs } from "../../lib/format";
import { useKeymap, type KeyBinding } from "../../lib/keymap";
import { useBreakpoint } from "../../lib/media";
import { PLAYBACK_RATES, usePlayback, type PlaybackRate } from "../../lib/playback";
import { useResearchView } from "../../lib/prefs";
import type { Archetype, BowlingArm, DeliveryDetail, EventKey } from "../../lib/types";
import { EVENT_ORDER, eventChip, eventLabel } from "../../lib/vocabulary";
import { Button, Disclosure, IconButton, Menu, Segmented, Slider, Switch, Tag, Toggle, cx, useMeasure } from "../../ui";
import { PitchViewerLoading } from "../three/PitchViewerLoading";
import { alignGhost, computeDiffHeat, ffcFrameOf, swapSides } from "../three/skeleton";
import { DEFAULT_LAYERS, eventFramesOf, type WorkbenchLayers } from "../workbench/WorkbenchContext";
import { VideoStage } from "../workbench/stage/VideoStage";
import { buildTimeMap, frameAtTime, paceAt, phaseRatios, timingFromArchetype, timingFromTelemetry, type ClipTiming, type PhaseRatio, type SyncMode } from "./timeWarp";
import type { CompareModeKey } from "./ComparePage";

const PitchViewer = lazy(() => import("../three/PitchViewer"));

const COMPARE_LAYERS: WorkbenchLayers = {
  ...DEFAULT_LAYERS,
  trails: { wrist: false, head: false, com: false },
  angleChips: false,
  drawings: false,
  ball: false,
};

export const SYNC_LABEL: Record<SyncMode, string> = { ffc: "Front-foot landing", br: "Release", warp: "Time-warp" };

type Anchor = "pelvis" | "front_foot";

export interface CompareSideData {
  detail: DeliveryDetail;
  arm: BowlingArm;
  timing: ClipTiming;
  label: string;
}

/** A for the shared clock, B a ball or a reference model. */
export function useTimings(a: DeliveryDetail, b: DeliveryDetail | null, ref: Archetype | null) {
  return useMemo(() => {
    const ta = timingFromTelemetry(a.telemetry!, a.fact_sheet);
    const tb = b?.telemetry ? timingFromTelemetry(b.telemetry, b.fact_sheet) : ref ? timingFromArchetype(ref) : null;
    return { ta, tb, phases: tb ? phaseRatios(ta, tb) : [] };
  }, [a, b, ref]);
}

/**
 * The compare stage (spec 7.5): side by side, overlay or 3D, all driven by A's playback clock. B's frame comes
 * from the time map for the chosen sync. Keys: O overlay, M mirror, Y link playback, W time-warp.
 */
export function CompareStage({
  a,
  b,
  refModel,
  mode,
  setMode,
  sync,
  setSync,
  verdict,
}: {
  a: DeliveryDetail;
  b: DeliveryDetail | null;
  refModel: Archetype | null;
  mode: Exclude<CompareModeKey, "numbers">;
  setMode: (m: CompareModeKey) => void;
  sync: SyncMode;
  setSync: (s: SyncMode) => void;
  /** One verdict sentence from the backend, shown under the transport. */
  verdict?: ReactNode;
}) {
  const pb = usePlayback();
  const research = useResearchView();
  const regionRef = useRef<HTMLDivElement>(null);
  const armA: BowlingArm = a.fact_sheet?.bowling_arm === "left" ? "left" : "right";
  const armB: BowlingArm = b ? (b.fact_sheet?.bowling_arm === "left" ? "left" : "right") : (refModel?.bowling_arm ?? "right");
  const armsDiffer = armA !== armB;
  const [mirrorPref, setMirrorPref] = useState<boolean | null>(null);
  const mirror = armsDiffer && (mirrorPref ?? true);
  const [linked, setLinked] = useState(true);
  const [bLocal, setBLocal] = useState(0);
  const [lastSync, setLastSync] = useState<Exclude<SyncMode, "warp">>(sync === "br" ? "br" : "ffc");

  const { ta, tb, phases } = useTimings(a, b, refModel);
  const map = useMemo(() => (tb ? buildTimeMap(ta, tb, sync) : null), [ta, tb, sync]);
  const tA = ta.times[Math.min(pb.frame, ta.times.length - 1)] ?? 0;
  const mapped = map && tb ? frameAtTime(tb.times, map.aToB(tA)) : { frame: 0, outside: true };
  const bFrame = linked ? mapped.frame : bLocal;
  const bOutside = linked && mapped.outside;
  const pace = map ? paceAt(map, tA) : 1;

  const setLink = (v: boolean) => {
    if (!v) setBLocal(mapped.frame);
    setLinked(v);
  };
  const toggleWarp = () => {
    if (sync === "warp") setSync(lastSync);
    else {
      setLastSync(sync);
      setSync("warp");
    }
  };

  const bindings = useMemo<KeyBinding[]>(() => {
    const group = "Compare";
    const list: KeyBinding[] = [
      { keys: "space", run: pb.togglePlay, description: "Play or pause", group },
      { keys: ["arrowleft", ","], run: () => pb.step(-1), description: "Back 1 frame", group },
      { keys: ["arrowright", "."], run: () => pb.step(1), description: "Forward 1 frame", group },
      { keys: ["shift+arrowleft", "<"], run: () => pb.step(-5), description: "Back 5 frames", group },
      { keys: ["shift+arrowright", ">"], run: () => pb.step(5), description: "Forward 5 frames", group },
      { keys: "j", run: () => pb.shuttle(-1), description: "Shuttle backwards", group },
      { keys: "k", run: () => pb.shuttle(0), description: "Pause", group },
      { keys: "l", run: () => pb.shuttle(1), description: "Shuttle forwards", group },
      { keys: "[", run: pb.prevEvent, description: "Previous event", group },
      { keys: "]", run: pb.nextEvent, description: "Next event", group },
      { keys: "o", run: () => b && setMode(mode === "overlay" ? "side" : "overlay"), description: "Toggle overlay", group, when: () => !!b },
      { keys: "m", run: () => setMirrorPref(!mirror), description: "Toggle mirror (arms differ)", group, when: () => armsDiffer && mode === "overlay" },
      { keys: "y", run: () => setLink(!linked), description: "Link or unlink playback", group },
      { keys: "w", run: toggleWarp, description: "Toggle the time-warp", group },
    ];
    EVENT_ORDER.forEach((key, i) => list.push({ keys: `alt+${i + 1}`, run: () => pb.seekToEvent(key), description: `Jump to ${eventLabel(key, false)}`, group }));
    return list;
    // The bindings read current state each render; useKeymap keeps the latest array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pb, b, mode, mirror, armsDiffer, linked, sync, lastSync, mapped.frame]);
  useKeymap(bindings, { region: regionRef, fallback: true });

  const bLabel = b ? b.delivery.label || "Ball B" : refModel?.title ?? "Reference model";

  return (
    <div ref={regionRef} className="flex flex-col gap-3 outline-none" aria-label="Compare stage">
      {mode === "side" && b ? (
        <SideBySide a={a} b={b} bFrame={bFrame} bOutside={bOutside} ta={ta} tb={tb!} research={research} />
      ) : mode === "overlay" && b ? (
        <Overlay a={a} b={b} armA={armA} armB={armB} bFrame={bFrame} mirror={mirror} ta={ta} tb={tb!} mapAToB={map!.aToB} />
      ) : (
        <ThreeD a={a} b={b} refModel={refModel} armA={armA} armB={armB} bFrame={bFrame} linked={linked} map={map} tb={tb} label={bLabel} />
      )}

      <Transport
        a={a}
        research={research}
        linked={linked}
        setLinked={setLink}
        onStepB={(d) => setBLocal((f) => Math.max(0, Math.min((tb?.times.length ?? 1) - 1, f + d)))}
        bFrame={bFrame}
        mirrorControl={
          mode === "overlay" ? (
            <Switch checked={mirror} disabled={!armsDiffer} onChange={(v) => setMirrorPref(v)} label="Mirror B" description={armsDiffer ? "On because the bowling arms differ" : "Only when the bowling arms differ"} />
          ) : null
        }
      />

      {verdict}
      <Disclosure label="Timing detail">
        <Legend mode={mode} sync={sync} map={map} phases={phases} pace={pace} linked={linked} mirror={mirror} ta={ta} tb={tb} research={research} isRef={!b} armsDiffer={armsDiffer} />
      </Disclosure>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

/** Pane stamps over video: "A" white, "B" stage green (the colours of their skeletons), then the clip. */
function PaneLabel({ side, text, event }: { side: "A" | "B"; text: string; event: string | null }) {
  return (
    <div data-theme="stage" className="pointer-events-none absolute left-2 top-2 z-10 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1.5">
      <span className={cx("rounded-chip bg-surface-0 px-2 py-0.5 text-label", side === "A" ? "text-ink-1" : "text-positive")}>{side}</span>
      <span className="truncate rounded-chip bg-surface-0 px-2 py-0.5 text-caption text-ink-1">{text}</span>
      {event ? <span className="rounded-chip bg-accent px-2 py-0.5 text-label text-accent-ink">{event}</span> : null}
    </div>
  );
}

function eventAtFrame(t: ClipTiming, frame: number, research: boolean): string | null {
  const keys = (Object.keys(t.eventFrames) as EventKey[]).filter((k) => t.eventFrames[k] === frame);
  return keys.length ? keys.map((k) => eventChip(k, research)).join(" + ") : null;
}

function describe(d: DeliveryDetail): string {
  const t = d.telemetry;
  const view = d.card?.view_label || "";
  return [d.delivery.label || "Ball", view || null, t ? `${Math.round(t.analysis_fps)} fps` : null].filter(Boolean).join(" · ");
}

function SideBySide({ a, b, bFrame, bOutside, ta, tb, research }: { a: DeliveryDetail; b: DeliveryDetail; bFrame: number; bOutside: boolean; ta: ClipTiming; tb: ClipTiming; research: boolean }) {
  const pb = usePlayback();
  const bp = useBreakpoint();
  const aspectA = (a.telemetry?.height || 720) / (a.telemetry?.width || 1280);
  const aspectB = (b.telemetry?.height || 720) / (b.telemetry?.width || 1280);
  const stack = bp === "phone";
  return (
    <div className={cx("grid gap-2", stack ? "grid-cols-1" : "grid-cols-2")}>
      {[
        { side: "A" as const, d: a, frame: undefined, aspect: aspectA, ev: eventAtFrame(ta, pb.frame, research) },
        { side: "B" as const, d: b, frame: bFrame, aspect: aspectB, ev: eventAtFrame(tb, bFrame, research) },
      ].map((p) => (
        <div
          key={p.side}
          className="relative overflow-hidden rounded-card bg-video"
          style={{ aspectRatio: `${1 / Math.max(0.3, Math.min(p.aspect, 2.2))}`, maxHeight: stack ? "38dvh" : "calc(100dvh - 330px)", minHeight: 180 }}
        >
          <PaneLabel side={p.side} text={describe(p.d)} event={p.ev} />
          <VideoStage
            telemetry={p.d.telemetry}
            factSheet={p.d.fact_sheet}
            videoUrl={api.deliveries.videoUrl(p.d.delivery.id)}
            frameImageUrl={(f) => api.deliveries.frameUrl(p.d.delivery.id, f, 960)}
            arm={p.d.fact_sheet?.bowling_arm === "left" ? "left" : "right"}
            tint={p.side === "A" ? "white" : "green"}
            layers={COMPARE_LAYERS}
            frame={p.frame}
            interactive={false}
            ariaLabel={`Ball ${p.side} video`}
            className="h-full w-full"
          />
          {p.side === "B" && bOutside ? (
            <span data-theme="stage" className="absolute bottom-2 left-2 rounded-chip bg-surface-0 px-2 py-1 text-caption text-ink-2">
              B&apos;s clip does not cover this moment
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Pane px of a source joint under object-contain fitting (and an optional mirror). */
function toPane(x: number, y: number, vw: number, vh: number, W: number, H: number, mirror: boolean): [number, number] {
  const s = Math.min(W / vw, H / vh);
  const sx = (W - vw * s) / 2 + x * s;
  return [mirror ? W - sx : sx, (H - vh * s) / 2 + y * s];
}

function Overlay({
  a,
  b,
  armA,
  armB,
  bFrame,
  mirror,
  ta,
  tb,
  mapAToB,
}: {
  a: DeliveryDetail;
  b: DeliveryDetail;
  armA: BowlingArm;
  armB: BowlingArm;
  bFrame: number;
  mirror: boolean;
  ta: ClipTiming;
  tb: ClipTiming;
  mapAToB: (t: number) => number;
}) {
  const [ref, W] = useMeasure<HTMLDivElement>();
  const [opacity, setOpacity] = useState(55);
  const [anchor, setAnchor] = useState<Anchor>("pelvis");
  const [nudge, setNudge] = useState<[number, number]>([0, 0]);
  const A = a.telemetry!;
  const B = b.telemetry!;
  const aspect = (A.height || 720) / (A.width || 1280);
  const H = W * aspect;

  // Align once, at A's front-foot landing and B's mapped frame, so the overlay does not jitter frame to frame.
  const align = useMemo(() => {
    if (!W) return null;
    const fA = ta.eventFrames.ffc ?? Math.round(A.num_frames / 2);
    const fB = frameAtTime(tb.times, mapAToB(ta.times[fA] ?? 0)).frame;
    const joint = (names: string[], arm: BowlingArm) => names.indexOf(anchor === "pelvis" ? "pelv" : arm === "right" ? "lank" : "rank");
    const iA = joint(A.joint_names, armA);
    const iB = joint(B.joint_names, armB);
    const nA = A.joint_names.indexOf("neck");
    const nB = B.joint_names.indexOf("neck");
    const pA = A.joints2d_px[fA]?.[iA];
    const pB = B.joints2d_px[fB]?.[iB];
    const qA = A.joints2d_px[fA]?.[nA];
    const qB = B.joints2d_px[fB]?.[nB];
    const pelA = A.joints2d_px[fA]?.[A.joint_names.indexOf("pelv")];
    const pelB = B.joints2d_px[fB]?.[B.joint_names.indexOf("pelv")];
    if (!pA || !pB || !qA || !qB || !pelA || !pelB) return null;
    const aP = toPane(pA[0], pA[1], A.width, A.height, W, H, false);
    const bP = toPane(pB[0], pB[1], B.width, B.height, W, H, mirror);
    const torso = (p: number[], q: number[], vw: number, vh: number, m: boolean) => {
      const u = toPane(p[0], p[1], vw, vh, W, H, m);
      const v = toPane(q[0], q[1], vw, vh, W, H, m);
      return Math.hypot(u[0] - v[0], u[1] - v[1]);
    };
    const tAl = torso(pelA, qA, A.width, A.height, false);
    const tBl = torso(pelB, qB, B.width, B.height, mirror);
    const s = tBl > 1 ? Math.max(0.4, Math.min(2.5, tAl / tBl)) : 1;
    return { s, tx: aP[0] - s * bP[0], ty: aP[1] - s * bP[1] };
  }, [W, H, A, B, ta, tb, mapAToB, anchor, armA, armB, mirror]);

  const step = Math.max(2, W / 160);
  const move = (dx: number, dy: number) => setNudge(([x, y]) => [x + dx * step, y + dy * step]);
  const t = align ? `translate(${align.tx + nudge[0]}px, ${align.ty + nudge[1]}px) scale(${align.s})` : `translate(${nudge[0]}px, ${nudge[1]}px)`;

  return (
    <div className="flex flex-col gap-3">
      <div ref={ref} className="relative mx-auto w-full overflow-hidden rounded-card bg-video" style={{ height: H || undefined, maxWidth: `calc((100dvh - 330px) / ${aspect})` }}>
        <PaneLabel side="A" text={describe(a)} event={null} />
        <VideoStage
          telemetry={A}
          factSheet={a.fact_sheet}
          videoUrl={api.deliveries.videoUrl(a.delivery.id)}
          frameImageUrl={(f) => api.deliveries.frameUrl(a.delivery.id, f, 960)}
          arm={armA}
          tint="white"
          layers={COMPARE_LAYERS}
          interactive={false}
          ariaLabel="Ball A video"
          className="absolute inset-0 h-full w-full"
        />
        <div className="pointer-events-none absolute inset-0 origin-top-left" style={{ transform: t, opacity: opacity / 100 }}>
          <VideoStage
            telemetry={B}
            factSheet={b.fact_sheet}
            videoUrl={api.deliveries.videoUrl(b.delivery.id)}
            frameImageUrl={(f) => api.deliveries.frameUrl(b.delivery.id, f, 960)}
            arm={armB}
            tint="green"
            layers={COMPARE_LAYERS}
            frame={bFrame}
            mirror={mirror}
            interactive={false}
            ariaLabel="Ball B video, drawn over A"
            className="h-full w-full"
          />
        </div>
        <span data-theme="stage" className="pointer-events-none absolute bottom-2 left-2 rounded-chip bg-surface-0 px-2 py-0.5 text-label text-positive">
          B over A{mirror ? ", mirrored" : ""}
        </span>
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <Slider label="B opacity" value={opacity} min={10} max={90} step={5} onChange={setOpacity} formatValue={(v) => `${v}%`} className="w-48" />
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-ink-3">Align on</span>
          <Segmented<Anchor>
            label="Align on"
            size="sm"
            value={anchor}
            onChange={(v) => {
              setAnchor(v);
              setNudge([0, 0]);
            }}
            options={[
              { value: "pelvis", label: "Pelvis" },
              { value: "front_foot", label: "Front foot" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-ink-3">Nudge B</span>
          <div className="flex items-center gap-1" role="group" aria-label="Nudge B">
            <IconButton aria-label="Nudge B left" size="sm" variant="secondary" icon={<ArrowLeft size={16} strokeWidth={1.5} />} onClick={() => move(-1, 0)} />
            <IconButton aria-label="Nudge B up" size="sm" variant="secondary" icon={<ArrowUp size={16} strokeWidth={1.5} />} onClick={() => move(0, -1)} />
            <IconButton aria-label="Nudge B down" size="sm" variant="secondary" icon={<ArrowDown size={16} strokeWidth={1.5} />} onClick={() => move(0, 1)} />
            <IconButton aria-label="Nudge B right" size="sm" variant="secondary" icon={<ArrowRight size={16} strokeWidth={1.5} />} onClick={() => move(1, 0)} />
            <IconButton aria-label="Reset the alignment" size="sm" variant="ghost" icon={<RotateCcw size={16} strokeWidth={1.5} />} disabled={nudge[0] === 0 && nudge[1] === 0} onClick={() => setNudge([0, 0])} />
          </div>
        </div>
        {!align ? <span className="text-sm text-ink-3">Could not find the {anchor === "pelvis" ? "pelvis" : "front foot"} on both clips. Nudge B by hand.</span> : null}
      </div>
    </div>
  );
}

function ThreeD({
  a,
  b,
  refModel,
  armA,
  armB,
  bFrame,
  linked,
  map,
  tb,
  label,
}: {
  a: DeliveryDetail;
  b: DeliveryDetail | null;
  refModel: Archetype | null;
  armA: BowlingArm;
  armB: BowlingArm;
  bFrame: number;
  /** False: B is stepped on its own, so the ghost holds B's frame instead of following A's clock. */
  linked: boolean;
  map: ReturnType<typeof buildTimeMap> | null;
  tb: ClipTiming | null;
  label: string;
}) {
  const pb = usePlayback();
  const [showA, setShowA] = useState(true);
  const [showB, setShowB] = useState(true);
  const [diff, setDiff] = useState(false);
  const A = a.telemetry!;
  const eventsA = eventFramesOf(a);

  // B's times expressed on A's clock, so the viewer's time lookup applies the sync or the warp. Unlinked, the
  // ghost holds B's own stepped frame.
  const hold = linked ? undefined : bFrame;
  const ghost = useMemo(() => {
    if (!map || !tb) return null;
    const joints = b?.telemetry?.joints3d_world_m ?? refModel?.joints3d_world_m ?? null;
    if (!joints) return null;
    return {
      joints,
      t: tb.times.map((t) => map.bToA(t)),
      label,
      arm: armB,
      mirror: armA !== armB,
      disclaimer: refModel?.disclaimer,
      style: "wireframe" as const,
      tone: "green" as const,
      hold,
    };
  }, [map, tb, b, refModel, label, armA, armB, hold]);
  const viewerGhost = useMemo(() => (ghost ? { ...ghost, visible: showB } : undefined), [ghost, showB]);
  const aligned = useMemo(() => (ghost ? alignGhost(A, ghost, ffcFrameOf(A, eventsA.ffc)) : null), [ghost, A, eventsA.ffc]);
  const diffOn = diff && showA && showB;
  const diffHeat = useMemo(() => {
    if (!diffOn || !aligned || !ghost) return null;
    const poseA = A.joints3d_world_m[pb.frame];
    const poseB = aligned.poseAt(pb.frame);
    // Noise from the same B frame as the pose, with sides swapped like the pose when mirrored.
    const src = aligned.sourceFrameAt(pb.frame);
    const rawSigmaB = src !== null ? (b?.telemetry?.joint_uncertainties_m?.[src] ?? null) : null;
    const sigmaB = rawSigmaB && ghost.mirror ? swapSides(rawSigmaB) : rawSigmaB;
    return computeDiffHeat(armA, poseA, poseB, A.joint_uncertainties_m?.[pb.frame], sigmaB);
  }, [diffOn, aligned, ghost, A, pb.frame, b, armA]);
  const calibrated = !!(A.is_crease_calibrated ?? a.fact_sheet?.calibration?.is_metric_calibrated);

  return (
    <div className="flex flex-col gap-3">
      <div className="relative overflow-hidden rounded-card" style={{ height: "min(62dvh, 640px)", minHeight: 320 }}>
        <Suspense fallback={<PitchViewerLoading height="100%" />}>
          <PitchViewer
            telemetry={A}
            arm={armA}
            calibrated={calibrated}
            eventFrames={eventsA}
            showPrimary={showA}
            plainPrimary
            ghost={viewerGhost}
            diffHeat={diffHeat}
            height="100%"
          />
        </Suspense>
        {refModel ? (
          <p className="pointer-events-none absolute bottom-2 left-2 right-2 rounded-control bg-surface-2 px-3 py-2 text-caption text-ink-2 shadow-card">{refModel.disclaimer}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Toggle size="sm" pressed={showA} onPressedChange={setShowA} icon={<span className="text-label text-ink-3">A</span>}>
          Solid grey
        </Toggle>
        <Toggle size="sm" pressed={showB} onPressedChange={setShowB} icon={<span className="text-label text-positive">B</span>}>
          {refModel ? "Reference, see-through green" : "See-through green"}
        </Toggle>
        <Toggle size="sm" pressed={diffOn} onPressedChange={setDiff} disabled={!showA || !showB}>
          Difference
        </Toggle>
        {diffOn ? <span className="text-sm text-ink-3">Darker parts differ more. Only differences larger than the measurement noise are shaded.</span> : null}
      </div>
    </div>
  );
}

function Transport({
  a,
  research,
  linked,
  setLinked,
  onStepB,
  bFrame,
  mirrorControl,
}: {
  a: DeliveryDetail;
  research: boolean;
  linked: boolean;
  setLinked: (v: boolean) => void;
  onStepB: (d: number) => void;
  bFrame: number;
  mirrorControl: React.ReactNode;
}) {
  const pb = usePlayback();
  const events = eventFramesOf(a);
  return (
    <div className="flex flex-col gap-2 rounded-card bg-surface-2 p-3 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <IconButton aria-label="Back 1 frame" icon={<ChevronLeft size={16} strokeWidth={1.5} />} onClick={() => pb.step(-1)} />
        <IconButton aria-label={pb.playing ? "Pause" : "Play"} variant="primary" icon={pb.playing ? <Pause size={16} strokeWidth={1.5} /> : <Play size={16} strokeWidth={1.5} />} onClick={pb.togglePlay} />
        <IconButton aria-label="Forward 1 frame" icon={<ChevronRight size={16} strokeWidth={1.5} />} onClick={() => pb.step(1)} />
        <Menu
          label="Speed, both clips"
          placement="bottom-start"
          items={PLAYBACK_RATES.map((r) => ({ id: String(r), label: `${r}x`, checked: pb.rate === r, onSelect: () => pb.setRate(r as PlaybackRate) }))}
          trigger={(props) => (
            <Button {...props} size="sm" variant="secondary" aria-label={`Speed ${pb.rate}x, both clips`} iconAfter={<ChevronDown size={14} strokeWidth={1.5} />}>
              <span className="tabular">{pb.rate}x</span>
            </Button>
          )}
        />
        <div className="flex min-w-0 flex-[1_1_320px] flex-wrap gap-1" role="group" aria-label="Jump to event">
          {EVENT_ORDER.filter((k) => events[k] !== null).map((k) => (
            <Button
              key={k}
              size="sm"
              variant="ghost"
              aria-pressed={pb.frame === events[k]}
              onClick={() => pb.seekToEvent(k)}
              className={cx("shrink-0", pb.frame === events[k] && "bg-surface-4 text-ink-1")}
            >
              {eventChip(k, research)}
            </Button>
          ))}
        </div>
        <span className="ml-auto shrink-0 whitespace-nowrap text-label tabular text-ink-3">
          {formatSignedMs(pb.msFromOrigin)} from {eventLabel(pb.origin.event ?? "br", false)}
          {research ? ` · A ${pb.frame} · B ${bFrame}` : ""}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="range"
          min={0}
          max={pb.numFrames - 1}
          value={pb.frame}
          onChange={(e) => pb.seek(Number(e.target.value))}
          aria-label="Scrub both clips"
          className="spa-range min-h-target min-w-[160px] flex-1"
          style={{ "--fill": `${(pb.frame / Math.max(1, pb.numFrames - 1)) * 100}%` } as React.CSSProperties}
        />
        <Toggle size="sm" pressed={linked} onPressedChange={setLinked} icon={linked ? <Link2 size={16} strokeWidth={1.5} /> : <Link2Off size={16} strokeWidth={1.5} />}>
          {linked ? "Linked" : "Unlinked"}
        </Toggle>
        {!linked ? (
          <div className="flex items-center gap-1" role="group" aria-label="Step B on its own">
            <span className="text-label text-positive">B</span>
            <IconButton aria-label="B back 1 frame" size="sm" icon={<ChevronLeft size={16} strokeWidth={1.5} />} onClick={() => onStepB(-1)} />
            <IconButton aria-label="B forward 1 frame" size="sm" icon={<ChevronRight size={16} strokeWidth={1.5} />} onClick={() => onStepB(1)} />
          </div>
        ) : null}
        {mirrorControl}
      </div>
    </div>
  );
}

function Legend({
  mode,
  sync,
  map,
  phases,
  pace,
  linked,
  mirror,
  ta,
  tb,
  research,
  isRef,
  armsDiffer,
}: {
  mode: Exclude<CompareModeKey, "numbers">;
  sync: SyncMode;
  map: ReturnType<typeof buildTimeMap> | null;
  phases: PhaseRatio[];
  pace: number;
  linked: boolean;
  mirror: boolean;
  ta: ClipTiming;
  tb: ClipTiming | null;
  research: boolean;
  isRef: boolean;
  armsDiffer: boolean;
}) {
  const ev = (k: EventKey) => eventLabel(k, research);
  const text = !linked
    ? "Unlinked: B is stepped on its own. Link again to return to the sync."
    : sync === "warp"
      ? (map?.knots.length ?? 0) < 2
        ? "Time-warp needs at least two moments found on both clips, so B runs in its own real time here."
        : `Time-warped: B is stretched or squeezed between ${(map?.knots ?? []).map((k) => ev(k.key)).join(", ")}, so both reach each of those moments together. Within a phase B keeps its own timing. Its pace between phases is changed.`
      : `Synced at ${ev(sync)}: both clips show ${ev(sync)} at the same moment. Before and after it both run in real time, so other moments can drift apart.`;
  const modeText =
    mode === "overlay"
      ? `B is drawn over A${mirror ? ", mirrored because the bowling arms differ" : ""}, scaled and placed on the chosen body point at front-foot landing.`
      : mode === "3d"
        ? `A is the solid grey body and ${isRef ? "the reference model" : "B"} is the see-through green body, placed on A's pelvis at front-foot landing${armsDiffer ? " and mirrored" : ""}.`
        : null;
  const fpsNote = tb && Math.abs(ta.fps - tb.fps) > 1 ? `A is ${Math.round(ta.fps)} fps and B is ${Math.round(tb.fps)} fps. Each shows its nearest frame to the shared moment.` : null;

  return (
    <div className="flex flex-col gap-3 text-sm text-ink-2">
      <div className="flex flex-wrap items-center gap-2">
        {sync === "warp" && linked ? (
          <Tag tone="info" icon={<Timer size={13} />}>
            Time-warped
          </Tag>
        ) : (
          <Tag>Synced at {SYNC_LABEL[sync].toLowerCase()}</Tag>
        )}
        {sync === "warp" && linked && map?.exact === false ? <Tag tone="warning">Some events are missing, so the warp uses fewer moments</Tag> : null}
        {sync === "warp" && linked ? <span className="tabular">B pace here: {pace.toFixed(2)}x</span> : null}
      </div>
      <p className="text-ink-1">{text}</p>
      {modeText ? <p>{modeText}</p> : null}
      {fpsNote ? <p>{fpsNote}</p> : null}
      {phases.length ? <PhaseTable phases={phases} research={research} /> : null}
      {map && tb ? <FrameMapping map={map} ta={ta} tb={tb} research={research} /> : null}
    </div>
  );
}

export function PhaseTable({ phases, research }: { phases: PhaseRatio[]; research: boolean }) {
  return (
    <table className="w-full text-sm">
      <caption className="mb-1 text-left text-caption text-ink-3">Phase durations. The ratio is B&apos;s time as a multiple of A&apos;s.</caption>
      <thead>
        <tr className="text-left text-label text-ink-3">
          <th className="py-1 font-normal">Phase</th>
          <th className="py-1 text-right font-normal">A</th>
          <th className="py-1 text-right font-normal">B</th>
          <th className="py-1 text-right font-normal">B over A</th>
        </tr>
      </thead>
      <tbody>
        {phases.map((p) => (
          <tr key={p.key} className="border-t border-line-1">
            <td className="py-1.5 text-ink-1">
              {eventChip(p.from, research)} to {eventLabel(p.to, research)}
            </td>
            <td className="py-1.5 text-right tabular">
              {Math.round(p.aMs)} ms <span className="text-ink-3">±{Math.round(p.aHalf)}</span>
            </td>
            <td className="py-1.5 text-right tabular">
              {Math.round(p.bMs)} ms <span className="text-ink-3">±{Math.round(p.bHalf)}</span>
            </td>
            <td className="py-1.5 text-right tabular text-ink-1">
              {p.ratio.toFixed(2)}x <span className="text-ink-3">likely {p.ratioLo.toFixed(2)} to {p.ratioHi.toFixed(2)}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The frame each clip shows at every shared event under the current map (the warp's check). */
function FrameMapping({ map, ta, tb, research }: { map: ReturnType<typeof buildTimeMap>; ta: ClipTiming; tb: ClipTiming; research: boolean }) {
  const rows = EVENT_ORDER.filter((k) => ta.eventFrames[k] !== undefined).map((k) => {
    const fA = ta.eventFrames[k]!;
    const mappedB = frameAtTime(tb.times, map.aToB(ta.times[fA]));
    return { k, fA, fB: mappedB.frame, outside: mappedB.outside, own: tb.eventFrames[k] };
  });
  return (
    <Disclosure label="Frame mapping at each event" contentClassName="pl-0">
      <table className="w-full text-sm" data-testid="frame-mapping">
        <thead>
          <tr className="text-left text-label text-ink-3">
            <th className="py-1 font-normal">Event</th>
            <th className="py-1 text-right font-normal">A frame</th>
            <th className="py-1 text-right font-normal">B frame shown</th>
            <th className="py-1 text-right font-normal">B&apos;s own event frame</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.k} className="border-t border-line-1">
              <td className="py-1.5 text-ink-1">{eventLabel(r.k, research, true)}</td>
              <td className="py-1.5 text-right tabular">{r.fA}</td>
              <td className="py-1.5 text-right tabular">{r.outside ? "outside B" : r.fB}</td>
              <td className={cx("py-1.5 text-right tabular", r.own !== undefined && r.own === r.fB && !r.outside ? "text-positive" : "")}>
                {r.own ?? "not detected"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Disclosure>
  );
}
