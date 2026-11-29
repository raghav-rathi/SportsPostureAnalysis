/** Public prop types for the 3D pitch viewer (spec 15.2). */

/** Camera presets (spec 8.3). `match` is the calibrated camera pose from telemetry. */
export type CameraPreset = "side_on" | "behind" | "front" | "top" | "bowling_arm" | "match";

export const CAMERA_PRESETS: CameraPreset[] = ["side_on", "behind", "front", "top", "bowling_arm", "match"];

export const CAMERA_PRESET_LABEL: Record<CameraPreset, string> = {
  side_on: "Side-on",
  behind: "Behind",
  front: "Front",
  top: "Top",
  bowling_arm: "Bowling-arm side",
  match: "Match",
};

/** Structurally identical to `GhostData` in features/workbench/WorkbenchContext (spec 15.1). */
export interface PitchGhostData {
  joints: number[][][];
  t: number[];
  label: string;
  arm?: "right" | "left";
  mirror: boolean;
  disclaimer?: string;
  /** Show this ghost frame whatever the primary frame (compare, B stepped on its own). */
  hold?: number;
}

/** `style`: a translucent body ("wireframe", the v6 name) or a dashed outline. `tone`: grey, or green for Compare's ball B. */
export type PitchGhost = PitchGhostData & { style?: "wireframe" | "outline"; visible?: boolean; tone?: "neutral" | "green" };

export interface DiffHeat {
  /**
   * Angle change per segment in degrees. Keys are `DIFF_SEGMENTS` from `./skeleton` (for example
   * `bowling_forearm`, `front_shank`, `trunk`) or a group key (`arm`, `lead`, `legs`, `trunk`, `head`).
   * `computeDiffHeat` in `./skeleton` builds this from two poses and their joint sigmas.
   */
  segmentDeltaDeg: Record<string, number>;
  /** Noise floor per segment key, degrees. Deltas at or below it are not coloured. */
  noiseDeg: Record<string, number>;
}

export interface PitchEventFrames {
  bfc?: number | null;
  ffc?: number | null;
  uah?: number | null;
  br?: number | null;
  ft?: number | null;
}
