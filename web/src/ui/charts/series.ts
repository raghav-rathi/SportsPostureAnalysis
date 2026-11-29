import { dataVar, type DataColourKey } from "../tokens";

/** Series colours: a data role, or the neutral inks for secondary lines. */
export type SeriesColour = DataColourKey | "ink" | "muted";

export function seriesColour(c: SeriesColour): string {
  if (c === "ink") return "var(--ink-1)";
  if (c === "muted") return "var(--ink-3)";
  return dataVar[c];
}

/** Extent of finite numbers with optional padding fraction. */
export function extent(values: Array<number | null | undefined>, pad = 0.08): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo)) return [0, 1];
  if (lo === hi) return [lo - 1, hi + 1];
  const p = (hi - lo) * pad;
  return [lo - p, hi + p];
}
