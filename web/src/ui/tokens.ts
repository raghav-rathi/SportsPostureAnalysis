/**
 * Design tokens for canvas, SVG export and three.js (spec 6.1). These values mirror src/index.css exactly;
 * DOM components use Tailwind classes or `var(--token)` instead. This file is the only place in
 * web/src outside index.css where hex values may appear.
 */
import { createContext, createElement, useContext, type ReactNode } from "react";
import { useTheme, type ThemeName } from "../lib/prefs";

export interface ThemeTokens {
  name: ThemeName;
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
  data: DataColours;
  /** 3D mannequin body colour (spec 8.3). */
  mannequin: string;
  videoBg: string;
  /** 3D viewer scene colours (spec 8.3): pitch, studio floor, fog and light tints. */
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
  ballGlow: string;
  ghost: string;
  draw: string;
}

export interface Stage3DColours {
  /** Background and fog colour (the horizon). */
  sky: string;
  outfield: string;
  outfieldStripe: string;
  turf: string;
  turfStripe: string;
  crease: string;
  stump: string;
  bail: string;
  /** Uncalibrated studio floor and its 1 m grid. */
  floor: string;
  gridMajor: string;
  gridMinor: string;
  hemiSky: string;
  hemiGround: string;
  keyLight: string;
  rimLight: string;
  /** Contact shadow tint. */
  shadow: string;
}

const DATA_DARK: DataColours = {
  legs: "#2DD4BF",
  trunk: "#60A5FA",
  arm: "#FBBF24",
  wrist: "#FB7185",
  lead: "#A78BFA",
  head: "#E2E8F0",
  com: "#F0ABFC",
  ball: "#FFFFFF",
  ballGlow: "rgba(255,255,255,0.45)",
  ghost: "#22D3EE",
  draw: "#E879F9",
};

const DATA_LIGHT: DataColours = {
  legs: "#0F9488",
  trunk: "#2563EB",
  arm: "#C77700",
  wrist: "#E11D48",
  lead: "#7C3AED",
  head: "#334155",
  com: "#A21CAF",
  ball: "#111827",
  ballGlow: "rgba(17,24,39,0)",
  ghost: "#0891B2",
  draw: "#C026D3",
};

