/**
 * Workbench context (spec 15.1). One provider per open ball, fed by the delivery detail query.
 * The clock is `usePlayback()` from lib/playback; this context carries everything else the stage,
 * inspector, charts and 3D share: layers, focus, mode, inspector tab, ghost, ball overlay and refresh.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BALL_MODES, ballTabOf, setQuery, useLocation, useQueryParam, type BallTab } from "../../app/router";
import { useArchetypes, useDelivery, qk } from "../../lib/queries";
import { usePlaybackControls } from "../../lib/playback";
import { useResearchView, useUnits } from "../../lib/prefs";
import { persistedStore } from "../../lib/storage";
import { formatMetric } from "../../lib/format";
import type { BallPayload, DeliveryDetail, MetricEstimate } from "../../lib/types";

export interface WorkbenchLayers {
  skeleton: boolean;
  segments: { legs: boolean; trunk: boolean; arm: boolean; lead: boolean };
  trails: { wrist: boolean; head: boolean; com: boolean };
  angleChips: boolean;
  drawings: boolean;
  calibration: boolean;
  ball: boolean;
  sigma: boolean;
}
export interface WorkbenchFocus {
  joints: string[];
  caption: string | null;
  frame: number | null;
  metricKey?: string;
}
export type StageMode = "video" | "split" | "3d" | "moments";
export type InspectorTab = BallTab;
export type GhostSelection = { kind: "none" } | { kind: "delivery"; id: string } | { kind: "archetype"; id: string };
export interface GhostData {
  joints: number[][][];
  t: number[];
  label: string;
  arm?: "right" | "left";
  mirror: boolean;
  disclaimer?: string;
}
export type BallOverlay = {
  candidates: Array<{ frame: number; x: number; y: number }>;
  bounce: { frame: number; x: number; y: number } | null;
} | null;
export type StageTapHandler = (videoPx: [number, number], frame: number) => void;
export type EventFramesMap = { bfc: number | null; ffc: number | null; uah: number | null; br: number | null; ft: number | null };

export interface WorkbenchContextValue {
  id: string;
  detail: DeliveryDetail;
  arm: "right" | "left";
  events: EventFramesMap;
  usable: boolean;
  layers: WorkbenchLayers;
  setLayers: (next: WorkbenchLayers | ((p: WorkbenchLayers) => WorkbenchLayers)) => void;
  focus: WorkbenchFocus | null;
  setFocus: (f: WorkbenchFocus | null) => void;
  focusMetric: (key: string) => void;
  mode: StageMode;
  setMode: (m: StageMode) => void;
  ghost: GhostSelection;
  setGhost: (g: GhostSelection) => void;
  ghostData: GhostData | null;
  inspectorTab: InspectorTab;
  setInspectorTab: (t: InspectorTab) => void;
  stageTapHandler: StageTapHandler | null;
  setStageTapHandler: (h: StageTapHandler | null) => void;
  ballOverlay: BallOverlay;
  setBallOverlay: (o: BallOverlay) => void;
  refresh: () => Promise<void>;
  researchView: boolean;
}

export const DEFAULT_LAYERS: WorkbenchLayers = {
  skeleton: true,
  segments: { legs: true, trunk: true, arm: true, lead: true },
  trails: { wrist: false, head: false, com: false },
  angleChips: false,
  drawings: true,
  calibration: false,
  ball: true,
  sigma: false,
};

function parseLayers(raw: string): WorkbenchLayers {
  try {
    const p = JSON.parse(raw) as Partial<WorkbenchLayers>;
    if (!p || typeof p !== "object") return DEFAULT_LAYERS;
    return {
      ...DEFAULT_LAYERS,
      ...p,
      segments: { ...DEFAULT_LAYERS.segments, ...(p.segments ?? {}) },
      trails: { ...DEFAULT_LAYERS.trails, ...(p.trails ?? {}) },
    };
  } catch {
    return DEFAULT_LAYERS;
  }
}

/**
 * Layer choices persist per install so the stage opens the way the coach left it. v7 starts quiet (no angle
 * labels, trails or pitch lines) under a new key; the review turns on what each step needs through the focus.
 */
