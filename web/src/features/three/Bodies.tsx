/**
 * The bodies in the scene: the primary mannequin, the ghost (a translucent body or a dashed outline),
 * strobe poses, and event markers on the ground. All pose updates happen in `useFrame` (render on demand).
 */
import { type MutableRefObject, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Color, type Group, type Mesh, type MeshBasicMaterial, Vector3 } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { BowlingArm, EventKey, TelemetryV2 } from "../../lib/types";
import type { ThemeTokens } from "../../ui/tokens";
import { type BodyGeometries, MannequinRig } from "./body";
import { BodyMaterials, createGhostMaterial, createStrobeMaterial } from "./materials";
import { J, type JointName, type Pose, finite3, sides } from "./skeleton";
import type { DiffHeat, PitchEventFrames } from "./types";
import { noRaycast, useDisposable } from "./util";

// ── Mannequins ──────────────────────────────────────────────────────────────

function useRig(geo: BodyGeometries, arm: BowlingArm, castShadow: boolean): MannequinRig {
  const rig = useMemo(() => new MannequinRig(geo, arm, castShadow), [geo, arm, castShadow]);
  useEffect(() => () => rig.dispose(), [rig]);
  return rig;
}

export function PrimaryBody({
  geo,
  arm,
  tokens,
  heat,
  plain,
  getPose,
}: {
  geo: BodyGeometries;
  arm: BowlingArm;
  tokens: ThemeTokens;
  heat: DiffHeat | null;
  /** No green bowling arm (Compare: A grey, B green). */
  plain: boolean;
  getPose: () => Pose | null;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const mats = useDisposable(() => new BodyMaterials(), []);
  const rig = useRig(geo, arm, true);
  useLayoutEffect(() => {
    mats.setColours(tokens, heat, plain);
    rig.applyMaterials((slot) => mats.get(slot));
    invalidate();
  }, [mats, rig, tokens, heat, plain, invalidate]);
  useFrame(() => {
    rig.update(getPose());
  });
  return <primitive object={rig.group} />;
}

export function GhostBody({
  geo,
  arm,
  tokens,
  tone,
  getPose,
}: {
  geo: BodyGeometries;
  arm: BowlingArm;
  tokens: ThemeTokens;
  tone: "neutral" | "green";
  getPose: () => Pose | null;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const mat = useDisposable(() => createGhostMaterial(tokens, tone), [tokens, tone]);
  const rig = useRig(geo, arm, false);
  useLayoutEffect(() => {
    rig.applyMaterials((_slot, accent) => (accent ? null : mat));
    invalidate();
  }, [rig, mat, invalidate]);
  useFrame(() => {
    rig.update(getPose());
  });
  return <primitive object={rig.group} renderOrder={2} />;
}

function StrobePose({ geo, arm, tokens, pose, fade }: { geo: BodyGeometries; arm: BowlingArm; tokens: ThemeTokens; pose: Pose | null; fade: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const mat = useDisposable(() => createStrobeMaterial(tokens, fade), [tokens, fade]);
  const rig = useRig(geo, arm, false);
  useLayoutEffect(() => {
    rig.applyMaterials((_slot, accent) => (accent ? null : mat));
    rig.update(pose);
    invalidate();
  }, [rig, mat, pose, invalidate]);
  return <primitive object={rig.group} />;
}

/** Strobe: one faded pose per frame, earlier poses fading further toward the horizon. */
export function Strobe({ geo, arm, tokens, frames, poseAt }: { geo: BodyGeometries; arm: BowlingArm; tokens: ThemeTokens; frames: number[]; poseAt: (f: number) => Pose | null }) {
  const n = frames.length;
  return (
    <group>
      {frames.map((f, i) => (
        <StrobePose key={f} geo={geo} arm={arm} tokens={tokens} pose={poseAt(f)} fade={n > 1 ? 0.62 - (0.26 * i) / (n - 1) : 0.45} />
      ))}
    </group>
  );
}

// ── Ghost outline (dashed) ──────────────────────────────────────────────────

const OUTLINE_BONES: Array<[number, number]> = [
  [J.pelv, J.lhip], [J.pelv, J.rhip], [J.pelv, J.spi1], [J.lhip, J.lkne], [J.rhip, J.rkne], [J.spi1, J.spi2],
  [J.lkne, J.lank], [J.rkne, J.rank], [J.spi2, J.spi3], [J.lank, J.ltoe], [J.rank, J.rtoe], [J.spi3, J.neck],
  [J.spi3, J.lcla], [J.spi3, J.rcla], [J.neck, J.head], [J.lcla, J.lsho], [J.rcla, J.rsho], [J.lsho, J.lelb],
  [J.rsho, J.relb], [J.lelb, J.lwri], [J.relb, J.rwri], [J.lwri, J.lhan], [J.rwri, J.rhan],
  [J.lhip, J.rhip], [J.lsho, J.rsho],
];
const HEAD_SEGS = 20;
const OUTLINE_SEGS = OUTLINE_BONES.length + HEAD_SEGS;
const _camX = new Vector3();
const _camY = new Vector3();

export function GhostOutline({ tokens, tone, getPose }: { tokens: ThemeTokens; tone: "neutral" | "green"; getPose: () => Pose | null }) {
  const line = useMemo(() => {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(new Float32Array(OUTLINE_SEGS * 6));
    const material = new LineMaterial({
      linewidth: 2.25,
      dashed: true,
      dashSize: 0.05,
      gapSize: 0.035,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      toneMapped: false,
    });
    const l = new LineSegments2(geometry, material);
    l.computeLineDistances();
    l.frustumCulled = false;
    l.renderOrder = 4;
    l.raycast = noRaycast;
    return l;
  }, []);
  useEffect(() => {
    line.material.color.set(tone === "green" ? tokens.data.arm : tokens.stage3d.ghost);
  }, [line, tokens, tone]);
  useEffect(
    () => () => {
      line.geometry.dispose();
      line.material.dispose();
    },
    [line]
  );

  useFrame(({ camera }) => {
    const P = getPose();
    line.visible = !!P;
    if (!P) return;
    const start = line.geometry.attributes.instanceStart as unknown as { data: { array: Float32Array; needsUpdate: boolean } };
    const dist = line.geometry.attributes.instanceDistanceStart as unknown as { data: { array: Float32Array; needsUpdate: boolean } };
    const a = start.data.array;
    const d = dist.data.array;
    let k = 0;
    const seg = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
      a.set([x0, y0, z0, x1, y1, z1], k * 6);
      d[k * 2] = 0;
      d[k * 2 + 1] = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      k++;
    };
    for (const [p, c] of OUTLINE_BONES) {
      const u = P[p];
      const v = P[c];
      if (finite3(u) && finite3(v)) seg(u[0], u[1], u[2], v[0], v[1], v[2]);
      else seg(0, -10, 0, 0, -10, 0);
    }
    const hd = P[J.head];
    const nk = P[J.neck];
    if (finite3(hd) && finite3(nk)) {
      // A circle for the head, facing the camera.
      const l = Math.hypot(hd[0] - nk[0], hd[1] - nk[1], hd[2] - nk[2]) || 1;
      const cx = hd[0] + ((hd[0] - nk[0]) / l) * 0.07;
      const cy = hd[1] + ((hd[1] - nk[1]) / l) * 0.07;
      const cz = hd[2] + ((hd[2] - nk[2]) / l) * 0.07;
      _camX.setFromMatrixColumn(camera.matrixWorld, 0);
      _camY.setFromMatrixColumn(camera.matrixWorld, 1);
      const r = 0.1;
      for (let i = 0; i < HEAD_SEGS; i++) {
        const t0 = (i / HEAD_SEGS) * Math.PI * 2;
        const t1 = ((i + 1) / HEAD_SEGS) * Math.PI * 2;
        const c0 = Math.cos(t0) * r, s0 = Math.sin(t0) * r, c1 = Math.cos(t1) * r, s1 = Math.sin(t1) * r;
        seg(
          cx + _camX.x * c0 + _camY.x * s0,
          cy + _camX.y * c0 + _camY.y * s0,
          cz + _camX.z * c0 + _camY.z * s0,
          cx + _camX.x * c1 + _camY.x * s1,
          cy + _camX.y * c1 + _camY.y * s1,
          cz + _camX.z * c1 + _camY.z * s1
        );
      }
    } else {
      for (let i = 0; i < HEAD_SEGS; i++) seg(0, -10, 0, 0, -10, 0);
    }
    start.data.needsUpdate = true;
    dist.data.needsUpdate = true;
  });

  return <primitive object={line} />;
}

// ── Event markers ───────────────────────────────────────────────────────────

export type MarkerKey = Extract<EventKey, "bfc" | "ffc" | "br">;
export const MARKER_KEYS: MarkerKey[] = ["bfc", "ffc", "br"];

export interface EventMarker {
  key: MarkerKey;
  frame: number;
  /** Ground point (feet) or the hand (release). */
  pos: [number, number, number];
}

/** Back foot at back-foot landing, front foot at front-foot landing, bowling hand at release. */
export function computeEventMarkers(telemetry: TelemetryV2, arm: BowlingArm, events: PitchEventFrames): EventMarker[] {
  const J3 = telemetry.joints3d_world_m ?? [];
  const s = sides(arm);
  const idx = (n: string) => J[n as JointName];
  const out: EventMarker[] = [];
  const foot = (key: MarkerKey, side: string) => {
    const f = events[key];
    if (f == null || !Number.isFinite(f)) return;
    const P = J3[Math.round(f)];
    const a = P?.[idx(`${side}ank`)];
    const t = P?.[idx(`${side}toe`)];
    if (finite3(a) && finite3(t)) out.push({ key, frame: Math.round(f), pos: [(a[0] + t[0]) / 2, 0, (a[2] + t[2]) / 2] });
  };
  foot("bfc", s.back);
  foot("ffc", s.front);
  const br = events.br;
  if (br != null && Number.isFinite(br)) {
    const P = J3[Math.round(br)];
    const h = finite3(P?.[idx(`${s.bowl}han`)]) ? P[idx(`${s.bowl}han`)] : P?.[idx(`${s.bowl}wri`)];
    if (finite3(h)) out.push({ key: "br", frame: Math.round(br), pos: [h[0], h[1], h[2]] });
  }
  return out;
}

const _proj = new Vector3();

export function EventMarkers({
  markers,
  tokens,
  frameRef,
  labelRefs,
}: {
  markers: EventMarker[];
  tokens: ThemeTokens;
  frameRef: MutableRefObject<number>;
  labelRefs: MutableRefObject<Partial<Record<MarkerKey, HTMLDivElement | null>>>;
}) {
  const groups = useRef<Array<{ mats: MeshBasicMaterial[] } | null>>([]);
  const size = useThree((s) => s.size);
  const ink = useMemo(() => new Color(tokens.ink2), [tokens]);

  useFrame(({ camera }) => {
    const f = frameRef.current;
    markers.forEach((m, i) => {
      const past = f >= m.frame;
      const g = groups.current[i];
      if (g) for (const mat of g.mats) mat.opacity = (past ? 0.9 : 0.35) * (mat.userData.base ?? 1);
      const el = labelRefs.current[m.key];
      if (!el) return;
      _proj.set(m.pos[0], m.key === "br" ? m.pos[1] + 0.09 : 0.02, m.pos[2]).project(camera);
      const x = ((_proj.x + 1) / 2) * size.width;
      const y = ((1 - _proj.y) / 2) * size.height;
      // The stamp sits centred above its point; hide it rather than let the pane edge cut it.
      const w = el.offsetWidth, h = el.offsetHeight, pad = 4;
      const inside = x - w / 2 >= pad && x + w / 2 <= size.width - pad && y - 1.3 * h >= pad && y - 0.3 * h <= size.height - pad;
      el.style.visibility = _proj.z > -1 && _proj.z < 1 && inside ? "visible" : "hidden";
      el.style.opacity = past ? "1" : "0.6";
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -130%)`;
    });
  });

  const register = (i: number) => (el: Group | null) => {
    groups.current[i] = el ? { mats: el.children.map((c) => (c as Mesh).material as MeshBasicMaterial) } : null;
  };

  return (
    <group>
      {markers.map((m, i) =>
        m.key === "br" ? (
          <group key={m.key} ref={register(i)} position={m.pos}>
            <mesh raycast={noRaycast}>
              <sphereGeometry args={[0.026, 20, 14]} />
              <meshBasicMaterial color={tokens.data.ball} transparent toneMapped={false} />
            </mesh>
            <mesh position={[0, -m.pos[1] / 2, 0]} raycast={noRaycast}>
              <cylinderGeometry args={[0.003, 0.003, m.pos[1], 6]} />
              <meshBasicMaterial color={ink} transparent depthWrite={false} toneMapped={false} userData={{ base: 0.6 }} />
            </mesh>
            <mesh position={[0, -m.pos[1] + 0.009, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
              <ringGeometry args={[0.06, 0.075, 40]} />
              <meshBasicMaterial color={ink} transparent depthWrite={false} toneMapped={false} />
            </mesh>
          </group>
        ) : (
          <group key={m.key} ref={register(i)} position={[m.pos[0], 0.009, m.pos[2]]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
              <ringGeometry args={[0.12, 0.14, 48]} />
              <meshBasicMaterial color={ink} transparent depthWrite={false} toneMapped={false} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
              <circleGeometry args={[0.03, 24]} />
              <meshBasicMaterial color={ink} transparent depthWrite={false} toneMapped={false} />
            </mesh>
          </group>
        )
      )}
    </group>
  );
}
