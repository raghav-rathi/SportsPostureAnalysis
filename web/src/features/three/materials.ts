/**
 * Materials for the mannequin, its ghost and strobe poses (spec 3.6): matte neutral grey, the bowling arm
 * in green, a translucent grey ghost. Colours come only from the token set.
 */
import { Color, type Material, MeshPhysicalMaterial, MeshStandardMaterial } from "three";
import type { ThemeTokens } from "../../ui/tokens";
import type { AccentKey, BodySlot } from "./body";
import { DIFF_SEGMENTS, type DiffSegment, heatValue } from "./skeleton";
import type { DiffHeat } from "./types";

/** Degrees beyond the noise floor at which the heat colour saturates. */
export const HEAT_SATURATION_DEG = 25;

const ACCENT_KEYS: AccentKey[] = ["legs", "trunk", "arm", "wrist", "lead"];
const BOWLING_ARM: Partial<Record<DiffSegment, true>> = { bowling_upper_arm: true, bowling_forearm: true };

/** Heat colour for a delta already beyond noise: an ink ramp, `excess` degrees past the noise floor. */
export function heatMix(tokens: ThemeTokens, excess: number, out = new Color()): Color {
  const t = Math.min(1, Math.max(0, excess / HEAT_SATURATION_DEG));
  return out.set(tokens.stage3d.heatLow).lerp(new Color(tokens.stage3d.heatHigh), t);
}

function matteBody(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    roughness: 0.72,
    metalness: 0,
    sheen: 0.4,
    sheenRoughness: 0.8,
    clearcoat: 0,
  });
}

/** Solid mannequin materials, one per slot so the difference heat can colour each segment. */
export class BodyMaterials {
  private seg = new Map<DiffSegment, MeshPhysicalMaterial>();
  private hand = matteBody();
  private accent = new Map<AccentKey, MeshStandardMaterial>();

  constructor() {
    for (const s of DIFF_SEGMENTS) this.seg.set(s, matteBody());
    for (const a of ACCENT_KEYS) this.accent.set(a, new MeshStandardMaterial({ roughness: 0.6, metalness: 0 }));
  }

  /**
   * Applies theme colours. `heat` colours segments by their difference beyond the noise floor (the rest go
   * pale); `plain` drops the green bowling arm (Compare: ball A grey, ball B green).
   */
  setColours(tokens: ThemeTokens, heat: DiffHeat | null | undefined, plain = false) {
    const body = new Color(tokens.mannequin);
    const arm = plain ? body : new Color(tokens.data.arm);
    const sheen = body.clone().lerp(new Color(tokens.stage3d.keyLight), 0.4);
    for (const [s, m] of this.seg) {
      m.color.copy(BOWLING_ARM[s] ? arm : body);
      if (heat) {
        const d = heatValue(heat.segmentDeltaDeg, s);
        const noise = heatValue(heat.noiseDeg, s) ?? 0;
        if (d != null && d > noise) heatMix(tokens, d - noise, m.color);
        else m.color.set(tokens.stage3d.heatBase);
      }
      m.sheenColor.copy(m.color).lerp(sheen, 0.5);
    }
    this.hand.color.copy(heat ? new Color(tokens.stage3d.heatBase) : arm);
    this.hand.sheenColor.copy(this.hand.color);
    for (const [a, m] of this.accent) {
      m.color.set(plain && (a === "arm" || a === "wrist") ? tokens.data.trunk : tokens.data[a]);
      m.emissive.setScalar(0);
    }
  }

  get(slot: BodySlot): Material {
    if (slot === "bowling_hand") return this.hand;
    if (slot.startsWith("accent_")) return this.accent.get(slot.slice(7) as AccentKey)!;
    return this.seg.get(slot as DiffSegment)!;
  }

  dispose() {
    for (const m of this.seg.values()) m.dispose();
    for (const m of this.accent.values()) m.dispose();
    this.hand.dispose();
  }
}

/** Ghost body: translucent matte grey (or green for Compare's ball B) over the same lathe geometry. */
export function createGhostMaterial(tokens: ThemeTokens, tone: "neutral" | "green" = "neutral"): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: tone === "green" ? tokens.data.arm : tokens.stage3d.ghost,
    roughness: 0.9,
    metalness: 0,
    transparent: true,
    opacity: tone === "green" ? 0.55 : tokens.stage3d.ghostOpacity,
    depthWrite: false,
  });
}

/** Strobe pose: opaque, faded toward the paper so earlier poses recede like a chronophotograph. */
export function createStrobeMaterial(tokens: ThemeTokens, fade: number): MeshStandardMaterial {
  const c = new Color(tokens.mannequin).lerp(new Color(tokens.stage3d.sky), fade);
  return new MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0 });
}
