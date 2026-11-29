/**
 * Workbench feature keys (spec 8.5), scoped to the workbench region through lib/keymap. Transport keys come
 * from `usePlaybackKeys`; R (voice-over) is registered by the Notes tab.
 */
import { useMemo, type RefObject } from "react";
import { useKeymap, type KeyBinding } from "../../lib/keymap";
import { usePlaybackKeys } from "../../lib/playback";
import { TOOLS, TOOL_UNAVAILABLE } from "./stage/tools";
import type { DrawTool } from "./stage/VideoStage";
import type { DrawingsApi } from "./stage/useDrawings";
import { useWorkbench } from "./WorkbenchContext";

export interface WorkbenchKeyOptions {
  region: RefObject<HTMLElement>;
  tool: DrawTool;
  setTool: (t: DrawTool) => void;
  caps: { ruler: boolean; plumb: boolean };
  pinNew: boolean;
  setPinNew: (v: boolean) => void;
  zoom: number;
  setZoom: (z: number) => void;
  drawingsApi: DrawingsApi;
  /** What Escape cancels right now (re-track mode, an active tool), or null to let Escape pass. */
  escape: (() => void) | null;
  drawingEnabled: boolean;
}

export function useWorkbenchKeys(o: WorkbenchKeyOptions) {
  const wb = useWorkbench();
  usePlaybackKeys(o.region, { fallback: true });
  const bindings = useMemo<KeyBinding[]>(() => {
    const pick = (t: DrawTool) => {
      if (TOOL_UNAVAILABLE[t] && ((t === "ruler" && !o.caps.ruler) || (t === "plumb" && !o.caps.plumb))) return;
      o.setTool(t);
    };
    const list: KeyBinding[] = [
      {
        keys: "g",
        description: "Show or hide the skeleton",
        group: "Stage",
        run: () => wb.setLayers((p) => ({ ...p, skeleton: !p.skeleton })),
      },
      { keys: ["+", "="], description: "Zoom in", group: "Stage", run: () => o.setZoom(Math.min(4, o.zoom * 1.25)) },
      { keys: "-", description: "Zoom out", group: "Stage", run: () => o.setZoom(Math.max(1, o.zoom / 1.25)) },
      {
        keys: "escape",
        description: "Cancel",
        group: "Stage",
        when: () => o.escape !== null,
        run: () => o.escape?.(),
      },
    ];
    if (o.drawingEnabled) {
      list.push(
        { keys: "z", description: "Magnifier", group: "Drawing", run: () => o.setTool(o.tool === "magnifier" ? "select" : "magnifier") },
        { keys: "p", description: "Pin new drawings to all frames", group: "Drawing", run: () => o.setPinNew(!o.pinNew) },
        { keys: "mod+z", description: "Undo drawing", group: "Drawing", run: o.drawingsApi.undo },
        { keys: ["mod+shift+z", "mod+y"], description: "Redo drawing", group: "Drawing", run: o.drawingsApi.redo }
      );
      for (const t of TOOLS) {
        if (/^[1-9]$/.test(t.key)) list.push({ keys: t.key, description: `${t.label} tool`, group: "Drawing", run: () => pick(t.id) });
      }
    }
    return list;
  }, [o, wb]);
  useKeymap(bindings, { region: o.region, fallback: true });
}
