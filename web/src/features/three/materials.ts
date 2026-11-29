/**
 * Materials for the mannequin, its ghost and strobe poses. Colours come only from `useTokens()`.
 */
import { Color, type Material, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial } from "three";
import type { ThemeTokens } from "../../ui/tokens";
import type { AccentKey, BodySlot } from "./body";
import { DIFF_SEGMENTS, type DiffSegment, heatValue } from "./skeleton";
import type { DiffHeat } from "./types";

/** Degrees beyond the noise floor at which the heat colour saturates. */
export const HEAT_SATURATION_DEG = 25;

const ACCENT_KEYS: AccentKey[] = ["legs", "trunk", "arm", "wrist", "lead"];

/** Heat colour for a delta already beyond noise: `excess` degrees past the noise floor. */
export function heatMix(tokens: ThemeTokens, excess: number, out = new Color()): Color {
  const t = Math.min(1, Math.max(0, excess / HEAT_SATURATION_DEG));
  return out.set(tokens.mannequin).lerp(new Color(tokens.data.draw), 0.35 + 0.65 * t);
}

function matteBody(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    roughness: 0.66,
    metalness: 0,
    sheen: 0.55,
    sheenRoughness: 0.75,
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
    for (const a of ACCENT_KEYS) this.accent.set(a, new MeshStandardMaterial({ roughness: 0.4, metalness: 0 }));
  }

  /** Applies theme colours; `heat` colours segments whose delta exceeds the noise floor. */
  setColours(tokens: ThemeTokens, heat: DiffHeat | null | undefined) {
    const body = new Color(tokens.mannequin);
    const sheen = body.clone().lerp(new Color(tokens.stage3d.keyLight), 0.5);
    for (const [s, m] of this.seg) {
      if (s === "bowling_forearm") m.color.set(tokens.data.arm);
      else m.color.copy(body);
      m.sheenColor.copy(s === "bowling_forearm" ? m.color : sheen);
      if (heat) {
        const d = heatValue(heat.segmentDeltaDeg, s);
        const noise = heatValue(heat.noiseDeg, s) ?? 0;
        if (d != null && d > noise) heatMix(tokens, d - noise, m.color);
        else m.color.copy(body);
      }
    }
    this.hand.color.set(tokens.data.wrist);
    this.hand.sheenColor.copy(this.hand.color);
    for (const [a, m] of this.accent) {
      m.color.set(tokens.data[a]);
      m.emissive.set(tokens.data[a]);
      m.emissiveIntensity = tokens.dark ? 0.35 : 0.12;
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

/** Ghost wireframe: thin cyan cage over the same lathe geometry. */
export function createGhostWire(tokens: ThemeTokens): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: tokens.data.ghost,
    wireframe: true,
    transparent: true,
    opacity: tokens.dark ? 0.42 : 0.55,
    depthWrite: false,
    toneMapped: false,
  });
}

/** Strobe pose: opaque, faded toward the horizon so earlier poses recede like a chronophotograph. */
export function createStrobeMaterial(tokens: ThemeTokens, fade: number): MeshStandardMaterial {
  const c = new Color(tokens.mannequin).lerp(new Color(tokens.stage3d.sky), fade);
  return new MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0 });
}
