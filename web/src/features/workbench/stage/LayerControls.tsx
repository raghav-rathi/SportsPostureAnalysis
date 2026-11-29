/**
 * Overlay toggles wired to the workbench layers: the full list (in the stage's Overlays popover on desktop, in
 * the Tools sheet on phones) with body parts and trails. A hint that explains a layer (why the trail is hidden,
 * why the pitch lines are off) sits beside that layer, never over the video.
 */
import { Layers } from "lucide-react";
import { Button, Checkbox, Kbd, Popover, Switch } from "../../../ui";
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
  /** Part of a trail is hidden right now because tracking there is too noisy. */
  trailNoisy?: boolean;
}

export function LayerList({ layers, setLayers, unavailable, show3d, trailNoisy }: Props) {
  const set = (patch: Partial<WorkbenchLayers>) => setLayers((p) => ({ ...p, ...patch }));
  const trailsOn = layers.trails.wrist || layers.trails.head || layers.trails.com;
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
      <Switch checked={layers.angleChips} onChange={(v) => set({ angleChips: v })} label="Angles" description="Every measured angle at its moment. The review shows one at a time." />
      <div className="flex flex-col gap-1">
        <span className="text-sm text-ink-1">Trails</span>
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
        {trailsOn && trailNoisy ? (
          <p role="status" className="text-sm text-ink-3">
            Part of the trail is hidden here: tracking is too noisy to draw it.
          </p>
        ) : null}
      </div>
      <Switch checked={layers.drawings} onChange={(v) => set({ drawings: v })} label="Drawings" />
      <Switch
        checked={layers.calibration && !unavailable.calibration}
        disabled={!!unavailable.calibration}
        onChange={(v) => set({ calibration: v })}
        label="Stumps and creases"
        description={unavailable.calibration ?? "Drawn from the pitch calibration"}
      />
      <Switch checked={layers.ball && !unavailable.ball} disabled={!!unavailable.ball} onChange={(v) => set({ ball: v })} label="Ball marks" description={unavailable.ball ?? "Marked bounce, candidates and the release point"} />
      {show3d ? <Switch checked={layers.sigma} onChange={(v) => set({ sigma: v })} label="Uncertainty spheres (3D)" description="Each joint's likely range in the 3D view" /> : null}
    </div>
  );
}

/** The stage's Overlays button: the whole layer list in a popover. */
export function OverlaysButton(props: Props) {
  return (
    <Popover
      label="Overlays"
      placement="bottom-end"
      width={340}
      trigger={(t) => (
        <Button {...t} size="sm" variant="secondary" icon={<Layers size={16} strokeWidth={1.5} />} className="bg-surface-0 backdrop-blur-md">
          Overlays
        </Button>
      )}
    >
      <div data-theme="paper" className="p-4">
        <LayerList {...props} />
      </div>
    </Popover>
  );
}
