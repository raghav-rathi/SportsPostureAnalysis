/**
 * User preferences persisted in localStorage (`spa.v6.*`): research view, units and junior bests.
 * There is one theme, Paper (spec 3). index.html already carries `data-theme="paper"`, so there is no flash.
 */
import { THEME_TOKENS } from "../ui/tokens";
import { persistedStore } from "./storage";

/** Sets <html data-theme="paper"> and the browser chrome colour to the paper canvas. */
export function applyThemeToDocument(): void {
  document.documentElement.dataset.theme = "paper";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_TOKENS.paper.bg0);
}

const parseBool = (raw: string) => raw === "1";
const serialiseBool = (value: boolean) => (value ? "1" : "0");

/** Research view: acronyms, raw keys, conventions and citations (spec section 2, principle 9). */
export const researchStore = persistedStore<boolean>("spa.v6.research", false, parseBool, serialiseBool);
export const useResearchView = researchStore.use;
export const setResearchView = researchStore.set;
export const toggleResearchView = () => researchStore.set((v) => !v);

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
