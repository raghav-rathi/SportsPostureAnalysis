/**
 * Overlays that follow the playhead: 3D trails (wrist, head, centre of mass) revealed up to the current
 * frame, 1-sigma joint uncertainty spheres, contact shadows under the feet, and event markers.
 */
import { type MutableRefObject, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  Curve,
  type Mesh,
  type MeshBasicMaterial,
  TubeGeometry,
  Vector3,
} from "three";
import type { BowlingArm, TelemetryV2, TrailJoint } from "../../lib/types";
import type { ThemeTokens } from "../../ui/tokens";
import { J, type JointName, type Pose, SMPL24_JOINTS, clamp, finite3, sides } from "./skeleton";
import { noRaycast, useDisposable } from "./util";

// ── Trails ──────────────────────────────────────────────────────────────────

/** Catmull-Rom parameterised by point index (not arc length) so the reveal maps exactly to frames. */
class IndexCurve extends Curve<Vector3> {
  private c: CatmullRomCurve3;
  constructor(points: Vector3[]) {
    super();
    this.c = new CatmullRomCurve3(points, false, "centripetal", 0.2);
  }
  getPoint(t: number, target: Vector3 = new Vector3()): Vector3 {
    return this.c.getPoint(t, target);
  }
  getPointAt(u: number, target?: Vector3): Vector3 {
    return this.getPoint(u, target);
  }
  getTangentAt(u: number, target?: Vector3): Vector3 {
    return this.getTangent(u, target);
  }
}

interface TrailSeries {
  frames: number[];
  points: Vector3[];
}

const SUB = 6;
const RADIAL = 8;

/** Trail points from the precomputed telemetry trails, else from the joint series; longest jump-free run. */
export function buildTrail(telemetry: TelemetryV2, key: TrailJoint, jointIdx: number | null): TrailSeries | null {
  const out: TrailSeries = { frames: [], points: [] };
  const t3 = telemetry.trails?.["3d_m"]?.[key];
  const fi = telemetry.trails?.frame_indices;
  if (t3 && fi && t3.length === fi.length && t3.length >= 2) {
    for (let i = 0; i < t3.length; i++) {
      const p = t3[i];
      if (p && finite3(p)) {
        out.frames.push(fi[i]);
        out.points.push(new Vector3(p[0], p[1], p[2]));
      }
    }
  } else if (key === "com") {
    const com = telemetry.com_world_m;
    if (!com) return null;
    com.forEach((p, i) => {
      if (finite3(p)) {
        out.frames.push(i);
        out.points.push(new Vector3(p[0], p[1], p[2]));
      }
    });
  } else if (jointIdx != null) {
    telemetry.joints3d_world_m.forEach((P, i) => {
      const p = P?.[jointIdx];
      if (finite3(p)) {
        out.frames.push(i);
        out.points.push(new Vector3(p[0], p[1], p[2]));
      }
    });
  }
  if (out.points.length < 2) return null;
  // Drop tracking teleports (over 1.5 m in one sample) by keeping the longest continuous run.
  let bestS = 0, bestE = 0, s = 0;
  for (let i = 1; i <= out.points.length; i++) {
    if (i === out.points.length || out.points[i].distanceTo(out.points[i - 1]) > 1.5) {
      if (i - 1 - s > bestE - bestS) {
        bestS = s;
        bestE = i - 1;
      }
      s = i;
    }
  }
  if (bestE - bestS < 1) return null;
  return { frames: out.frames.slice(bestS, bestE + 1), points: out.points.slice(bestS, bestE + 1) };
}

function TrailRibbon({
  series,
  color,
  radius,
  frameRef,
  reveal,
}: {
  series: TrailSeries;
  color: string;
  radius: number;
  frameRef: MutableRefObject<number>;
  reveal: boolean;
}) {
  const full = useDisposable(
    () => new TubeGeometry(new IndexCurve(series.points), (series.points.length - 1) * SUB, radius, RADIAL, false),
    [series, radius]
  );
  const part = useDisposable(() => full.clone(), [full]);
  const revealRef = useRef<Mesh>(null);
  const last = useRef(-1);

  useFrame(() => {
    const m = revealRef.current;
    if (!m) return;
    const f = reveal ? frameRef.current : Number.POSITIVE_INFINITY;
    if (f === last.current && m.geometry === part) return;
    last.current = f;
    const fr = series.frames;
    const n = fr.length;
    let u: number;
    if (f <= fr[0]) u = 0;
    else if (f >= fr[n - 1]) u = 1;
    else {
      let k = 0;
      while (k < n - 2 && fr[k + 1] <= f) k++;
      u = (k + clamp((f - fr[k]) / (fr[k + 1] - fr[k] || 1), 0, 1)) / (n - 1);
    }
    part.setDrawRange(0, Math.floor(u * (n - 1) * SUB) * RADIAL * 6);
  });

  return (
    <group>
      <mesh geometry={full} raycast={noRaycast} renderOrder={1}>
        <meshBasicMaterial color={color} transparent opacity={0.16} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={revealRef} geometry={part} raycast={noRaycast} renderOrder={1}>
        <meshStandardMaterial color={color} roughness={0.4} emissive={color} emissiveIntensity={0.45} />
      </mesh>
    </group>
  );
}

