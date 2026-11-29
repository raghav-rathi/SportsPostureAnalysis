/**
 * The studio mannequin (spec 8.3): smooth lathe-profile limbs with ball joints, a shaped torso (chest,
 * abdomen, pelvis), head and neck, simple hands and feet, and thin accent bands at the joints.
 *
 * Imperative three.js so a pose update is a few matrix writes, not a React render. Geometries are shared
 * between rigs through `BodyGeometries`; materials are assigned per slot by the owner (`applyMaterials`).
 */
import {
  type BufferGeometry,
  Group,
  LatheGeometry,
  type Material,
  Matrix4,
  Mesh,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import type { BowlingArm } from "../../lib/types";
import { type DiffSegment, J, type JointName, type Pose, clamp, finite3, sides } from "./skeleton";

/** A material slot: a body segment (diff heat), the bowling hand, or an accent colour. */
export type AccentKey = "legs" | "trunk" | "arm" | "wrist" | "lead";
export type BodySlot = DiffSegment | "bowling_hand" | `accent_${AccentKey}`;

// ── Profiles ────────────────────────────────────────────────────────────────

/** Open limb profile along +Y from 0 to 1 with radii in metres and a soft muscle bulge. */
function limbProfile(r0: number, r1: number, bulge: number, peak: number, width: number, rows = 16): Vector2[] {
  const pts: Vector2[] = [];
  for (let i = 0; i <= rows; i++) {
    const y = i / rows;
    const g = (y - peak) / width;
    pts.push(new Vector2(r0 + (r1 - r0) * y + bulge * Math.exp(-g * g), y));
  }
  return pts;
}

/** Closed profile on y in [-1, 1] (for torso blocks; scale = half extents). */
function closedProfile(fn: (y: number) => number, rows = 28): Vector2[] {
  const pts: Vector2[] = [];
  for (let i = 0; i <= rows; i++) {
    // Cosine spacing keeps the poles smooth.
    const y = -Math.cos((i / rows) * Math.PI);
    pts.push(new Vector2(Math.max(0, fn(y)), y));
  }
  pts[0].x = 0;
  pts[rows].x = 0;
  return pts;
}

/** Closed profile on y in [0, 1] (hands and feet; scale.y = length). */
function closedUnitProfile(fn: (y: number) => number, rows = 20): Vector2[] {
  return closedProfile((y) => fn((y + 1) / 2), rows).map((p) => new Vector2(p.x, (p.y + 1) / 2));
}

const LIMB_KEYS = ["thigh", "shank", "upperArm", "forearm", "neck"] as const;
type LimbKey = (typeof LIMB_KEYS)[number];

/** Shared geometries for every mannequin in a scene. Dispose once, when the scene unmounts. */
export class BodyGeometries {
  readonly limb: Record<LimbKey, BufferGeometry>;
  readonly ball: BufferGeometry;
  readonly ring: BufferGeometry;
  readonly chest: BufferGeometry;
  readonly abdomen: BufferGeometry;
  readonly pelvis: BufferGeometry;
  readonly cranium: BufferGeometry;
  readonly hand: BufferGeometry;
  readonly foot: BufferGeometry;

  constructor(radial = 28) {
    this.limb = {
      thigh: new LatheGeometry(limbProfile(0.078, 0.052, 0.01, 0.22, 0.3), radial),
      shank: new LatheGeometry(limbProfile(0.05, 0.033, 0.011, 0.28, 0.2), radial),
      upperArm: new LatheGeometry(limbProfile(0.047, 0.037, 0.006, 0.32, 0.25), radial),
      forearm: new LatheGeometry(limbProfile(0.039, 0.026, 0.006, 0.22, 0.22), radial),
      neck: new LatheGeometry(limbProfile(0.05, 0.044, 0, 0.5, 1), radial),
    };
    this.ball = new SphereGeometry(1, radial, Math.round(radial * 0.7));
    this.ring = new TorusGeometry(1, 0.08, 8, 48);
    this.chest = new LatheGeometry(closedProfile((y) => Math.pow(1 - y * y, 0.3) * (0.84 + 0.16 * y)), radial + 4);
    this.abdomen = new LatheGeometry(closedProfile((y) => Math.pow(1 - y * y, 0.32)), radial);
    this.pelvis = new LatheGeometry(closedProfile((y) => Math.pow(1 - y * y, 0.34) * (1 - 0.12 * y)), radial);
    this.cranium = new SphereGeometry(1, radial + 4, Math.round(radial * 0.8));
    this.hand = new LatheGeometry(
      closedUnitProfile((y) => Math.sqrt(Math.max(0, 1 - Math.pow(2 * y - 1, 4))) * (1 - 0.15 * y)),
      Math.max(12, radial - 8)
    );
    this.foot = new LatheGeometry(
      closedUnitProfile((y) => Math.pow(Math.sin(Math.PI * y), 0.6) * (1.05 - 0.2 * y)),
      Math.max(12, radial - 8)
    );
  }

  dispose() {
    for (const k of LIMB_KEYS) this.limb[k].dispose();
    this.ball.dispose();
    this.ring.dispose();
    this.chest.dispose();
    this.abdomen.dispose();
    this.pelvis.dispose();
    this.cranium.dispose();
    this.hand.dispose();
    this.foot.dispose();
  }
}

// ── Scratch math (render loop is single-threaded) ───────────────────────────

const UP = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);
const _a = new Vector3();
const _b = new Vector3();
const _d = new Vector3();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _m = new Matrix4();