export const layersStore = persistedStore<WorkbenchLayers>("spa.v7.wb.layers", DEFAULT_LAYERS, parseLayers, (v) => JSON.stringify(v));

const WorkbenchCtx = createContext<WorkbenchContextValue | null>(null);

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchCtx);
  if (!ctx) throw new Error("useWorkbench must be used inside <WorkbenchProvider>.");
  return ctx;
}

/** `null` outside a provider. */
export function useWorkbenchOptional(): WorkbenchContextValue | null {
  return useContext(WorkbenchCtx);
}

/** Every metric the fact sheet carries, v6 over v5 over base for the same key. */
export function allMetrics(detail: BallPayload): Record<string, MetricEstimate> {
  const fs = detail.fact_sheet;
  if (!fs) return {};
  const out: Record<string, MetricEstimate> = { ...fs.metrics, ...(fs.v5_metrics ?? {}), ...(fs.v6_metrics ?? {}) };
  if (fs.ball) {
    for (const m of [fs.ball.speed_kmh, fs.ball.avg_speed_kmh, fs.ball.length_from_stumps_m, fs.ball.line_from_middle_m]) {
      if (m?.key && !out[m.key]) out[m.key] = m;
    }
  }
  return out;
}

/** Analysis-frame event indices from the fact sheet (null when the event is missing). */
export function eventFramesOf(detail: BallPayload): EventFramesMap {
  const ev = detail.fact_sheet?.events;
  const n = detail.telemetry?.num_frames ?? 0;
  const f = (e: { frame_idx: number } | null | undefined) =>
    e && Number.isFinite(e.frame_idx) && e.frame_idx >= 0 && (n === 0 || e.frame_idx < n) ? e.frame_idx : null;
  return { bfc: f(ev?.bfc), ffc: f(ev?.ffc), uah: f(ev?.uah), br: f(ev?.br), ft: f(ev?.ft_peak) };
}

/** Usable for metrics and overlays: analysed, telemetry present, not flagged unusable, complete ball. */
export function isUsable(detail: BallPayload): boolean {
  const fs = detail.fact_sheet;
  if (!fs || !detail.telemetry) return false;
  if (fs.usable === false) return false;
  if (fs.capture_check?.grade === "unusable") return false;
  if (fs.events && fs.events.is_complete_delivery === false) return false;
  return true;
}

export interface WorkbenchProviderProps {
  id: string;
  detail: DeliveryDetail;
  children: ReactNode;
}

/**
 * Must sit inside the ball's `PlaybackProvider` (focusMetric seeks the clock). The detail comes from
 * `useDelivery(id)`; the provider re-reads the cache so mutations (events, ball, tags) flow through.
 */
