/**
 * Deterministic sample data for the #/dev/ui gallery. Clearly synthetic; never a real player.
 */
import type { MetricEstimate } from "../../lib/types";

/** Small seeded PRNG so screenshots are stable. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const r = rng(14);

export const kneeSeries = Array.from({ length: 61 }, (_, i) => {
  const t = -200 + i * 6;
  const y = 165 - 25 * Math.exp(-(((t + 40) / 70) ** 2)) + (r() - 0.5) * 2;
  return { x: t, y: Number(y.toFixed(1)), sigma: 3 + Math.abs(t) / 80 };
});

export const trunkSeries = Array.from({ length: 61 }, (_, i) => {
  const t = -200 + i * 6;
  const y = 10 + 30 / (1 + Math.exp(-(t + 20) / 25)) + (r() - 0.5) * 2;
  return { x: t, y: i > 50 ? null : Number(y.toFixed(1)), sigma: 5 };
});

export const ballDots = Array.from({ length: 12 }, (_, i) => {
  const v = 32 + Math.sin(i / 2) * 4 + (r() - 0.5) * 3;
  const half = 4 + r() * 4;
  return { id: `b${i}`, x: i + 1, value: Number(v.toFixed(1)), ci_low: Number((v - half).toFixed(1)), ci_high: Number((v + half).toFixed(1)), label: `Ball ${i + 1}` };
});

export const sparkValues = [128, 131, 127, 133, 130, null, 134, 132, 136, 135];

export const releaseCloud = Array.from({ length: 10 }, (_, i) => ({
  id: `r${i}`,
  x: Number((0.32 + (r() - 0.5) * 0.12).toFixed(3)),
  y: Number((2.14 + (r() - 0.5) * 0.1).toFixed(3)),
  ellipse: { semi_major: 0.035 + r() * 0.02, semi_minor: 0.025 + r() * 0.01, angle_deg: r() * 60 },
  label: `Ball ${i + 1}`,
}));

export const bounces = Array.from({ length: 9 }, (_, i) => {
  const len = 4 + r() * 6;
  const line = (r() - 0.5) * 0.5;
  return {
    id: `p${i}`,
    length_m: Number(len.toFixed(2)),
    line_m: Number(line.toFixed(2)),
    length_ci: [Number((len - 0.4).toFixed(2)), Number((len + 0.4).toFixed(2))] as [number, number],
    line_ci: [Number((line - 0.08).toFixed(2)), Number((line + 0.08).toFixed(2))] as [number, number],
    label: `Ball ${i + 1}`,
  };
});

export const phases = [
  { id: "bfc_ffc", label: "Back-foot to front-foot landing", duration_ms: 205, sigma_ms: 6 },
  { id: "ffc_br", label: "Front-foot landing to release", duration_ms: 96, sigma_ms: 6 },
];

export const phaseReference = [
  { id: "bfc_ffc", mean_ms: 192, sd_ms: 31 },
  { id: "ffc_br", mean_ms: 103, sd_ms: 11 },
];

export const lanesResolved = [
  { id: "pelvis", label: "Pelvis", colour: "legs" as const, peak_ms: -95, lo_ms: -108, hi_ms: -82 },
  { id: "trunk", label: "Trunk", colour: "trunk" as const, peak_ms: -55, lo_ms: -66, hi_ms: -44 },
  { id: "arm", label: "Arm", colour: "arm" as const, peak_ms: -22, lo_ms: -30, hi_ms: -14 },
  { id: "wrist", label: "Wrist and hand", colour: "wrist" as const, peak_ms: 2, lo_ms: -4, hi_ms: 8 },
];

export const lanesOverlap = [
  { ...lanesResolved[0], lo_ms: -110, hi_ms: -50 },
  { ...lanesResolved[1], lo_ms: -75, hi_ms: -30 },
  lanesResolved[2],
  { ...lanesResolved[3], peak_ms: null, lo_ms: null, hi_ms: null },
];

const base: Omit<MetricEstimate, "key" | "label" | "unit" | "value" | "ci_low" | "ci_high"> = {
  interval_type: "analytical_uncertainty",
  sigma_total: null,
  sigma_projective: null,
  sigma_temporal: null,
  sigma_epistemic: null,
  sigma_calibration: null,
  observability: "high",
  suppressed: false,
  suppression_reason: null,
  definition_note: "",
  empirical_reference: "",
  literature_source: "",
};

export const metricKnee: MetricEstimate = {
  ...base,
  key: "front_knee_angle_br_deg",
  label: "Front knee angle at release",
  plain_label: "Front knee at release",
  unit: "deg",
  value: 158,
  ci_low: 149,
  ci_high: 167,
  observability: "moderate",
  verdict: { status: "no_reference", reason: "No validated reference matches this definition and view.", reference: null },
};

export const metricSpeed: MetricEstimate = {
  ...base,
  key: "ball_speed_kmh",
  label: "Release speed",
  plain_label: "Ball speed",
  unit: "km/h",
  value: 128,
  ci_low: 122,
  ci_high: 134,
};

export const metricSideLean: MetricEstimate = {
  ...base,
  key: "trunk_side_lean_br_deg",
  label: "Trunk side lean at release",
  plain_label: "Trunk side lean at release",
  unit: "deg",
  value: 21,
  ci_low: 4,
  ci_high: 37,
  observability: "low",
  verdict: { status: "uncertain", reason: "The interval (4 to 37°) straddles the 30° band edge.", reference: null },
};

export const metricSuppressed: MetricEstimate = {
  ...base,
  key: "arm_angle_release_deg",
  label: "Arm angle at release",
  plain_label: "Arm angle at release",
  unit: "deg",
  value: null,
  ci_low: null,
  ci_high: null,
  observability: "refused",
  suppressed: true,
  suppression_reason: "Arm angle needs a view down the pitch; this clip is side-on.",
};

export const metricNoInterval: MetricEstimate = {
  ...base,
  key: "stride_length_m",
  label: "Stride length",
  plain_label: "Stride length",
  unit: "m",
  value: 1.62,
  ci_low: null,
  ci_high: null,
};

/** One-sided reports: the value sat on a physical limit, so it reads "at least" or "at most". */
export const metricBoundLower: MetricEstimate = {
  ...base,
  key: "front_knee_br_deg",
  label: "Front knee at release",
  plain_label: "Front knee at ball release",
  unit: "deg",
  value: 172,
  ci_low: 172,
  ci_high: 180,
  bound: "lower",
  bound_value: 172,
};

export const metricBoundUpper: MetricEstimate = {
  ...base,
  key: "lead_elbow_ribcage_flare_br_pct_stature",
  label: "Lead elbow flare at release",
  plain_label: "Lead elbow flare at release",
  unit: "% stature",
  value: 11.07,
  ci_low: 0,
  ci_high: 11.07,
  bound: "upper",
  bound_value: 11.07,
};

export const metricStrong: MetricEstimate = {
  ...base,
  key: "front_knee_change_ffc_br_deg",
  label: "Front knee change",
  plain_label: "Front knee change, landing to release",
  unit: "deg",
  value: 8,
  ci_low: 3,
  ci_high: 13,
  verdict: {
    status: "strong",
    reason: "Straightened: the interval sits wholly above zero.",
    reference: { lo: 0, hi: 20, mean: null, sd: null, cohort: "Illustrative band", n: null, source: "Gallery sample", definition_match: "close" },
  },
};