/** Orient so local +Y = `up`, local +X = `rightHint` (orthonormalised), local +Z = right x up (backward). */
function orientBasis(obj: { quaternion: Quaternion }, up: Vector3, rightHint: Vector3) {
  _y.copy(up);
  if (_y.lengthSq() < 1e-10) _y.set(0, 1, 0);
  _y.normalize();
  _x.copy(rightHint).addScaledVector(_y, -rightHint.dot(_y));
  if (_x.lengthSq() < 1e-8) {
    _x.set(1, 0, 0).addScaledVector(_y, -_y.x);
    if (_x.lengthSq() < 1e-8) _x.set(0, 0, 1);
  }
  _x.normalize();
  _z.crossVectors(_x, _y).normalize();
  _m.makeBasis(_x, _y, _z);
  obj.quaternion.setFromRotationMatrix(_m);
}

/** A limb from joint a to joint b: origin at a, +Y along the bone, Y scaled to its length. */
function placeLimb(mesh: Mesh, a: number[] | undefined, b: number[] | undefined): boolean {
  if (!finite3(a) || !finite3(b)) return (mesh.visible = false);
  _a.set(a[0], a[1], a[2]);
  _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _d.length();
  if (len < 1e-4) return (mesh.visible = false);
  mesh.visible = true;
  mesh.position.copy(_a);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(UP, _d.divideScalar(len));
  return true;
}

// ── Rig ─────────────────────────────────────────────────────────────────────

interface Part {
  mesh: Mesh;
  slot: BodySlot;
  accent: boolean;
}

interface LimbSpec {
  key: LimbKey;
  a: number;
  b: number;
  slot: BodySlot;
}

interface BallSpec {
  j: number;
  r: number;
  slot: BodySlot;
  /** Accent band colour and the bone the band wraps (ring axis). */
  accent: AccentKey | null;
  axis: [number, number];
}

export class MannequinRig {
  readonly group = new Group();
  private parts: Part[] = [];
  private limbs: Array<{ mesh: Mesh; spec: LimbSpec }> = [];
  private balls: Array<{ mesh: Mesh; spec: BallSpec }> = [];
  private rings: Array<{ mesh: Mesh; spec: BallSpec }> = [];
  private neckRing: Mesh;
  private pelvis: Mesh;
  private abdomen: Mesh;
  private chest: Mesh;
  private head = new Group();
  private hands: Array<{ group: Group; mesh: Mesh; wri: number; han: number; elb: number }> = [];
  private feet: Array<{ mesh: Mesh; ank: number; toe: number }> = [];
  private lastPose: Pose | null = null;

