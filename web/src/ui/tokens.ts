/**
 * Design tokens for canvas, SVG export and three.js (Studio v7 "Paper", spec 3). These values mirror
 * src/index.css exactly; DOM components use Tailwind classes or `var(--token)` instead. This file and
 * index.css are the only places in web/src where colour values may appear.
 *
 * Two sets: `paper` (the app, charts and the 3D view, spec 3.1 and 3.6) and `stage` (anything drawn over
 * video, spec 3.2). A `ThemeScope theme="stage"` subtree gets the stage set from `useTokens()`.
 */
import { createContext, createElement, useContext, type ReactNode } from "react";

export type ThemeName = "paper" | "stage";

export interface ThemeTokens {
  name: ThemeName;
  /** True for the stage set (light marks on a dark photo). */
  dark: boolean;
  bg0: string;
  bg1: string;
  bg2: string;
  bg3: string;
  bg4: string;
  line1: string;
  line2: string;
  line3: string;
  ink1: string;
  ink2: string;
  ink3: string;
  ink4: string;
  accent: string;
  accentInk: string;
  accentLine: string;
  accentSoft: string;
  focus: string;
  info: string;
  positive: string;
  warning: string;
  negative: string;
  statusOnTrack: string;
  statusFocus: string;
  /** The triangle glyph. */
  glyph: string;
  data: DataColours;
  /** Overlay drawing on video: halo under strokes and the angle-label chip (spec 3.2). */
  overlay: OverlayColours;
  /** 3D mannequin body colour (spec 3.6). */
  mannequin: string;
  videoBg: string;
  /** 3D viewer scene colours (spec 3.6). */
  stage3d: Stage3DColours;
}

export interface DataColours {
  legs: string;
  trunk: string;
  arm: string;
  wrist: string;
  lead: string;
  head: string;
  com: string;
  ball: string;
  ghost: string;
  draw: string;
}

export interface OverlayColours {
  /** Bone stroke width in CSS px. */
  boneWidth: number;
  /** Dark halo drawn under bones and drawings so white reads on any frame. */
  halo: string;
  /** The far-side leg and the lead arm. */
  farSide: string;
  /** Joint dots. */
  joint: string;
  /** Trails fade from this colour to transparent. */
  trail: string;
  /** The bowling-wrist trail. */
  trailArm: string;
  /** Angle-label chip: white paper, ink text, hairline ring. */
  labelBg: string;
  labelInk: string;
  labelRing: string;
  labelRadius: number;
  /** The dimmed video outside a spotlight drawing. */
  spotlight: string;
  /** Stage green: focus rings, the selected drawing's handles and the selected re-track box. */
  accent: string;
}

export interface Stage3DColours {
  /** Background and fog colour. */
  sky: string;
  /** The prepared strip (calibrated clips). */
  turf: string;
  crease: string;
  stump: string;
  bail: string;
  /** The floor and its 1 m grid. */
  floor: string;
  gridMajor: string;
  gridMinor: string;
  hemiSky: string;
  hemiGround: string;
  keyLight: string;
  rimLight: string;
  /** Contact shadow tint. */
  shadow: string;
  /** Ghost body (a second ball or a reference model) and its opacity. */
  ghost: string;
  ghostOpacity: number;
  /** Trails; the bowling-wrist trail in green. */
  trail: string;
  trailArm: string;
  /** Joint uncertainty spheres. */
  sigma: string;
  /** Difference heat: segments within noise, then the ink ramp from the noise floor to saturation. */
  heatBase: string;
  heatLow: string;
  heatHigh: string;
}

const INK = "#171717";
const GREEN = "#297A3A";
const STAGE_GREEN = "rgb(0,255,149)";

/** On paper, identity comes from labels, position and line style, not from hue (spec 3.1). */
const DATA_PAPER: DataColours = {
  legs: INK,
  trunk: INK,
  arm: GREEN,
  wrist: GREEN,
  lead: "#8F8F8F",
  head: INK,
  com: "#666666",
  ball: INK,
  ghost: "#A8A8A8",
  draw: INK,
};

/** Over video: white marks, the bowling arm in stage green (spec 3.2). */
const DATA_STAGE: DataColours = {
  legs: "#FFFFFF",
  trunk: "#FFFFFF",
  arm: STAGE_GREEN,
  wrist: STAGE_GREEN,
  lead: "rgba(255,255,255,0.6)",
  head: "#FFFFFF",
  com: "rgba(255,255,255,0.8)",
  ball: "#FFFFFF",
  ghost: "rgba(255,255,255,0.45)",
  draw: "#FFFFFF",
};

const OVERLAY: OverlayColours = {
  boneWidth: 2,
  halo: "rgba(0,0,0,0.6)",
  farSide: "rgba(255,255,255,0.6)",
  joint: "#FFFFFF",
  trail: "#FFFFFF",
  trailArm: STAGE_GREEN,
  labelBg: "#FFFFFF",
  labelInk: INK,
  labelRing: "rgba(0,0,0,0.08)",
  labelRadius: 6,
  spotlight: "rgba(0,0,0,0.55)",
  accent: STAGE_GREEN,
};

/** The 3D view is a drawing on paper (spec 3.6). Both sets share it: controls over 3D use paper tokens. */
const STAGE_3D: Stage3DColours = {
  sky: "#FAFAFA",
  turf: "#FFFFFF",
  crease: INK,
  stump: "#4D4D4D",
  bail: "#4D4D4D",
  floor: "#FFFFFF",
  gridMajor: "#C9C9C9",
  gridMinor: "#EBEBEB",
  hemiSky: "#FFFFFF",
  hemiGround: "#C9C9C9",
  keyLight: "#FFFFFF",
  rimLight: "#FFFFFF",
  shadow: "#4D4D4D",
  ghost: "#C9C9C9",
  ghostOpacity: 0.6,
  trail: INK,
  trailArm: GREEN,
  sigma: "#8F8F8F",
  heatBase: "#C9C9C9",
  heatLow: "#8F8F8F",
  heatHigh: INK,
};

