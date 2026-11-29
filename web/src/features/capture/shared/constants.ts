import type { SelectOption } from "../../../ui";
import type { UploadViewHint } from "../../../lib/api";
import type { BowlerSummary } from "../../../lib/types";

/** The full pitch is 22 yards (20.12 m, Law 6). The server accepts 14 to 20.12 m. */
export const FULL_PITCH_M = 20.12;
const YARD_M = 0.9144;

export interface PitchPreset {
  yards: number;
  m: number;
}

/** 22 yards by default; 16 to 21 yards for junior pitches (spec 7.10). */
export const PITCH_PRESETS: PitchPreset[] = [22, 21, 20, 19, 18, 17, 16].map((yards) => ({
  yards,
  m: yards === 22 ? FULL_PITCH_M : Math.round(yards * YARD_M * 100) / 100,
}));

export const PITCH_OPTIONS: SelectOption[] = PITCH_PRESETS.map((p) => ({
  value: String(p.m),
  label: p.yards === 22 ? "22 yards, full pitch (20.12 m)" : `${p.yards} yards, junior (${p.m.toFixed(2)} m)`,
}));

/** The preset closest to a stored pitch length (the bowler profile default), else 22 yards. */
export function nearestPitch(m: number | null | undefined): number {
  if (!m || !Number.isFinite(m)) return FULL_PITCH_M;
  let best = PITCH_PRESETS[0];
  for (const p of PITCH_PRESETS) if (Math.abs(p.m - m) < Math.abs(best.m - m)) best = p;
  return best.m;
}

export const bowlerPitch = (b: BowlerSummary | null | undefined) => nearestPitch(b?.pitch_length_m);

export const VIEW_HINT_OPTIONS: Array<SelectOption & { value: UploadViewHint }> = [
  { value: "unknown", label: "Let the studio work it out" },
  { value: "side_on", label: "Side-on (body phone)" },
  { value: "behind", label: "Behind the bowler (ball phone)" },
  { value: "front_on", label: "Front-on" },
  { value: "oblique", label: "Angled" },
];

/** Plain names for job stages sent by the server. */
export const STAGE_LABEL: Record<string, string> = {
  queued: "Waiting in the queue",
  uploading: "Uploading",
  checking_video: "Checking the video",
  building_proxy: "Preparing playback",
  tracking: "Tracking the bowler in 3D",
  spotting_moments: "Finding the key moments",
  measuring: "Measuring with ranges",
  slicing: "Cutting out each ball",
  scanning: "Scanning for balls",
  fusing: "Fusing the two phones",
  done: "Done",
};

/** The steps a single clip goes through, in order, for the step list. */
export const CLIP_STEPS = ["checking_video", "building_proxy", "tracking", "spotting_moments", "measuring"] as const;

export function stageLabel(stage: string | null | undefined): string {
  if (!stage) return "Starting";
  return STAGE_LABEL[stage] ?? stage.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 160) || "Uploaded ball";
}

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} kB`;
}

export function formatClock(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const tenths = Math.round(s * 10);
  const m = Math.floor(tenths / 600);
  const sec = (tenths - m * 600) / 10;
  return `${m}:${sec.toFixed(1).padStart(4, "0")}`;
}

export const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm,video/x-matroska,video/*,.mp4,.mov,.m4v,.webm,.mkv";

export function isVideoFile(f: File): boolean {
  return f.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name);
}
