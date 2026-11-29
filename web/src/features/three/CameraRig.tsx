/**
 * Camera presets (spec 8.3). Every preset frames the body's bounding sphere; the camera then follows the
 * smoothed body centre as the playhead moves (Match keeps its real position and turns to follow).
 * Presets tween over 320 ms with the motion ease (instant under reduced motion). Orbit controls stay live:
 * a drag cancels the tween and the follow keeps the user's view relative to the body.
 */
import { type MutableRefObject, useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Fog, type PerspectiveCamera, Vector3 } from "three";
import type { BowlingArm } from "../../lib/types";
import { MOTION } from "../../ui/tokens";
import { rigUpdate } from "./Controls";
import type { BodyTrack } from "./framing";
import { clamp } from "./skeleton";
import type { CameraPreset } from "./types";
import { cubicBezier } from "./util";

export const DEFAULT_FOV = 30;
const NEAR = 0.05;
const ease = cubicBezier(...MOTION.ease);

interface ControlsLike {
  target: Vector3;
  update: () => void;
}

interface Goal {
  /** Camera position: absolute (Match) or relative to the body centre. */
  pos: Vector3;
  absolute: boolean;
  /** Look-at point relative to the body centre. */
  target: Vector3;
  fov: number;
}

const _c = new Vector3();
const _from = new Vector3();
const _to = new Vector3();
const _t = new Vector3();

function centreAt(track: BodyTrack, frame: number, out: Vector3): Vector3 {
  if (track.n === 0) return out.set(0, 0.95, 0);
  const f = clamp(Math.round(frame), 0, track.n - 1) * 3;
  return out.set(track.centre[f], track.centre[f + 1], track.centre[f + 2]);
}

/** Distance at which a sphere of radius r fills the narrower of the two fields of view. */
function frameDistance(r: number, vfovDeg: number, aspect: number): number {
  const v = (vfovDeg * Math.PI) / 180;
  const h = 2 * Math.atan(Math.tan(v / 2) * aspect);
  return (r / Math.sin(Math.min(v, h) / 2)) * 1.04;
}

export function computeGoal(
  preset: CameraPreset,
  track: BodyTrack,
  frame: number,
  arm: BowlingArm,
  aspect: number,
  camWorld: Vector3 | null
): Goal {
  const s = arm === "right" ? 1 : -1;
  const R = track.radius;
  const relative = (dir: Vector3, target = new Vector3(), radius = R, fov = DEFAULT_FOV): Goal => ({
    pos: dir.normalize().multiplyScalar(frameDistance(radius, fov, aspect)).add(target),
    absolute: false,
    target,
    fov,
  });
  switch (preset) {
    case "side_on":
      return relative(new Vector3(0, 0.1, s));
    case "behind":
      return relative(new Vector3(-1, 0.2, 0));
    case "front":
      return relative(new Vector3(1, 0.14, 0));
    case "top":
      return relative(new Vector3(-0.03, 1, 0));
    case "bowling_arm": {
      const f = clamp(Math.round(frame), 0, Math.max(0, track.n - 1)) * 3;
      const target = new Vector3(track.shoulder[f] ?? 0, (track.shoulder[f + 1] ?? 0.5) + 0.1, track.shoulder[f + 2] ?? 0);
      return relative(new Vector3(0.55, 0.32, s), target, track.armRadius, 34);
    }
    case "match": {
      if (!camWorld) return computeGoal("side_on", track, frame, arm, aspect, null);
      const c = centreAt(track, frame, new Vector3());
      const d = camWorld.distanceTo(c);
      const v = 2 * Math.asin(clamp(R / Math.max(d, R + 0.01), 0, 1));
      const h = 2 * Math.atan(Math.tan(v / 2) / Math.min(1, aspect));
      return { pos: camWorld.clone(), absolute: true, target: new Vector3(), fov: clamp((h * 180) / Math.PI * 1.06, 3, 60) };
    }
  }
}