export interface TrailSet {
  wrist: TrailSeries | null;
  head: TrailSeries | null;
  com: TrailSeries | null;
}

export function useTrails(telemetry: TelemetryV2, arm: BowlingArm): TrailSet {
  return useMemo(() => {
    const s = sides(arm);
    const n = telemetry.joints3d_world_m?.length ?? 0;
    return {
      wrist: n > 1 ? buildTrail(telemetry, "bowling_wrist", J[`${s.bowl}wri` as JointName]) : null,
      head: n > 1 ? buildTrail(telemetry, "head", J.head) : null,
      com: n > 1 ? buildTrail(telemetry, "com", null) : null,
    };
  }, [telemetry, arm]);
}

export function TrailLayer({
  trails,
  tokens,
  frameRef,
  reveal,
}: {
  trails: TrailSet;
  tokens: ThemeTokens;
  frameRef: MutableRefObject<number>;
  reveal: boolean;
}) {
  return (
    <group>
      {trails.wrist && <TrailRibbon series={trails.wrist} color={tokens.data.wrist} radius={0.009} frameRef={frameRef} reveal={reveal} />}
      {trails.head && <TrailRibbon series={trails.head} color={tokens.data.head} radius={0.006} frameRef={frameRef} reveal={reveal} />}
      {trails.com && <TrailRibbon series={trails.com} color={tokens.data.com} radius={0.008} frameRef={frameRef} reveal={reveal} />}
    </group>
  );
}

// ── Sigma spheres ───────────────────────────────────────────────────────────

/** Data colour per joint (legs, trunk, bowling arm, bowling wrist, front arm, head). */
export function jointColour(idx: number, arm: BowlingArm, tokens: ThemeTokens): string {
  const s = sides(arm);
  const n = SMPL24_JOINTS[idx];
  if (/^(pelv|[lr](hip|kne|ank|toe))$/.test(n)) return tokens.data.legs;
  if (n === "head") return tokens.data.head;
  if (n === `${s.bowl}wri` || n === `${s.bowl}han`) return tokens.data.wrist;
  if (n === `${s.bowl}elb` || n === `${s.bowl}sho`) return tokens.data.arm;
  if (/(elb|wri|han)$/.test(n) || n === `${s.lead}sho`) return tokens.data.lead;
  return tokens.data.trunk;
}

export function SigmaSpheres({
  getPose,
  getSigma,
  arm,
  tokens,
}: {
  getPose: () => Pose | null;
  getSigma: () => ArrayLike<number> | null;
  arm: BowlingArm;
  tokens: ThemeTokens;
}) {
  const refs = useRef<Array<Mesh | null>>([]);
  const colours = useMemo(() => Array.from({ length: 24 }, (_, i) => jointColour(i, arm, tokens)), [arm, tokens]);
  useFrame(() => {
    const P = getPose();
    const S = getSigma();
    for (let i = 0; i < 24; i++) {
      const m = refs.current[i];
      if (!m) continue;
      const p = P?.[i];
      const s = S?.[i];
      if (!finite3(p) || s == null || !Number.isFinite(s) || s <= 0) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.position.set(p[0], p[1], p[2]);
      m.scale.setScalar(clamp(s, 0.01, 0.35));
    }
  });
  return (
    <group>
      {colours.map((c, i) => (
        <mesh
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          raycast={noRaycast}
          renderOrder={3}
        >
          <sphereGeometry args={[1, 20, 14]} />
          <meshBasicMaterial color={c} transparent opacity={0.2} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

// ── Contact shadows ─────────────────────────────────────────────────────────

function contactTexture(shadow: string): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const col = new Color(shadow);
  const rgb = `${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)}`;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, `rgba(${rgb},0.6)`);
  grd.addColorStop(0.45, `rgba(${rgb},0.3)`);
  grd.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

/** Soft contact discs under each foot and the body: they fade as the foot leaves the ground. */
export function ContactShadows({ getPose, tokens }: { getPose: () => Pose | null; tokens: ThemeTokens }) {
  const tex = useDisposable(() => contactTexture(tokens.stage3d.shadow), [tokens.stage3d.shadow]);
  const refs = useRef<Array<Mesh | null>>([]);
  const strength = tokens.dark ? 1 : 0.7;
  useFrame(() => {
    const P = getPose();
    const put = (m: Mesh | null | undefined, a: number[] | undefined, b: number[] | undefined, size: number, maxOp: number) => {
      if (!m) return;
      if (!P || !finite3(a) || !finite3(b)) {
        m.visible = false;
        return;
      }
      const h = Math.max(0, Math.min(a[1], b[1]));
      m.visible = true;
      m.position.set((a[0] + b[0]) / 2, 0.008, (a[2] + b[2]) / 2);
      const s = size * (1 + h * 0.8);
      m.scale.set(s, s * 0.7, 1);
      (m.material as MeshBasicMaterial).opacity = strength * maxOp * clamp(1 - h / 0.45, 0, 1);
    };
    put(refs.current[0], P?.[J.lank], P?.[J.ltoe], 0.36, 0.7);
    put(refs.current[1], P?.[J.rank], P?.[J.rtoe], 0.36, 0.7);
    put(refs.current[2], P?.[J.lank], P?.[J.rank], 1.0, 0.45);
  });
  return (
    <group>
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={noRaycast}
          renderOrder={0}
        >
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}
