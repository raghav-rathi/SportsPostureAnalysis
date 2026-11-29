/**
 * Plain cricket words first, research names behind the Research view toggle (spec section 4).
 * Use these helpers instead of hard-coding event, view, grade or phase names in features.
 */
import type { BallView, CaptureCheckGrade, EventKey, LengthZone, MetricPhase, ObservabilityGrade } from "./types";
import { useResearchView } from "./prefs";

export const EVENT_ORDER: EventKey[] = ["bfc", "ffc", "uah", "br", "ft"];

export const EVENT_PLAIN: Record<EventKey, string> = {
  bfc: "back-foot landing",
  ffc: "front-foot landing",
  uah: "arm horizontal",
  br: "release",
  ft: "follow-through",
};

export const EVENT_RESEARCH: Record<EventKey, string> = {
  bfc: "BFC",
  ffc: "FFC",
  uah: "UAH",
  br: "BR",
  ft: "FT",
};

/** Sentence-case plain name ("Front-foot landing"). */
export function eventTitle(key: EventKey): string {
  const s = EVENT_PLAIN[key];
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Plain name, with the research acronym appended in research view ("front-foot landing (FFC)"). */
export function eventLabel(key: EventKey, research: boolean, titleCase = false): string {
  const plain = titleCase ? eventTitle(key) : EVENT_PLAIN[key];
  return research ? `${plain} (${EVENT_RESEARCH[key]})` : plain;
}

/** Short chip text: the acronym in research view, else the plain name. */
export function eventChip(key: EventKey, research: boolean): string {
  return research ? EVENT_RESEARCH[key] : eventTitle(key);
}

export const VIEW_LABEL: Record<BallView, string> = {
  side_on: "side-on",
  behind: "behind the bowler",
  front_on: "front-on",
  oblique: "angled",
  fused: "two phones (fused)",
  unknown: "unknown view",
};

export function viewTitle(view: BallView): string {
  const s = VIEW_LABEL[view];
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const GRADE_LABEL: Record<CaptureCheckGrade, string> = {
  clear: "Clear",
  fair: "Fair",
  rough: "Rough",
  unusable: "Unusable",
};

/** Per-metric observability in the same words as capture grades. */
export const OBSERVABILITY_LABEL: Record<ObservabilityGrade, string> = {
  high: "Clear",
  moderate: "Fair",
  low: "Rough",
  unmeasurable: "Not visible",
  refused: "Not measured",
};

export const PHASE_ORDER: MetricPhase[] = ["runup", "bfc", "ffc", "release", "follow_through", "ball", "timing", "session"];

export const PHASE_LABEL: Record<MetricPhase, string> = {
  runup: "Run-up",
  bfc: "Back-foot landing",
  ffc: "Front-foot landing",
  release: "Release",
  follow_through: "Follow-through",
  ball: "Ball",
  timing: "Timing",
  session: "Session",
};

/** Broadcast length zones from the batter's stumps (spec 11.3), labelled as a convention. */
export const LENGTH_ZONES: Array<{ id: LengthZone; label: string; from_m: number; to_m: number }> = [
  { id: "yorker", label: "Yorker", from_m: 0, to_m: 2 },
  { id: "full", label: "Full", from_m: 2, to_m: 6 },
  { id: "good", label: "Good length", from_m: 6, to_m: 8 },
  { id: "short_of_good", label: "Short of a length", from_m: 8, to_m: 10 },
  { id: "short", label: "Short", from_m: 10, to_m: Infinity },
];
export const LENGTH_ZONE_NOTE = "Length zones follow the broadcast convention, measured from the batter's stumps.";

export const ARM_LABEL = { right: "Right-arm", left: "Left-arm" } as const;
export const ARM_SHORT = { right: "R", left: "L" } as const;

/** Age-band codes the server understands (constants.AGE_BAND_LABELS), in order. */
export const AGE_BANDS = ["u11", "u13", "u15", "u17", "u19", "adult"] as const;

export const AGE_BAND_LABEL: Record<string, string> = {
  u11: "11 and under",
  u13: "12 and 13",
  u15: "14 and 15",
  u17: "16 and 17",
  u19: "18 and 19",
  adult: "Adult (20 and over)",
};

/** Short form for chips ("U15", "Adult"). */
export function ageBandShort(band: string | null | undefined): string {
  if (!band) return "Age not set";
  const b = band.toLowerCase();
  return b === "adult" ? "Adult" : /^u\d+$/.test(b) ? b.toUpperCase() : band;
}

export function ageBandLabel(band: string | null | undefined): string {
  if (!band) return "Age not set";
  return AGE_BAND_LABEL[band.toLowerCase()] ?? band;
}

/** Spec 4: these words never appear in the UI. Exported so tests and copy reviews can check against it. */
export const BANNED_WORDS = ["illegal", "chucking", "invalid", "diagnosis", "injury risk", "score out of 100", "streak"];

/** The ICC sentence, never truncated (spec 8.4, 9.7). */
export const ICC_ELBOW_SENTENCE =
  "Elbow legality: not assessed. ICC rules need accredited 3D lab testing (at least 250 Hz optical motion capture).";

/** The ICC elbow verdict is permanently refused (AGENTS.md 1.2): never a focus, drill target or chart. */
export const isRefusedMetric = (key: string) => /^icc_|elbow_legality/i.test(key);

/** Research-aware vocabulary bound to the user's toggle. */
export function useVocabulary() {
  const research = useResearchView();
  return {
    research,
    event: (key: EventKey, titleCase = false) => eventLabel(key, research, titleCase),
    eventChip: (key: EventKey) => eventChip(key, research),
    view: (view: BallView) => VIEW_LABEL[view],
    grade: (grade: CaptureCheckGrade) => GRADE_LABEL[grade],
    phase: (phase: MetricPhase) => PHASE_LABEL[phase],
  };
}
