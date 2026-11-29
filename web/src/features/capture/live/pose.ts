import type { NormalizedLandmark, PoseLandmarker } from "@mediapipe/tasks-vision";

/**
 * MediaPipe Pose Landmarker Lite for framing only. The JS comes from our bundle (a lazy chunk); the WASM
 * runtime and the model are fetched from Google's official hosts the first time Live camera starts.
 * Keep TASKS_VISION_VERSION equal to the version in web/package.json.
 */
export const TASKS_VISION_VERSION = "1.2.3";
export const POSE_WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm`;
export const POSE_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
export const POSE_HOSTS = "cdn.jsdelivr.net and storage.googleapis.com";

let loading: Promise<PoseLandmarker> | null = null;

export function loadPoseLandmarker(): Promise<PoseLandmarker> {
  loading ??= (async () => {
    // Dynamic on purpose (spec 12): the MediaPipe bundle must load only once Live camera starts, never with the page.
    const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
    const fileset = await FilesetResolver.forVisionTasks(POSE_WASM_URL);
    const make = (delegate: "GPU" | "CPU") =>
      PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      return await make("GPU");
    } catch {
      return await make("CPU");
    }
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** Closes the shared instance; the next `loadPoseLandmarker()` builds a fresh one. */
export function releasePoseLandmarker(): void {
  const current = loading;
  loading = null;
  current?.then((lm) => lm.close()).catch(() => {});
}

// BlazePose landmark indices.
const NOSE = 0;
const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_WRIST = 15;
const R_WRIST = 16;
const L_ANKLE = 27;
const R_ANKLE = 28;

export interface Framing {
  present: boolean;
  /** Bowler height as a share of the frame height (0 to 1). */
  fill: number;
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Feet and head both inside the frame. */
  whole: boolean;
  /** Highest wrist above the nose (image y grows downwards). */
  wristAboveHead: boolean;
  /** Normalised position of the higher wrist, for the pose trigger's speed. */
  wrist: { x: number; y: number } | null;
}

const EMPTY: Framing = { present: false, fill: 0, box: null, whole: false, wristAboveHead: false, wrist: null };
const vis = (p: NormalizedLandmark | undefined) => !!p && (p.visibility ?? 1) > 0.5;

export function framingFrom(landmarks: NormalizedLandmark[] | undefined): Framing {
  if (!landmarks || landmarks.length < 29) return EMPTY;
  const seen = landmarks.filter(vis);
  if (seen.length < 8 || !vis(landmarks[L_SHOULDER]) || !vis(landmarks[R_SHOULDER])) return EMPTY;
  let x0 = 1;
  let y0 = 1;
  let x1 = 0;
  let y1 = 0;
  for (const p of seen) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const top = Math.max(0, y0 - (y1 - y0) * 0.06);
  const feet = vis(landmarks[L_ANKLE]) || vis(landmarks[R_ANKLE]);
  const head = vis(landmarks[NOSE]);
  const inside = (v: number) => v > 0.01 && v < 0.99;
  const lw = landmarks[L_WRIST];
  const rw = landmarks[R_WRIST];
  const wrists = [lw, rw].filter(vis);
  const high = wrists.sort((a, b) => a.y - b.y)[0];
  return {
    present: true,
    fill: Math.min(1, y1 - top),
    box: { x0, y0: top, x1, y1 },
    whole: feet && head && inside(top) && inside(y1) && inside(x0) && inside(x1),
    wristAboveHead: !!high && head && high.y < landmarks[NOSE].y,
    wrist: high ? { x: high.x, y: high.y } : null,
  };
}

/** Framing targets for the hints. They are framing heuristics, not measurements. */
export const FILL_MIN = 0.4;
export const FILL_MAX = 0.85;
