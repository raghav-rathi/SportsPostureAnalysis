import type { ReactNode } from "react";
import {
  ArrowDownToLine,
  Circle,
  Flashlight,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Ruler,
  Search,
  Slash,
  Triangle,
  Type,
} from "lucide-react";
import type { DrawTool } from "./VideoStage";

export interface ToolDef {
  id: DrawTool;
  label: string;
  /** Keyboard shortcut (1 to 9, or Z for the magnifier). */
  key: string;
  hint: string;
  icon: ReactNode;
}

const I = { size: 16, strokeWidth: 1.5 } as const;

/** Spec 8.5: 1 to 9 select tools; Z is the magnifier. Ruler and plumb need calibration. */
export const TOOLS: ToolDef[] = [
  { id: "select", label: "Select", key: "1", hint: "Tap a joint for its angle, or a drawing to move it", icon: <MousePointer2 {...I} /> },
  { id: "line", label: "Line", key: "2", hint: "Drag a line. Ends snap to joints", icon: <Slash {...I} /> },
  {
    id: "angle",
    label: "Angle",
    key: "3",
    hint: "Tap three points; the middle one is the corner. Drawn: flat on the picture. 3D: allows for the camera view, with its range.",
    icon: <Triangle {...I} />,
  },
  { id: "circle", label: "Circle", key: "4", hint: "Drag from the centre", icon: <Circle {...I} /> },
  { id: "arrow", label: "Arrow", key: "5", hint: "Drag a direction cue", icon: <MoveUpRight {...I} /> },
  { id: "freehand", label: "Freehand", key: "6", hint: "Draw freely", icon: <Pencil {...I} /> },
  { id: "text", label: "Text", key: "7", hint: "Tap to place a note", icon: <Type {...I} /> },
  { id: "spotlight", label: "Spotlight", key: "8", hint: "Drag a circle to dim everything else", icon: <Flashlight {...I} /> },
  { id: "ruler", label: "Ruler", key: "9", hint: "Drag to measure in metres. Snap both ends to joints for a 3D distance", icon: <Ruler {...I} /> },
  { id: "plumb", label: "Plumb line", key: "", hint: "Tap a point, then drag along a body segment to read its lean from true vertical", icon: <ArrowDownToLine {...I} /> },
  { id: "magnifier", label: "Magnifier", key: "z", hint: "Hover to magnify; drag to pin a magnifier", icon: <Search {...I} /> },
];

export const TOOL_UNAVAILABLE: Partial<Record<DrawTool, string>> = {
  ruler: "Needs a calibrated pitch. Film with the stumps and creases in view, then confirm the calibration.",
  plumb: "Needs calibrated gravity. Film with the stumps in view so true vertical is known.",
  angle: "Joint angles stay hidden because the bowler could not be tracked on this clip.",
};

export interface DrawingCaps {
  ruler: boolean;
  plumb: boolean;
  /** Body tracking usable: joint snapping and angle readouts. */
  angle: boolean;
}

/** Why a tool cannot be used on this clip, or null when it can. */
export function toolUnavailable(t: DrawTool, caps: DrawingCaps): string | null {
  if ((t === "ruler" && !caps.ruler) || (t === "plumb" && !caps.plumb) || (t === "angle" && !caps.angle)) return TOOL_UNAVAILABLE[t] ?? null;
  return null;
}
