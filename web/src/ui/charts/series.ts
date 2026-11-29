import { dataVar, type DataColourKey } from "../tokens";

/** Series colours: a data role, or the neutral inks for secondary lines. */
export type SeriesColour = DataColourKey | "ink" | "muted";

export function seriesColour(c: SeriesColour): string {
  if (c === "ink") return "var(--ink-1)";
  if (c === "muted") return "var(--ink-3)";
  return dataVar[c];
}

/** Line styles that tell series apart on paper, where most data roles share the ink colour (spec 3.1). */
const DASHES = ["5 4", "1.5 3", "8 3 1.5 3", "2 5"];

/**
 * Dash pattern for each series: an explicitly dashed series gets the first pattern; a solid series whose
 * colour an earlier series already uses gets the next free pattern, so no two series look the same.
 */
export function seriesDashes(series: Array<{ colour: SeriesColour; dashed?: boolean; highlight?: boolean }>): Array<string | undefined> {
  const seen = new Set<string>();
  let next = 0;
  return series.map((s) => {
    const key = s.highlight ? "highlight" : seriesColour(s.colour);
    if (s.dashed) return DASHES[0];
    if (!seen.has(key)) {
      seen.add(key);
      return undefined;
    }
    next = Math.min(next + 1, DASHES.length - 1);
    return DASHES[next];
  });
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
