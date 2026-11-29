/**
 * Everything inside the Canvas: environment, lights, ground, bodies, overlays, camera rig and orbit controls.
 * Rendering is on demand; the host calls `invalidate()` when the frame changes.
 */
import { type MutableRefObject, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type { DirectionalLight, Vector3 } from "three";
import type { BowlingArm, TelemetryV2 } from "../../lib/types";
import type { ThemeTokens } from "../../ui/tokens";
import { BodyGeometries } from "./body";
import { EventMarkers, type EventMarker, GhostBody, GhostOutline, type MarkerKey, PrimaryBody, Strobe } from "./Bodies";
import { CameraRig } from "./CameraRig";
import { Controls } from "./Controls";
import type { BodyTrack } from "./framing";
import { Ground } from "./Pitch";
import { type Pose, alignGhost, clamp, ffcFrameOf } from "./skeleton";
import { ContactShadows, SigmaSpheres, TrailLayer, type TrailSet } from "./Trails";
import type { CameraPreset, DiffHeat, PitchEventFrames, PitchGhost } from "./types";
import { useDisposable } from "./util";

function Lights({ tokens, track, frameRef, arm }: { tokens: ThemeTokens; track: BodyTrack; frameRef: MutableRefObject<number>; arm: BowlingArm }) {
  const key = useRef<DirectionalLight>(null);
  const rim = useRef<DirectionalLight>(null);
  const scene = useThree((s) => s.scene);
  const s = arm === "right" ? 1 : -1;
  useLayoutEffect(() => {
    const targets = [key.current?.target, rim.current?.target].filter((t) => t != null);
    for (const t of targets) scene.add(t);
    return () => {
      for (const t of targets) scene.remove(t);
    };
  }, [scene]);
  useFrame(() => {
    if (track.n === 0) return;
    const f = clamp(frameRef.current, 0, track.n - 1) * 3;
    const cx = track.centre[f], cz = track.centre[f + 2];
    const k = key.current;
    const r = rim.current;
    if (k) {
      k.position.set(cx + 2.2, 6.5, cz + 3.4 * s);
      k.target.position.set(cx, 0.6, cz);
      k.target.updateMatrixWorld();
    }
    if (r) {
      r.position.set(cx - 3.5, 3.2, cz - 3 * s);
      r.target.position.set(cx, 1, cz);
      r.target.updateMatrixWorld();
    }
  });
  const st = tokens.stage3d;
  return (
    <>
      <hemisphereLight args={[st.hemiSky, st.hemiGround, tokens.dark ? 0.6 : 0.85]} />
      <directionalLight
        ref={key}
        color={st.keyLight}
        intensity={tokens.dark ? 3.2 : 2.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.025}
        shadow-camera-left={-3.2}
        shadow-camera-right={3.2}
        shadow-camera-top={3.2}
        shadow-camera-bottom={-3.2}
        shadow-camera-near={0.5}
        shadow-camera-far={20}
      />
      <directionalLight ref={rim} color={st.rimLight} intensity={tokens.dark ? 3.4 : 1.8} />
    </>
  );
}

export interface SceneProps {
  telemetry: TelemetryV2;
  arm: BowlingArm;
  tokens: ThemeTokens;
  frameRef: MutableRefObject<number>;
  calibrated: boolean;
  showBody: boolean;
  showTrails: boolean;
  showSigma: boolean;
  eventFrames: PitchEventFrames;
  ghost: PitchGhost | null;
  showPrimary: boolean;
  /** Draw the primary body without the green bowling arm (Compare: A grey, B green). */
  plainPrimary: boolean;
  diffHeat: DiffHeat | null;
  strobeFrames: number[] | null;
  preset: CameraPreset;
  nonce: number;
  reducedMotion: boolean;
  cancelRef: MutableRefObject<number>;
  labelRefs: MutableRefObject<Partial<Record<MarkerKey, HTMLDivElement | null>>>;
  camWorld: Vector3 | null;
  track: BodyTrack;
  trails: TrailSet;
  markers: EventMarker[];
}

function Scene(props: SceneProps) {
  const { telemetry, arm, tokens, frameRef, calibrated, showBody, showTrails, showSigma, eventFrames, ghost, showPrimary, diffHeat, strobeFrames } = props;
  const invalidate = useThree((s) => s.invalidate);
  const geo = useDisposable(() => new BodyGeometries(28), []);
  const wireGeo = useDisposable(() => new BodyGeometries(14), []);
  const J3 = telemetry.joints3d_world_m;
  const n = J3?.length ?? 0;

  const poseAt = useCallback((f: number): Pose | null => (n > 0 ? J3[clamp(Math.round(f), 0, n - 1)] ?? null : null), [J3, n]);
  const getLivePose = useCallback(() => poseAt(frameRef.current), [poseAt, frameRef]);
  const getSigma = useCallback(() => telemetry.joint_uncertainties_m?.[frameRef.current] ?? null, [telemetry, frameRef]);

  const ffc = ffcFrameOf(telemetry, eventFrames.ffc);
  const aligned = useMemo(() => (ghost ? alignGhost(telemetry, ghost, ffc) : null), [telemetry, ghost, ffc]);
  const getGhostPose = useCallback(() => aligned?.poseAt(frameRef.current) ?? null, [aligned, frameRef]);

  const focus = useMemo<[number, number]>(() => {
    const p = J3?.[ffc]?.[0];
    return p && Number.isFinite(p[0]) && Number.isFinite(p[2]) ? [Math.round(p[0] * 2) / 2, Math.round(p[2] * 2) / 2] : [0.8, 0];
  }, [J3, ffc]);

  const strobe = useMemo(() => {
    if (!strobeFrames || strobeFrames.length === 0 || n === 0) return [];
    return [...new Set(strobeFrames.map((f) => clamp(Math.round(f), 0, n - 1)))].sort((a, b) => a - b);
  }, [strobeFrames, n]);

  // Any prop change re-renders the scene once (on-demand loop).
  useEffect(() => {
    invalidate();
  });

  const ghostVisible = showBody && ghost != null && ghost.visible !== false && aligned != null;

  return (
    <>
      <color attach="background" args={[tokens.stage3d.sky]} />
      <Lights tokens={tokens} track={props.track} frameRef={frameRef} arm={arm} />
      <Ground tokens={tokens} calibrated={calibrated} focus={focus} shadowOpacity={tokens.dark ? 0.5 : 0.22} />

      {showBody && showPrimary && (
        <>
          <PrimaryBody geo={geo} arm={arm} tokens={tokens} heat={diffHeat} plain={props.plainPrimary} getPose={getLivePose} />
          <ContactShadows getPose={getLivePose} tokens={tokens} />
        </>
      )}
      {showBody && strobe.length > 0 && <Strobe geo={geo} arm={arm} tokens={tokens} frames={strobe} poseAt={poseAt} />}
      {ghostVisible &&
        (ghost.style === "outline" ? (
          <GhostOutline tokens={tokens} tone={ghost.tone ?? "neutral"} getPose={getGhostPose} />
        ) : (
          // A mirrored ghost has its left and right joints swapped, so its bowling arm is on the other side.
          <GhostBody
            geo={wireGeo}
            arm={ghost.mirror && ghost.arm ? (ghost.arm === "right" ? "left" : "right") : ghost.arm ?? arm}
            tokens={tokens}
            tone={ghost.tone ?? "neutral"}
            getPose={getGhostPose}
          />
        ))}
      {showBody && showSigma && showPrimary && <SigmaSpheres getPose={getLivePose} getSigma={getSigma} tokens={tokens} />}
      {showBody && showTrails && <TrailLayer trails={props.trails} tokens={tokens} frameRef={frameRef} reveal={strobe.length === 0} />}
      {showBody && <EventMarkers markers={props.markers} tokens={tokens} frameRef={frameRef} labelRefs={props.labelRefs} />}

      <Controls cancelRef={props.cancelRef} />
      <CameraRig
        preset={props.preset}
        nonce={props.nonce}
        track={props.track}
        frameRef={frameRef}
        arm={arm}
        camWorld={props.camWorld}
        reducedMotion={props.reducedMotion}
        cancelRef={props.cancelRef}
        fogColour={tokens.stage3d.sky}
      />
    </>
  );
}

/** Memoised: the host re-renders on every playback frame, the scene only when its props change. */
export default memo(Scene);
