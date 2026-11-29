/**
 * Number, unit, interval and date formatting. Units follow the user's settings (km/h or mph, m or ft).
 * Interval text reads "likely 27 to 65°"; one-sided bounds read "at most 3 cm".
 * Dates use the local calendar day, never UTC (U34).
 */
import { useMemo } from "react";
import { useUnits, type Units } from "./prefs";

// ─────────────────────────────────────────────────────────────────────────────
// Units
// ─────────────────────────────────────────────────────────────────────────────

const KMH_PER_MPH = 1.609344;
const M_PER_FT = 0.3048;
const MPS_TO_MPH = 2.2369362920544;

/** Normalised server unit spellings. */
function canonicalUnit(unit: string): string {
  switch (unit.trim()) {
    case "deg":
    case "degrees":
    case "°":
      return "°";
    case "deg/s":
    case "dps":
    case "°/s":
      return "°/s";
    case "kmh":
    case "kph":
    case "km/h":
      return "km/h";
    case "mps":
    case "m/s":
      return "m/s";
    case "pct":
    case "%":
    case "percent":
      return "%";
    case "pct_stature":
    case "% height":
    case "%_stature":
    case "% stature":
      return "% of height";
    default:
      return unit.trim();
  }
}

export interface DisplayUnit {
  /** Unit text to print after the number ("°" prints without a space). */
  unit: string;
  convert: (v: number) => number;
  decimals: number;
}

/** How a server unit displays under the user's unit settings. */
export function displayUnit(serverUnit: string, units: Units): DisplayUnit {
  const u = canonicalUnit(serverUnit);
  const id = (v: number) => v;
  switch (u) {
    case "km/h":
      return units.speed === "mph"
        ? { unit: "mph", convert: (v) => v / KMH_PER_MPH, decimals: 0 }
        : { unit: "km/h", convert: id, decimals: 0 };
    case "m/s":
      return units.speed === "mph"
        ? { unit: "mph", convert: (v) => v * MPS_TO_MPH, decimals: 1 }
        : { unit: "m/s", convert: id, decimals: 2 };
    case "m":
      return units.length === "ft"
        ? { unit: "ft", convert: (v) => v / M_PER_FT, decimals: 1 }
        : { unit: "m", convert: id, decimals: 2 };
    case "cm":
      return units.length === "ft"
        ? { unit: "in", convert: (v) => v / 2.54, decimals: 1 }
        : { unit: "cm", convert: id, decimals: 0 };
    case "°":
      return { unit: "°", convert: id, decimals: 0 };
    case "°/s":
      return { unit: "°/s", convert: id, decimals: 0 };
    case "ms":
      return { unit: "ms", convert: id, decimals: 0 };
    case "s":
      return { unit: "s", convert: id, decimals: 2 };
    case "%":
      return { unit: "%", convert: id, decimals: 0 };
    case "% of height":
      return { unit: "% of height", convert: id, decimals: 1 };
    case "ratio":
    case "":
      return { unit: "", convert: id, decimals: 2 };
    default:
      return { unit: u, convert: id, decimals: 1 };
  }
}

const TIGHT_UNITS = new Set(["°", "%", "°/s"]);

/** "27°", "128 km/h", "3.4 m". */
export function withUnit(text: string, unit: string): string {
  if (!unit) return text;
  return TIGHT_UNITS.has(unit) ? `${text}${unit}` : `${text} ${unit}`;
}