  constructor(geo: BodyGeometries, arm: BowlingArm, castShadow: boolean) {
    const s = sides(arm);
    const j = (n: string) => J[n as JointName];
    const add = (mesh: Mesh, slot: BodySlot, accent = false) => {
      mesh.castShadow = castShadow && !accent;
      mesh.receiveShadow = false;
      mesh.raycast = () => undefined;
      this.parts.push({ mesh, slot, accent });
      return mesh;
    };

    const limbSpecs: LimbSpec[] = [];
    const ballSpecs: BallSpec[] = [];
    for (const side of ["l", "r"] as const) {
      const leg = side === s.front ? "front" : "back";
      const isBowl = side === s.bowl;
      const armSeg = isBowl ? "bowling" : "lead";
      limbSpecs.push(
        { key: "thigh", a: j(`${side}hip`), b: j(`${side}kne`), slot: `${leg}_thigh` },
        { key: "shank", a: j(`${side}kne`), b: j(`${side}ank`), slot: `${leg}_shank` },
        { key: "upperArm", a: j(`${side}sho`), b: j(`${side}elb`), slot: `${armSeg}_upper_arm` },
        { key: "forearm", a: j(`${side}elb`), b: j(`${side}wri`), slot: `${armSeg}_forearm` }
      );
      ballSpecs.push(
        { j: j(`${side}hip`), r: 0.07, slot: `${leg}_thigh`, accent: null, axis: [j(`${side}hip`), j(`${side}kne`)] },
        { j: j(`${side}kne`), r: 0.052, slot: `${leg}_thigh`, accent: "legs", axis: [j(`${side}kne`), j(`${side}ank`)] },
        { j: j(`${side}ank`), r: 0.035, slot: `${leg}_shank`, accent: "legs", axis: [j(`${side}kne`), j(`${side}ank`)] },
        {
          j: j(`${side}sho`),
          r: 0.055,
          slot: `${armSeg}_upper_arm`,
          accent: isBowl ? "arm" : "lead",
          axis: [j(`${side}sho`), j(`${side}elb`)],
        },
        {
          j: j(`${side}elb`),
          r: 0.04,
          slot: `${armSeg}_upper_arm`,
          accent: isBowl ? "arm" : "lead",
          axis: [j(`${side}elb`), j(`${side}wri`)],
        },
        {
          j: j(`${side}wri`),
          r: 0.028,
          slot: isBowl ? "bowling_forearm" : "lead_forearm",
          accent: isBowl ? "wrist" : "lead",
          axis: [j(`${side}elb`), j(`${side}wri`)],
        }
      );
    }
    limbSpecs.push({ key: "neck", a: J.neck, b: J.head, slot: "head" });

    for (const spec of limbSpecs) this.limbs.push({ mesh: add(new Mesh(geo.limb[spec.key]), spec.slot), spec });
    for (const spec of ballSpecs) {
      this.balls.push({ mesh: add(new Mesh(geo.ball), spec.slot), spec });
      if (spec.accent) this.rings.push({ mesh: add(new Mesh(geo.ring), `accent_${spec.accent}`, true), spec });
    }
    this.neckRing = add(new Mesh(geo.ring), "accent_trunk", true);

    this.pelvis = add(new Mesh(geo.pelvis), "pelvis");
    this.abdomen = add(new Mesh(geo.abdomen), "trunk");
    this.chest = add(new Mesh(geo.chest), "trunk");

    const cranium = add(new Mesh(geo.cranium), "head");
    cranium.scale.set(0.084, 0.106, 0.098);
    const jaw = add(new Mesh(geo.cranium), "head");
    jaw.position.set(0, -0.045, -0.04);
    jaw.scale.set(0.06, 0.062, 0.075);
    this.head.add(cranium, jaw);

    for (const side of ["l", "r"] as const) {
      const isBowl = side === s.bowl;
      const group = new Group();
      const mesh = add(new Mesh(geo.hand), isBowl ? "bowling_hand" : "lead_forearm");
      group.add(mesh);
      this.hands.push({ group, mesh, wri: j(`${side}wri`), han: j(`${side}han`), elb: j(`${side}elb`) });
      const leg = side === s.front ? "front" : "back";
      this.feet.push({ mesh: add(new Mesh(geo.foot), `${leg}_shank`), ank: j(`${side}ank`), toe: j(`${side}toe`) });
    }

    for (const p of this.parts) {
      if (p.mesh.parent == null) this.group.add(p.mesh);
    }
    this.group.add(this.head);
    for (const h of this.hands) this.group.add(h.group);
  }