export interface CameraRigProps {
  preset: CameraPreset;
  /** Bump to re-apply the same preset (reset view). */
  nonce: number;
  track: BodyTrack;
  frameRef: MutableRefObject<number>;
  arm: BowlingArm;
  camWorld: Vector3 | null;
  reducedMotion: boolean;
  /** Increments when the user starts an orbit drag. */
  cancelRef: MutableRefObject<number>;
  fogColour: string;
}

export function CameraRig({ preset, nonce, track, frameRef, arm, camWorld, reducedMotion, cancelRef, fogColour }: CameraRigProps) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as ControlsLike | null;
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));

  const anim = useRef<{ t0: number; fromPos: Vector3; fromTarget: Vector3; fromFov: number; c0: Vector3; goal: Goal } | null>(null);
  const lastC = useRef<Vector3 | null>(null);
  const lastCancel = useRef(cancelRef.current);
  const first = useRef(true);

  useEffect(() => {
    scene.fog = new Fog(fogColour, 10, 80);
    invalidate();
    return () => {
      scene.fog = null;
    };
  }, [scene, fogColour, invalidate]);

  // New preset (or reset, or a resize that changes the framing): start a tween from the current view.
  useEffect(() => {
    if (!controls) return;
    const goal = computeGoal(preset, track, frameRef.current, arm, aspect, camWorld);
    const c0 = centreAt(track, frameRef.current, new Vector3());
    if (first.current || reducedMotion) {
      first.current = false;
      anim.current = { t0: -Infinity, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), fromFov: camera.fov, c0, goal };
    } else {
      anim.current = { t0: performance.now(), fromPos: camera.position.clone(), fromTarget: controls.target.clone(), fromFov: camera.fov, c0, goal };
    }
    invalidate();
    // `aspect` is deliberately excluded: resizing keeps the user's view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, nonce, track, arm, camWorld, controls, reducedMotion]);

  // Priority -1: after the controls (-2), before the scene parts (0), so labels project with the final camera.
  useFrame(() => {
    if (!controls) return;
    const c = centreAt(track, frameRef.current, _c);
    if (cancelRef.current !== lastCancel.current) {
      lastCancel.current = cancelRef.current;
      anim.current = null;
    }
    const a = anim.current;
    if (a) {
      const t = a.t0 === -Infinity ? 1 : clamp((performance.now() - a.t0) / MOTION.slowMs, 0, 1);
      const e = ease(t);
      // Both ends move with the body so a tween during playback stays on the bowler.
      _from.copy(a.fromPos).add(c).sub(a.c0);
      if (a.goal.absolute) _to.copy(a.goal.pos);
      else _to.copy(a.goal.pos).add(c);
      camera.position.lerpVectors(_from, _to, e);
      _from.copy(a.fromTarget).add(c).sub(a.c0);
      _t.copy(a.goal.target).add(c);
      controls.target.lerpVectors(_from, _t, e);
      const fov = a.fromFov + (a.goal.fov - a.fromFov) * e;
      if (Math.abs(camera.fov - fov) > 1e-4) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      rigUpdate.active = true;
      controls.update();
      rigUpdate.active = false;
      if (t < 1) invalidate();
      else anim.current = null;
    } else if (lastC.current) {
      // Follow: keep the view relative to the body. Match keeps its real position and turns instead.
      _t.copy(c).sub(lastC.current);
      if (_t.lengthSq() > 0) {
        if (preset !== "match" || !camWorld) camera.position.add(_t);
        controls.target.add(_t);
        rigUpdate.active = true;
        controls.update();
        rigUpdate.active = false;
      }
    }
    lastC.current = (lastC.current ?? new Vector3()).copy(c);

    // Near plane: the bowling-arm camera clips anything nearer than the arm's reach sphere, so the body
    // never fills the lens when the arm swings toward the camera.
    const dist = camera.position.distanceTo(controls.target);
    const near = preset === "bowling_arm" ? clamp(dist - track.armRadius * 1.1, NEAR, 50) : NEAR;
    if (Math.abs(camera.near - near) > 1e-4) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    const fog = scene.fog as Fog | null;
    if (fog) {
      fog.near = dist + 6;
      fog.far = dist + 70;
    }
  }, -1);

  return null;
}
