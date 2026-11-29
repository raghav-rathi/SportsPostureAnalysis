/**
 * Overlay toggles wired to the workbench layers: quick chips over the stage (top right) and a full list
 * (popover on desktop, sheet on phones) with body parts and trails.
 */
import { Layers } from "lucide-react";
import { Checkbox, Kbd, Popover, Switch, cx } from "../../../ui";
import type { WorkbenchLayers } from "../WorkbenchContext";

export interface LayerAvailability {
  calibration: string | null;
  ball: string | null;
  com: string | null;
}

interface Props {
  layers: WorkbenchLayers;
  setLayers: (next: WorkbenchLayers | ((p: WorkbenchLayers) => WorkbenchLayers)) => void;
  /** Reason a layer cannot show for this clip (null when available). */
  unavailable: LayerAvailability;
  /** 3D sigma spheres apply only when the 3D view is open. */
  show3d: boolean;
}

const chip = (on: boolean) =>
  cx(
    "inline-flex h-8 min-h-target items-center gap-1.5 rounded-full border px-3 text-sm font-medium backdrop-blur-md transition-colors duration-fast ease-std",
    on ? "border-accent-line/50 bg-accent-soft text-accent-line" : "border-line-2/60 bg-surface-0/70 text-ink-2 hover:text-ink-1"
  );

export function LayerList({ layers, setLayers, unavailable, show3d }: Props) {
  const set = (patch: Partial<WorkbenchLayers>) => setLayers((p) => ({ ...p, ...patch }));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Switch checked={layers.skeleton} onChange={(v) => set({ skeleton: v })} label={<span className="flex items-center gap-2">Skeleton <Kbd keys="g" /></span>} />
        <div className="ml-1 grid grid-cols-2 gap-x-3 pl-2">
          <Checkbox label="Legs and pelvis" checked={layers.segments.legs} disabled={!layers.skeleton} onChange={(v) => set({ segments: { ...layers.segments, legs: v } })} />
          <Checkbox label="Trunk and head" checked={layers.segments.trunk} disabled={!layers.skeleton} onChange={(v) => set({ segments: { ...layers.segments, trunk: v } })} />
          <Checkbox label="Bowling arm" checked={layers.segments.arm} disabled={!layers.skeleton} onChange={(v) => set({ segments: { ...layers.segments, arm: v } })} />
          <Checkbox label="Lead arm" checked={layers.segments.lead} disabled={!layers.skeleton} onChange={(v) => set({ segments: { ...layers.segments, lead: v } })} />
        </div>
      </div>
      <Switch checked={layers.angleChips} onChange={(v) => set({ angleChips: v })} label="Angle chips" description="Measured angles at the moment they refer to" />
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-ink-1">Trails</span>
        <div className="grid grid-cols-3 gap-x-3">
          <Checkbox label="Wrist" checked={layers.trails.wrist} onChange={(v) => set({ trails: { ...layers.trails, wrist: v } })} />
          <Checkbox label="Head" checked={layers.trails.head} onChange={(v) => set({ trails: { ...layers.trails, head: v } })} />
          <Checkbox
            label="Centre of mass"
            checked={layers.trails.com && !unavailable.com}
            disabled={!!unavailable.com}
            description={unavailable.com ?? undefined}
            onChange={(v) => set({ trails: { ...layers.trails, com: v } })}
          />
        </div>
      </div>
      <Switch checked={layers.drawings} onChange={(v) => set({ drawings: v })} label="Drawings" />
      <Switch
        checked={layers.calibration && !unavailable.calibration}
        disabled={!!unavailable.calibration}
        onChange={(v) => set({ calibration: v })}
        label="Stumps and creases"
        description={unavailable.calibration ?? "Projected from the pitch calibration"}
      />
      <Switch checked={layers.ball && !unavailable.ball} disabled={!!unavailable.ball} onChange={(v) => set({ ball: v })} label="Ball marks" description={unavailable.ball ?? "Marked bounce, candidates and the release anchor"} />
      {show3d ? <Switch checked={layers.sigma} onChange={(v) => set({ sigma: v })} label="Uncertainty spheres (3D)" description="Each joint's likely range in the 3D view" /> : null}
    </div>
  );
}

/** Quick chips plus the full list in a popover. The stage is dark in every theme, so the chips keep the Floodlight palette. */
export function LayerChips(props: Props) {
  const { layers, setLayers } = props;
  const trailsOn = layers.trails.wrist || layers.trails.head || layers.trails.com;
  return (
    <div data-stage-reserve data-theme="floodlight" className="pointer-events-auto flex items-center gap-1.5" role="group" aria-label="Overlays">
      <button type="button" aria-pressed={layers.skeleton} className={chip(layers.skeleton)} onClick={() => setLayers((p) => ({ ...p, skeleton: !p.skeleton }))}>
        Skeleton
      </button>
      <button type="button" aria-pressed={layers.angleChips} className={chip(layers.angleChips)} onClick={() => setLayers((p) => ({ ...p, angleChips: !p.angleChips }))}>
        Angles
      </button>
      <button
        type="button"
        aria-pressed={trailsOn}
        className={chip(trailsOn)}
        onClick={() => setLayers((p) => ({ ...p, trails: trailsOn ? { wrist: false, head: false, com: false } : { ...p.trails, wrist: true } }))}
      >
        Trails
      </button>
      <button type="button" aria-pressed={layers.drawings} className={chip(layers.drawings)} onClick={() => setLayers((p) => ({ ...p, drawings: !p.drawings }))}>
        Drawings
      </button>
      <Popover
        label="All overlays"
        placement="bottom-end"
        width={340}
        trigger={(t) => (
          <button {...t} type="button" aria-label="All overlays" className={cx(chip(false), "px-2.5")}>
            <Layers size={16} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      >
        <div className="p-4">
          <LayerList {...props} />
        </div>
      </Popover>
    </div>
  );
}