export function WorkbenchProvider({ id, detail: initial, children }: WorkbenchProviderProps) {
  const qc = useQueryClient();
  const query = useDelivery(id);
  const detail = query.data ?? initial;
  const controls = usePlaybackControls();
  const researchView = useResearchView();
  const units = useUnits();

  const layers = layersStore.use();
  const setLayers = useCallback(
    (next: WorkbenchLayers | ((p: WorkbenchLayers) => WorkbenchLayers)) => layersStore.set(next),
    []
  );

  const [modeParam, setModeParam] = useQueryParam<StageMode>("mode", "video", BALL_MODES);
  // `tab` accepts the v6 names too: summary opens review, metrics numbers, ball flight, moments the Moments view.
  const location = useLocation();
  const rawTab = location.query.get("tab");
  const tabParam: InspectorTab = ballTabOf(rawTab) ?? "review";
  useEffect(() => {
    if (rawTab === null || rawTab === tabParam) return;
    const known = ballTabOf(rawTab);
    setQuery({ tab: known && known !== "review" ? known : null, ...(rawTab === "moments" ? { mode: "moments" } : {}) });
  }, [rawTab, tabParam]);
  const [focus, setFocus] = useState<WorkbenchFocus | null>(null);
  const [ghost, setGhost] = useState<GhostSelection>({ kind: "none" });
  const [stageTapHandler, setTapState] = useState<StageTapHandler | null>(null);
  const [ballOverlay, setBallOverlay] = useState<BallOverlay>(null);

  const arm: "right" | "left" = detail.fact_sheet?.bowling_arm === "left" ? "left" : "right";
  const events = useMemo(() => eventFramesOf(detail), [detail]);
  const usable = isUsable(detail);
  // An unusable clip shows only the raw video (no body, moments or 3D).
  const mode: StageMode = usable ? modeParam : "video";

  const metrics = useMemo(() => allMetrics(detail), [detail]);

  const focusMetric = useCallback(
    (key: string) => {
      const m = metrics[key];
      if (!m) return;
      const frame = typeof m.moment_frame === "number" && Number.isFinite(m.moment_frame) ? m.moment_frame : null;
      if (frame !== null) controls.seek(frame);
      const label = m.plain_label || m.label;
      const text = m.suppressed ? null : formatMetric(m, units);
      setFocus({ joints: m.joints ?? [], caption: text ? `${label}: ${text.sentence}` : label, frame, metricKey: key });
    },
    [metrics, controls, units]
  );

  const setStageTapHandler = useCallback((h: StageTapHandler | null) => setTapState(() => h), []);
  const setMode = useCallback((m: StageMode) => setModeParam(m), [setModeParam]);
  const setInspectorTab = useCallback((t: InspectorTab) => setQuery({ tab: t === "review" ? null : t }), []);

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) });
    await qc.invalidateQueries({ queryKey: ["deliveries", "baseline", id] });
  }, [qc, id]);

  // Ghost data: another ball's telemetry or an illustrative reference model.
  const ghostBall = useDelivery(ghost.kind === "delivery" ? ghost.id : null);
  const archetypes = useArchetypes(arm);
  const ghostData = useMemo<GhostData | null>(() => {
    if (ghost.kind === "delivery") {
      const g = ghostBall.data;
      const tel = g?.telemetry;
      if (!g || !tel) return null;
      const gArm = g.fact_sheet?.bowling_arm === "left" ? "left" : "right";
      return {
        joints: tel.joints3d_world_m,
        t: tel.time_rel_ffc_ms,
        label: g.delivery.label || "Other ball",
        arm: gArm,
        mirror: gArm !== arm,
      };
    }
    if (ghost.kind === "archetype") {
      const a = archetypes.data?.archetypes.find((x) => x.id === ghost.id);
      if (!a) return null;
      const aArm = a.bowling_arm ?? "right";
      return {
        joints: a.joints3d_world_m,
        t: a.time_rel_ffc_ms,
        label: a.title,
        arm: aArm,
        mirror: aArm !== arm,
        disclaimer: a.disclaimer,
      };
    }
    return null;
  }, [ghost, ghostBall.data, archetypes.data, arm]);

  const value = useMemo<WorkbenchContextValue>(
    () => ({
      id,
      detail,
      arm,
      events,
      usable,
      layers,
      setLayers,
      focus,
      setFocus,
      focusMetric,
      mode,
      setMode,
      ghost,
      setGhost,
      ghostData,
      inspectorTab: tabParam,
      setInspectorTab,
      stageTapHandler,
      setStageTapHandler,
      ballOverlay,
      setBallOverlay,
      refresh,
      researchView,
    }),
    [id, detail, arm, events, usable, layers, setLayers, focus, focusMetric, mode, setMode, ghost, ghostData, tabParam, setInspectorTab, stageTapHandler, setStageTapHandler, ballOverlay, refresh, researchView]
  );

  return <WorkbenchCtx.Provider value={value}>{children}</WorkbenchCtx.Provider>;
}