export const THEME_TOKENS: Record<ThemeName, ThemeTokens> = {
  paper: {
    name: "paper",
    dark: false,
    bg0: "#FAFAFA",
    bg1: "#FAFAFA",
    bg2: "#FFFFFF",
    bg3: "#FFFFFF",
    bg4: "#F2F2F2",
    line1: "#EBEBEB",
    line2: "#C9C9C9",
    line3: "#A8A8A8",
    ink1: INK,
    ink2: "#4D4D4D",
    ink3: "#666666",
    ink4: "#8F8F8F",
    accent: INK,
    accentInk: "#FFFFFF",
    accentLine: INK,
    accentSoft: "rgba(0,0,0,0.05)",
    focus: INK,
    info: INK,
    positive: GREEN,
    warning: INK,
    negative: INK,
    statusOnTrack: "#666666",
    statusFocus: INK,
    glyph: "#000000",
    data: DATA_PAPER,
    overlay: OVERLAY,
    mannequin: "#5C5C5C",
    videoBg: INK,
    stage3d: STAGE_3D,
  },
  stage: {
    name: "stage",
    dark: true,
    bg0: "rgba(23,23,23,0.78)",
    bg1: "rgba(23,23,23,0.78)",
    bg2: "rgba(23,23,23,0.78)",
    bg3: "rgba(255,255,255,0.10)",
    bg4: "rgba(255,255,255,0.16)",
    line1: "rgba(255,255,255,0.14)",
    line2: "rgba(255,255,255,0.24)",
    line3: "rgba(255,255,255,0.40)",
    ink1: "#FFFFFF",
    ink2: "rgba(255,255,255,0.80)",
    ink3: "rgba(255,255,255,0.62)",
    ink4: "rgba(255,255,255,0.42)",
    accent: "#FFFFFF",
    accentInk: INK,
    accentLine: "#FFFFFF",
    accentSoft: "rgba(255,255,255,0.14)",
    focus: "#FFFFFF",
    info: "#FFFFFF",
    positive: STAGE_GREEN,
    warning: "#FFFFFF",
    negative: "#FFFFFF",
    statusOnTrack: "rgba(255,255,255,0.62)",
    statusFocus: "#FFFFFF",
    glyph: "#FFFFFF",
    data: DATA_STAGE,
    overlay: OVERLAY,
    mannequin: "#5C5C5C",
    videoBg: INK,
    stage3d: STAGE_3D,
  },
};

/** CSS custom-property references for SVG and inline styles (the scope follows the DOM automatically). */
export const cssVar = {
  bg0: "var(--bg-0)",
  bg1: "var(--bg-1)",
  bg2: "var(--bg-2)",
  bg3: "var(--bg-3)",
  bg4: "var(--bg-4)",
  line1: "var(--line-1)",
  line2: "var(--line-2)",
  line3: "var(--line-3)",
  ink1: "var(--ink-1)",
  ink2: "var(--ink-2)",
  ink3: "var(--ink-3)",
  ink4: "var(--ink-4)",
  accent: "var(--accent)",
  accentInk: "var(--accent-ink)",
  accentLine: "var(--accent-line)",
  accentSoft: "var(--accent-soft)",
  focus: "var(--focus)",
  info: "var(--info)",
  positive: "var(--positive)",
  warning: "var(--warning)",
  negative: "var(--negative)",
  statusOnTrack: "var(--status-on-track)",
  statusFocus: "var(--status-focus)",
  glyph: "var(--glyph)",
} as const;

export type DataColourKey = keyof DataColours;

/** `var(--data-*)` for a data role, for SVG strokes and fills. */
export const dataVar: Record<DataColourKey, string> = {
  legs: "var(--data-legs)",
  trunk: "var(--data-trunk)",
  arm: "var(--data-arm)",
  wrist: "var(--data-wrist)",
  lead: "var(--data-lead)",
  head: "var(--data-head)",
  com: "var(--data-com)",
  ball: "var(--data-ball)",
  ghost: "var(--data-ghost)",
  draw: "var(--data-draw)",
};

/** Font stacks for canvas text. */
export const TYPE = {
  sans: '"Geist Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: '"Geist Mono Variable", ui-monospace, SFMono-Regular, Menlo, monospace',
} as const;

export const MOTION = {
  fastMs: 120,
  baseMs: 200,
  slowMs: 320,
  countUpMs: 400,
  /** cubic-bezier(0.2, 0, 0, 1) as control points for JS tweens. */
  ease: [0.2, 0, 0, 1] as const,
} as const;

const ThemeScopeContext = createContext<ThemeName | null>(null);

/**
 * Sets a token scope on a subtree: `data-theme` on a wrapper (CSS vars follow) and tells `useTokens()`.
 * `stage` is for controls and drawings over video; `paper` resets a subtree to the app theme.
 */
export function ThemeScope({
  theme,
  className,
  children,
}: {
  theme: ThemeName;
  className?: string;
  children: ReactNode;
}) {
  return createElement(
    ThemeScopeContext.Provider,
    { value: theme },
    createElement("div", { "data-theme": theme, className }, children)
  );
}

/** The active token set name: the nearest ThemeScope, else paper. */
export function useThemeName(): ThemeName {
  return useContext(ThemeScopeContext) ?? "paper";
}

/** Token values for canvas and three.js: the stage set inside a stage scope, else paper. */
export function useTokens(): ThemeTokens {
  return THEME_TOKENS[useThemeName()];
}