export const THEME_TOKENS: Record<ThemeName, ThemeTokens> = {
  floodlight: {
    name: "floodlight",
    dark: true,
    bg0: "#07090C",
    bg1: "#0C0F13",
    bg2: "#12161B",
    bg3: "#191E25",
    bg4: "#222833",
    line1: "#1E242C",
    line2: "#2A313B",
    line3: "#39424E",
    ink1: "#F3F5F8",
    ink2: "#B4BCC8",
    ink3: "#828C9A",
    ink4: "#5A6370",
    accent: "#D4F65A",
    accentInk: "#0A0D04",
    accentLine: "#D4F65A",
    accentSoft: "rgba(212,246,90,0.12)",
    focus: "#D4F65A",
    info: "#6CB6FF",
    positive: "#3DD68C",
    warning: "#F5B83D",
    negative: "#FF6B6B",
    statusOnTrack: "#8FA3BF",
    statusFocus: "#FF8A5B",
    data: DATA_DARK,
    mannequin: "#E9E6E0",
    videoBg: "#000000",
    stage3d: {
      sky: "#0A0D11",
      outfield: "#0F1A15",
      outfieldStripe: "#122019",
      turf: "#857F68",
      turfStripe: "#767059",
      crease: "#F4F4EF",
      stump: "#EAE4D4",
      bail: "#DCD3BC",
      floor: "#12161B",
      gridMajor: "#2E3641",
      gridMinor: "#1B2027",
      hemiSky: "#C9D6E8",
      hemiGround: "#1A1D22",
      keyLight: "#FFF3E2",
      rimLight: "#BCD6FF",
      shadow: "#000000",
    },
  },
  daylight: {
    name: "daylight",
    dark: false,
    bg0: "#F3F4F6",
    bg1: "#F8F9FA",
    bg2: "#FFFFFF",
    bg3: "#F1F3F5",
    bg4: "#E6E9ED",
    line1: "#ECEEF1",
    line2: "#DDE1E6",
    line3: "#C3C9D1",
    ink1: "#0E1116",
    ink2: "#3C4450",
    ink3: "#5D6674",
    ink4: "#9AA2AE",
    accent: "#D4F65A",
    accentInk: "#0A0D04",
    accentLine: "#4F6B00",
    accentSoft: "rgba(79,107,0,0.10)",
    focus: "#4F6B00",
    info: "#1D6FD1",
    positive: "#14804A",
    warning: "#A86400",
    negative: "#C62828",
    statusOnTrack: "#4E5F78",
    statusFocus: "#C2410C",
    data: DATA_LIGHT,
    mannequin: "#E2DED6",
    videoBg: "#000000",
    stage3d: {
      sky: "#E8EBEE",
      outfield: "#C7D6C1",
      outfieldStripe: "#BCCDB6",
      turf: "#DAD0AE",
      turfStripe: "#CBC09B",
      crease: "#FFFFFF",
      stump: "#F5F0E3",
      bail: "#E7DDC4",
      floor: "#E3E6EA",
      gridMajor: "#BCC3CC",
      gridMinor: "#D3D8DE",
      hemiSky: "#FFFFFF",
      hemiGround: "#B4BAC2",
      keyLight: "#FFF6EA",
      rimLight: "#DCE8FF",
      shadow: "#1B2230",
    },
  },
  outdoor: {
    name: "outdoor",
    dark: false,
    bg0: "#FFFFFF",
    bg1: "#FFFFFF",
    bg2: "#FFFFFF",
    bg3: "#F2F2F2",
    bg4: "#E0E0E0",
    line1: "#BDBDBD",
    line2: "#757575",
    line3: "#212121",
    ink1: "#000000",
    ink2: "#1A1A1A",
    ink3: "#333333",
    ink4: "#6E6E6E",
    accent: "#C6EE2C",
    accentInk: "#000000",
    accentLine: "#3B5200",
    accentSoft: "rgba(59,82,0,0.14)",
    focus: "#000000",
    info: "#0B4FA8",
    positive: "#0B6B38",
    warning: "#7A4800",
    negative: "#A00000",
    statusOnTrack: "#34445C",
    statusFocus: "#9A3412",
    data: DATA_LIGHT,
    mannequin: "#D9D5CC",
    videoBg: "#000000",
    stage3d: {
      sky: "#F2F2F2",
      outfield: "#BFD2B8",
      outfieldStripe: "#B1C7A9",
      turf: "#D6CBA6",
      turfStripe: "#C8BC94",
      crease: "#FFFFFF",
      stump: "#F5F0E3",
      bail: "#E2D6BA",
      floor: "#E6E6E6",
      gridMajor: "#9E9E9E",
      gridMinor: "#C8C8C8",
      hemiSky: "#FFFFFF",
      hemiGround: "#A8A8A8",
      keyLight: "#FFFFFF",
      rimLight: "#E6EEFF",
      shadow: "#000000",
    },
  },
};

/** CSS custom-property references for SVG and inline styles (theme follows the DOM automatically). */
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
} as const;

export type DataColourKey = keyof Omit<DataColours, "ballGlow">;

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

/** Typography and motion values for canvas text and JS-driven tweens. */
export const TYPE = {
  sans: '"Inter Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: '"JetBrains Mono Variable", ui-monospace, SFMono-Regular, Menlo, monospace',
  minPx: 12,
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
 * Forces a theme on a subtree: sets `data-theme` on a wrapper (CSS vars follow) and tells `useTokens()`.
 * Used by the printable report (Daylight) and the dev gallery.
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

/** The active theme name: the nearest ThemeScope, else the user's preference. */
export function useThemeName(): ThemeName {
  const scoped = useContext(ThemeScopeContext);
  const preferred = useTheme();
  return scoped ?? preferred;
}

/** Theme-aware token values for canvas and three.js. Re-renders when the theme changes. */
export function useTokens(): ThemeTokens {
  return THEME_TOKENS[useThemeName()];
}
