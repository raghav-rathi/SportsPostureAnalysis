/**
 * The ground, drawn on paper (spec 3.6): a white floor with a 1 m hairline grid (major line every 5 m),
 * plus a to-scale pitch for calibrated clips (Laws 6 to 8): the strip outlined in a hairline, ink creases,
 * plain grey stumps and bails. Ground colours are unlit so they match the tokens; a shadow catcher sits on
 * top.
 */
import { BufferGeometry, Float32BufferAttribute } from "three";
import type { ThemeTokens } from "../../ui/tokens";
import { noRaycast, useDisposable } from "./util";

// ── Laws 6 to 8 (metres; the same numbers as ui/charts/PitchMap) ────────────
export const PITCH_LEN = 20.12;
const PITCH_HALF_WIDTH = 1.525;
const BOWLING_CREASE_HALF = 1.32;
const POPPING = 1.22;
const POPPING_HALF = 1.83;
const RETURN_HALF = 1.32;
const RETURN_BACK = 2.44;
/** Crease lines drawn thin (about 2 cm) so they read as lines, not bars. */
const CREASE_W = 0.02;
const CREASE_OPACITY = 0.7;
const STUMP_H = 0.7112;
/** Wicket 9 in wide: stumps 3.7 cm across, the outer ones centred one radius in from each edge. */
const STUMP_R = 0.0185;
const STUMP_Z = 0.2286 / 2 - STUMP_R;
const BAIL_LEN = 0.1095;
const BAIL_R = 0.0085;
/** Prepared strip beyond each bowling crease. */
const STRIP_OVERRUN = 3.2;

/** Hairline outline of the prepared strip. */
function stripOutline(): BufferGeometry {
  const x0 = -STRIP_OVERRUN, x1 = PITCH_LEN + STRIP_OVERRUN, z = PITCH_HALF_WIDTH;
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute([x0, 0, -z, x1, 0, -z, x1, 0, -z, x1, 0, z, x1, 0, z, x0, 0, z, x0, 0, z, x0, 0, -z], 3));
  return g;
}