export function formatNumber(v: number, decimals = 0): string {
  if (!Number.isFinite(v)) return "";
  const rounded = Number(v.toFixed(decimals));
  // Avoid "-0".
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe.toLocaleString("en-GB", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/**
 * Decimals that keep an interval readable: enough digits that low, value and high are distinguishable,
 * never more than the unit default plus one.
 */
function intervalDecimals(lo: number, hi: number, base: number): number {
  const width = Math.abs(hi - lo);
  if (width === 0) return base;
  if (width < 10 ** -base * 2) return Math.min(base + 1, 3);
  return base;
}

// ─────────────────────────────────────────────────────────────────────────────
// Values and intervals
// ─────────────────────────────────────────────────────────────────────────────

export interface MetricText {
  /** "41" (number only, converted) */
  value: string;
  /** "°", "km/h" */
  unit: string;
  /** "41°" */
  valueWithUnit: string;
  /** "likely 27 to 65°" or "at most 3 cm" */
  interval: string;
  /** "41°, likely 27 to 65°" for screen readers and plain text exports. */
  sentence: string;
  /** The big text: "41°", or "At least 160°" for a one-sided reading. */
  primary: string;
  /** The range under or beside it: "likely 27 to 65°", or "" for a one-sided reading (its range is the primary). */
  secondary: string;
}

export interface IntervalInput {
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  unit: string;
  /** Caller-forced one-sided reading, e.g. "at most ci_high" for a spread at or below the noise floor (spec 9.4). */
  oneSided?: "upper" | "lower" | null;
  /** Backend one-sided report (MetricEstimate.bound): the value sat on a physical limit. */
  bound?: "upper" | "lower" | null;
  /** The limit for `bound` (equals ci_low for "lower", ci_high for "upper"). */
  bound_value?: number | null;
}

export interface OneSided {
  side: "upper" | "lower";
  /** The limit in server units. */
  limit: number;
}

/**
 * The one-sided reading of a value, or null for a normal two-sided range. `oneSided` wins over the
 * backend `bound`; the limit is `bound_value` when the backend set it, else the matching interval end.
 */
export function oneSidedOf(m: IntervalInput): OneSided | null {
  const side = m.oneSided ?? m.bound ?? null;
  if (!side) return null;
  const fromBound = m.bound === side && m.bound_value !== null && m.bound_value !== undefined && Number.isFinite(m.bound_value);
  const limit = fromBound ? m.bound_value! : side === "upper" ? m.ci_high : m.ci_low;
  return limit !== null && Number.isFinite(limit) ? { side, limit } : null;
}

/** Interval text: "likely 27 to 65°", "at most 3 cm", "at least 120 km/h". Null when the interval is missing. */
export function formatInterval(m: IntervalInput, units: Units): string | null {
  const du = displayUnit(m.unit, units);
  const os = oneSidedOf(m);
  if (os) return `${os.side === "upper" ? "at most" : "at least"} ${withUnit(formatNumber(du.convert(os.limit), du.decimals), du.unit)}`;
  if (m.ci_low === null || m.ci_high === null || !Number.isFinite(m.ci_low) || !Number.isFinite(m.ci_high)) return null;
  const lo = du.convert(Math.min(m.ci_low, m.ci_high));
  const hi = du.convert(Math.max(m.ci_low, m.ci_high));
  const d = intervalDecimals(lo, hi, du.decimals);
  return `likely ${formatNumber(lo, d)} to ${withUnit(formatNumber(hi, d), du.unit)}`;
}

/**
 * Value, unit and interval text together. Returns null when value or interval is missing (render a Refusal).
 * One-sided readings have no point value: `value` and `valueWithUnit` are empty and `interval` carries
 * "at least X" or "at most X".
 */
export function formatMetric(m: IntervalInput, units: Units): MetricText | null {
  const interval = formatInterval(m, units);
  if (interval === null) return null;
  const du = displayUnit(m.unit, units);
  if (oneSidedOf(m)) {
    const sentence = interval.charAt(0).toUpperCase() + interval.slice(1);
    return { value: "", unit: du.unit, valueWithUnit: "", interval, sentence, primary: sentence, secondary: "" };
  }
  if (m.value === null || !Number.isFinite(m.value)) return null;
  const lo = du.convert(Math.min(m.ci_low ?? m.value, m.ci_high ?? m.value));
  const hi = du.convert(Math.max(m.ci_low ?? m.value, m.ci_high ?? m.value));
  const d = intervalDecimals(lo, hi, du.decimals);
  const value = formatNumber(du.convert(m.value), d);
  const valueWithUnit = withUnit(value, du.unit);
  return { value, unit: du.unit, valueWithUnit, interval, sentence: `${valueWithUnit}, ${interval}`, primary: valueWithUnit, secondary: interval };
}

/** A signed difference: "up 6°", "down 0.4 m". */
export function formatDelta(delta: number, unit: string, units: Units): string {
  const du = displayUnit(unit, units);
  const v = du.convert(Math.abs(delta));
  return `${delta >= 0 ? "up" : "down"} ${withUnit(formatNumber(v, du.decimals), du.unit)}`;
}

/** Plain numbers in counts and process stats ("1,204"). */
export function formatCount(n: number): string {
  return Number.isFinite(n) ? Math.round(n).toLocaleString("en-GB") : "";
}

/** Signed milliseconds for the transport readout: "+12 ms", "-140 ms". */
export function formatSignedMs(ms: number): string {
  const r = Math.round(ms);
  return `${r > 0 ? "+" : r < 0 ? "-" : "±"}${Math.abs(r)} ms`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${formatNumber(kb, 0)} kB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${formatNumber(mb, 1)} MB`;
  return `${formatNumber(mb / 1024, 2)} GB`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Dates and times (local calendar)
// ─────────────────────────────────────────────────────────────────────────────

function toDate(input: string | number | Date): Date {
  if (input instanceof Date) return input;
  // "YYYY-MM-DD" means a local calendar day, not UTC midnight.
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(input);
}

/** "2026-11-28" in the local time zone. */
export function isoLocalDate(input: string | number | Date = new Date()): string {
  const d = toDate(input);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "25 Nov" (adds the year when it is not this year). */
export function formatDate(input: string | number | Date): string {
  const d = toDate(input);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** "Tue 25 Nov 2026" */
export function formatDateLong(input: string | number | Date): string {
  const d = toDate(input);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

/** "18:42" */
export function formatTime(input: string | number | Date): string {
  const d = toDate(input);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** "25 Nov, 18:42" */
export function formatDateTime(input: string | number | Date): string {
  const date = formatDate(input);
  const time = formatTime(input);
  return date && time ? `${date}, ${time}` : date;
}

/** "just now", "5 min ago", "yesterday", "3 days ago", then the date. */
export function formatRelative(input: string | number | Date, now: Date = new Date()): string {
  const d = toDate(input);
  if (Number.isNaN(d.getTime())) return "";
  const diffS = Math.round((now.getTime() - d.getTime()) / 1000);
  if (diffS < 0) return formatDate(d);
  if (diffS < 60) return "just now";
  if (diffS < 3600) return `${Math.floor(diffS / 60)} min ago`;
  const days = Math.round((toDate(isoLocalDate(now)).getTime() - toDate(isoLocalDate(d)).getTime()) / 86_400_000);
  if (days === 0) return `${Math.floor(diffS / 3600)} h ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return formatDate(d);
}

/** Clip time "0:03.42" for the research readout. */
export function formatClipTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "";
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}

/** Morning, afternoon or evening greeting for Home. */
export function greeting(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

// ─────────────────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────────────────

/** Formatters bound to the user's unit settings. */
export function useFormat() {
  const units = useUnits();
  return useMemo(
    () => ({
      units,
      unit: (serverUnit: string) => displayUnit(serverUnit, units).unit,
      metric: (m: IntervalInput) => formatMetric(m, units),
      interval: (m: IntervalInput) => formatInterval(m, units),
      delta: (delta: number, unit: string) => formatDelta(delta, unit, units),
      value: (v: number, unit: string) => {
        const du = displayUnit(unit, units);
        return withUnit(formatNumber(du.convert(v), du.decimals), du.unit);
      },
    }),
    [units]
  );
}
