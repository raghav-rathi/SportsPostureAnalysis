/**
 * User preferences persisted in localStorage (`spa.v6.*`): theme, research view, units, rail state.
 * index.html applies the stored theme before first paint, so there is no flash of the wrong theme.
 */
import { persistedStore } from "./storage";

export type ThemeName = "floodlight" | "daylight" | "outdoor";
export const THEMES: ThemeName[] = ["floodlight", "daylight", "outdoor"];
export const THEME_LABELS: Record<ThemeName, string> = {
  floodlight: "Floodlight (dark)",
  daylight: "Daylight (light)",
  outdoor: "Outdoor (high contrast)",
};

export const themeStore = persistedStore<ThemeName>("spa.v6.theme", "floodlight", (raw) =>
  (THEMES as string[]).includes(raw) ? (raw as ThemeName) : "floodlight"
);

/** Applies the theme to <html data-theme> whenever it changes. */
export function applyThemeToDocument(theme: ThemeName = themeStore.get()): void {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "floodlight" ? "#07090C" : "#FFFFFF");
}
themeStore.subscribe(() => applyThemeToDocument());

export const useTheme = themeStore.use;
export const setTheme = themeStore.set;
export function cycleTheme(): ThemeName {
  const next = THEMES[(THEMES.indexOf(themeStore.get()) + 1) % THEMES.length];
  themeStore.set(next);
  return next;
}

const parseBool = (raw: string) => raw === "1";
const serialiseBool = (value: boolean) => (value ? "1" : "0");

/** Research view: acronyms, raw keys, conventions and citations (spec section 2, principle 9). */
export const researchStore = persistedStore<boolean>("spa.v6.research", false, parseBool, serialiseBool);
export const useResearchView = researchStore.use;
export const setResearchView = researchStore.set;
export const toggleResearchView = () => researchStore.set((v) => !v);

/** Desktop rail collapsed (72 px) or expanded (240 px). */
export const railCollapsedStore = persistedStore<boolean>("spa.v6.rail", false, parseBool, serialiseBool);

/** Personal-best banners for under-16 bowlers (U11, U13, U15): off by default (spec 7.6); Settings has the opt-in. */
export const juniorBestsStore = persistedStore<boolean>("spa.v6.juniorBests", false, parseBool, serialiseBool);
export const useJuniorBests = juniorBestsStore.use;
export const setJuniorBests = juniorBestsStore.set;

export type SpeedUnit = "kmh" | "mph";
export type LengthUnit = "m" | "ft";
export interface Units {
  speed: SpeedUnit;
  length: LengthUnit;
}
const DEFAULT_UNITS: Units = { speed: "kmh", length: "m" };

export const unitsStore = persistedStore<Units>(
  "spa.v6.units",
  DEFAULT_UNITS,
  (raw) => {
    try {
      const parsed = JSON.parse(raw) as Partial<Units>;
      return {
        speed: parsed.speed === "mph" ? "mph" : "kmh",
        length: parsed.length === "ft" ? "ft" : "m",
      };
    } catch {
      return DEFAULT_UNITS;
    }
  },
  (value) => JSON.stringify(value)
);
export const useUnits = unitsStore.use;
export const setUnits = (patch: Partial<Units>) => unitsStore.set((u) => ({ ...u, ...patch }));