const Strip = ({ x0, x1, z0, z1, color, y }: { x0: number; x1: number; z0: number; z1: number; color: string; y: number }) => (
  <mesh position={[(x0 + x1) / 2, y, (z0 + z1) / 2]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
    <planeGeometry args={[Math.abs(x1 - x0), Math.abs(z1 - z0)]} />
    <meshBasicMaterial color={color} transparent opacity={CREASE_OPACITY} depthWrite={false} toneMapped={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
  </mesh>
);

/** Law 7: bowling crease through the stumps, popping crease 1.22 m in front, return creases 1.32 m either side. */
function Creases({ end, color }: { end: "bowler" | "striker"; color: string }) {
  const s = end === "bowler" ? 1 : -1;
  const xb = end === "bowler" ? 0 : PITCH_LEN;
  const xp = xb + s * POPPING;
  const xr = xp - s * RETURN_BACK;
  const h = CREASE_W / 2;
  const y = 0.004;
  return (
    <group>
      <Strip x0={xb - h} x1={xb + h} z0={-BOWLING_CREASE_HALF} z1={BOWLING_CREASE_HALF} color={color} y={y} />
      <Strip x0={xp - h} x1={xp + h} z0={-POPPING_HALF} z1={POPPING_HALF} color={color} y={y} />
      {[-RETURN_HALF, RETURN_HALF].map((z) => (
        <Strip key={z} x0={Math.min(xr, xp)} x1={Math.max(xr, xp)} z0={z - h} z1={z + h} color={color} y={y} />
      ))}
    </group>
  );
}

/** Law 8: three stumps 28 in high, 9 in across, two bails on top. */
function Wicket({ x, tokens }: { x: number; tokens: ThemeTokens }) {
  return (
    <group position={[x, 0, 0]}>
      {[-STUMP_Z, 0, STUMP_Z].map((z) => (
        <mesh key={z} position={[0, STUMP_H / 2, z]} raycast={noRaycast}>
          <cylinderGeometry args={[STUMP_R, STUMP_R, STUMP_H, 20]} />
          <meshStandardMaterial color={tokens.stage3d.stump} roughness={0.8} />
        </mesh>
      ))}
      {[-STUMP_Z / 2, STUMP_Z / 2].map((z) => (
        <mesh key={`b${z}`} position={[0, STUMP_H + BAIL_R, z]} rotation={[Math.PI / 2, 0, 0]} raycast={noRaycast}>
          <capsuleGeometry args={[BAIL_R, BAIL_LEN - 2 * BAIL_R, 4, 12]} />
          <meshStandardMaterial color={tokens.stage3d.bail} roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

/** 1 m grid lines (major every 5 m) over a square of `size` metres centred on `cx, cz`. */
function gridGeometry(cx: number, cz: number, size: number, major: boolean): BufferGeometry {
  const half = Math.floor(size / 2);
  const pts: number[] = [];
  for (let i = -half; i <= half; i++) {
    const isMajor = i % 5 === 0;
    if (isMajor !== major) continue;
    const x = Math.round(cx) + i;
    const z = Math.round(cz) + i;
    pts.push(x, 0, Math.round(cz) - half, x, 0, Math.round(cz) + half);
    pts.push(Math.round(cx) - half, 0, z, Math.round(cx) + half, 0, z);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pts, 3));
  return g;
}

export interface GroundProps {
  tokens: ThemeTokens;
  calibrated: boolean;
  /** Bowler focus (pelvis at front-foot landing), for the studio floor and shadow catcher. */
  focus: [number, number];
  shadowOpacity: number;
}

export function Ground({ tokens, calibrated, focus, shadowOpacity }: GroundProps) {
  const [fx, fz] = focus;
  // Calibrated clips centre the grid on the pitch so it covers both wickets.
  const [gx, gz] = calibrated ? [PITCH_LEN / 2, 0] : [fx, fz];
  const gridMinor = useDisposable(() => gridGeometry(gx, gz, 50, false), [gx, gz]);
  const gridMajor = useDisposable(() => gridGeometry(gx, gz, 50, true), [gx, gz]);
  const outline = useDisposable(stripOutline, []);
  const s = tokens.stage3d;

  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[gx, -0.004, gz]} raycast={noRaycast}>
        <planeGeometry args={[400, 400]} />
        <meshBasicMaterial color={s.floor} toneMapped={false} />
      </mesh>
      <lineSegments geometry={gridMinor} position={[0, 0.001, 0]} raycast={noRaycast}>
        <lineBasicMaterial color={s.gridMinor} toneMapped={false} />
      </lineSegments>
      <lineSegments geometry={gridMajor} position={[0, 0.0015, 0]} raycast={noRaycast}>
        <lineBasicMaterial color={s.gridMajor} toneMapped={false} />
      </lineSegments>
      {calibrated ? (
        <>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[PITCH_LEN / 2, 0.002, 0]} raycast={noRaycast}>
            <planeGeometry args={[PITCH_LEN + 2 * STRIP_OVERRUN, PITCH_HALF_WIDTH * 2]} />
            <meshBasicMaterial color={s.turf} toneMapped={false} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
          </mesh>
          <lineSegments geometry={outline} position={[0, 0.003, 0]} raycast={noRaycast}>
            <lineBasicMaterial color={s.gridMajor} toneMapped={false} />
          </lineSegments>
          <Creases end="bowler" color={s.crease} />
          <Creases end="striker" color={s.crease} />
          <Wicket x={0} tokens={tokens} />
          <Wicket x={PITCH_LEN} tokens={tokens} />
        </>
      ) : null}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[fx, 0.006, fz]} receiveShadow raycast={noRaycast}>
        <planeGeometry args={[40, 40]} />
        <shadowMaterial color={s.shadow} transparent opacity={shadowOpacity} depthWrite={false} />
      </mesh>
    </group>
  );
}