  /** Assigns a material per slot; `null` hides the part (accents on a ghost or strobe pose). */
  applyMaterials(materialFor: (slot: BodySlot, accent: boolean) => Material | null) {
    for (const p of this.parts) {
      const m = materialFor(p.slot, p.accent);
      if (m) {
        p.mesh.material = m;
        p.mesh.userData.hidden = false;
      } else {
        p.mesh.userData.hidden = true;
        p.mesh.visible = false;
      }
    }
    this.lastPose = null;
  }

  setCastShadow(on: boolean) {
    for (const p of this.parts) p.mesh.castShadow = on && !p.accent;
  }

  /** Places every part for a (24, 3) pose. Returns false (and hides the body) when the pose is missing. */
  update(P: Pose | null): boolean {
    if (!P || P.length < 24) {
      this.group.visible = false;
      this.lastPose = null;
      return false;
    }
    this.group.visible = true;
    if (P === this.lastPose) return true;
    this.lastPose = P;
    const hidden = (m: Mesh) => m.userData.hidden === true;

    for (const { mesh, spec } of this.limbs) {
      placeLimb(mesh, P[spec.a], P[spec.b]);
      if (hidden(mesh)) mesh.visible = false;
    }
    for (const { mesh, spec } of this.balls) {
      const p = P[spec.j];
      mesh.visible = finite3(p) && !hidden(mesh);
      if (!mesh.visible) continue;
      mesh.position.set(p[0], p[1], p[2]);
      mesh.scale.setScalar(spec.r);
    }
    for (const { mesh, spec } of this.rings) {
      const p = P[spec.j];
      const a = P[spec.axis[0]];
      const b = P[spec.axis[1]];
      mesh.visible = !hidden(mesh) && finite3(p) && finite3(a) && finite3(b);
      if (!mesh.visible) continue;
      _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (_d.lengthSq() < 1e-8) {
        mesh.visible = false;
        continue;
      }
      mesh.position.set(p[0], p[1], p[2]);
      mesh.quaternion.setFromUnitVectors(Z_AXIS, _d.normalize());
      mesh.scale.setScalar(spec.r * 1.05);
    }

    const pel = P[J.pelv], lh = P[J.lhip], rh = P[J.rhip], s1 = P[J.spi1], s2 = P[J.spi2], s3 = P[J.spi3];
    const nk = P[J.neck], hd = P[J.head], ls = P[J.lsho], rs = P[J.rsho];
    const torsoOk = [pel, lh, rh, s1, s2, s3, nk, hd, ls, rs].every(finite3);
    for (const m of [this.pelvis, this.abdomen, this.chest, this.neckRing]) m.visible = torsoOk && !hidden(m);
    this.head.visible = torsoOk;
    if (torsoOk) {
      // Pelvis: centred between the hips, up the lower spine, right along the hip axis.
      const hipW = Math.hypot(rh[0] - lh[0], rh[1] - lh[1], rh[2] - lh[2]);
      this.pelvis.position.set((pel[0] + lh[0] + rh[0]) / 3, (pel[1] + lh[1] + rh[1]) / 3 + 0.03, (pel[2] + lh[2] + rh[2]) / 3);
      orientBasis(this.pelvis, _a.set(s1[0] - pel[0], s1[1] - pel[1], s1[2] - pel[2]), _b.set(rh[0] - lh[0], rh[1] - lh[1], rh[2] - lh[2]));
      this.pelvis.scale.set(clamp(hipW * 0.5 + 0.075, 0.14, 0.22), 0.12, 0.105);

      // Abdomen: between pelvis and mid spine, blending hip and shoulder axes (so trunk twist reads).
      const lenA = Math.hypot(s2[0] - pel[0], s2[1] - pel[1], s2[2] - pel[2]);
      this.abdomen.position.set(pel[0] + (s2[0] - pel[0]) * 0.58, pel[1] + (s2[1] - pel[1]) * 0.58, pel[2] + (s2[2] - pel[2]) * 0.58);
      _b.set(rh[0] - lh[0] + rs[0] - ls[0], rh[1] - lh[1] + rs[1] - ls[1], rh[2] - lh[2] + rs[2] - ls[2]);
      orientBasis(this.abdomen, _a.set(s2[0] - pel[0], s2[1] - pel[1], s2[2] - pel[2]), _b);
      this.abdomen.scale.set(0.122, clamp(lenA * 0.72, 0.1, 0.21), 0.094);

      // Chest: ribcage up the upper spine, right along the shoulder axis, wider at the top.
      const shW = Math.hypot(rs[0] - ls[0], rs[1] - ls[1], rs[2] - ls[2]);
      const lenC = Math.hypot(nk[0] - s2[0], nk[1] - s2[1], nk[2] - s2[2]);
      this.chest.position.set(s2[0] + (nk[0] - s2[0]) * 0.34, s2[1] + (nk[1] - s2[1]) * 0.34, s2[2] + (nk[2] - s2[2]) * 0.34);
      orientBasis(this.chest, _a.set(nk[0] - s1[0], nk[1] - s1[1], nk[2] - s1[2]), _b.set(rs[0] - ls[0], rs[1] - ls[1], rs[2] - ls[2]));
      this.chest.scale.set(clamp(shW * 0.44, 0.125, 0.2), clamp(lenC * 0.72, 0.14, 0.27), 0.11);

      // Neck band.
      _d.set(hd[0] - nk[0], hd[1] - nk[1], hd[2] - nk[2]);
      if (_d.lengthSq() > 1e-8) {
        this.neckRing.position.set(nk[0] + _d.x * 0.25, nk[1] + _d.y * 0.25, nk[2] + _d.z * 0.25);
        this.neckRing.quaternion.setFromUnitVectors(Z_AXIS, _d.normalize());
        this.neckRing.scale.setScalar(0.05);
      }

      // Head: up blends neck-to-head with the upper spine for stability; faces right x up.
      _a.set(
        0.65 * (hd[0] - nk[0]) + 0.35 * (nk[0] - s2[0]),
        0.65 * (hd[1] - nk[1]) + 0.35 * (nk[1] - s2[1]),
        0.65 * (hd[2] - nk[2]) + 0.35 * (nk[2] - s2[2])
      );
      if (_a.lengthSq() < 1e-10) _a.set(0, 1, 0);
      _a.normalize();
      this.head.position.set(hd[0] + _a.x * 0.06, hd[1] + _a.y * 0.06, hd[2] + _a.z * 0.06);
      orientBasis(this.head, _a, _b.set(rs[0] - ls[0], rs[1] - ls[1], rs[2] - ls[2]));
    }

    for (const h of this.hands) {
      const w = P[h.wri];
      const k = P[h.han];
      const e = P[h.elb];
      const ok = finite3(w) && finite3(k) && finite3(e) && !hidden(h.mesh);
      h.group.visible = ok;
      if (!ok) continue;
      _a.set(k[0] - w[0], k[1] - w[1], k[2] - w[2]);
      const len = clamp(_a.length() * 1.9, 0.15, 0.2);
      // Palm plane: the hand direction and the forearm's bend direction.
      _b.set(w[0] - e[0], w[1] - e[1], w[2] - e[2]).cross(_a);
      if (_b.lengthSq() < 1e-8) _b.set(rs[0] - ls[0], rs[1] - ls[1], rs[2] - ls[2]);
      h.group.position.set(w[0], w[1], w[2]);
      orientBasis(h.group, _a, _b);
      h.mesh.scale.set(0.042, len, 0.022);
    }

    for (const f of this.feet) {
      const a = P[f.ank];
      const t = P[f.toe];
      const ok = finite3(a) && finite3(t) && !hidden(f.mesh);
      f.mesh.visible = ok;
      if (!ok) continue;
      _d.set(t[0] - a[0], 0, t[2] - a[2]);
      if (_d.lengthSq() < 1e-8) _d.set(1, 0, 0);
      _d.normalize();
      // Heel behind and below the ankle; tip beyond the toe joint.
      _a.set(a[0] - _d.x * 0.06, Math.max(0.012, a[1] - 0.055), a[2] - _d.z * 0.06);
      _b.set(t[0] + _d.x * 0.045, Math.max(0.012, t[1] - 0.012), t[2] + _d.z * 0.045);
      _y.subVectors(_b, _a);
      const len = _y.length();
      if (len < 1e-3) {
        f.mesh.visible = false;
        continue;
      }
      f.mesh.position.copy(_a);
      _x.crossVectors(_y, UP);
      orientBasis(f.mesh, _y, _x);
      f.mesh.scale.set(0.048, len, 0.04);
    }
    return true;
  }

  dispose() {
    this.group.removeFromParent();
    this.group.clear();
  }
}
