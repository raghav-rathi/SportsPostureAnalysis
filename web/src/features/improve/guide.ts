/**
 * Helpers that join the action guide (GET /api/learn/guide), the drill library and the plan. Pure functions only:
 * every status word and change verdict still comes from the backend.
 */
import { isoLocalDate } from "../../lib/format";
import { weekOf } from "./plannedDays";
import type { ActionGuide, Drill, EvidenceStrength, GuideCheckpoint, GuideFilmSection, GuidePhase, PlanFocus, PlanLogEntry } from "../../lib/types";
import { isRefusedMetric } from "../../lib/vocabulary";

export const orderedPhases = (guide: ActionGuide): GuidePhase[] => [...guide.phases].sort((a, b) => a.order - b.order);

export const checkpointById = (guide: ActionGuide, id: string | null | undefined): GuideCheckpoint | null =>
  id ? guide.checkpoints.find((c) => c.id === id) ?? null : null;

export const phaseCheckpoints = (guide: ActionGuide, phase: GuidePhase): GuideCheckpoint[] =>
  phase.checkpoint_ids.map((id) => checkpointById(guide, id)).filter((c): c is GuideCheckpoint => c !== null);

/** The checkpoint a focus belongs to: its own `checkpoint_id`, else the first checkpoint that measures its metric. */
export function focusCheckpoint(guide: ActionGuide, focus: PlanFocus): GuideCheckpoint | null {
  return checkpointById(guide, focus.checkpoint_id) ?? guide.checkpoints.find((c) => c.metric_keys.includes(focus.metric_key)) ?? null;
}

/** The metric a focus on this checkpoint is tracked by: the preferred key when the checkpoint has it, else its first. */
export function focusMetricKey(cp: GuideCheckpoint, preferred?: string | null): string | null {
  const allowed = cp.metric_keys.filter((k) => !isRefusedMetric(k));
  if (preferred && allowed.includes(preferred)) return preferred;
  return allowed[0] ?? null;
}

/** A checkpoint can be a focus only when it has a measurement that is not refused. */
export const canFocus = (cp: GuideCheckpoint): boolean => focusMetricKey(cp) !== null;

/** Drills for a checkpoint in ladder order: level 1 first, the guide's order within a level. */
export function checkpointDrills(cp: GuideCheckpoint, drills: Drill[]): Drill[] {
  const byId = new Map(drills.map((d) => [d.id, d]));
  return cp.drill_ids
    .map((id, i) => ({ d: byId.get(id), i }))
    .filter((x): x is { d: Drill; i: number } => !!x.d)
    .sort((a, b) => a.d.level - b.d.level || a.i - b.i)
    .map((x) => x.d);
}

/** Drills that train a metric when the focus has no checkpoint (a v6 focus). */
export function metricDrills(metricKey: string, drills: Drill[]): Drill[] {
  return drills.filter((d) => !d.general && d.focus_metric_keys.includes(metricKey)).sort((a, b) => a.level - b.level);
}

/** For each drill id: the lessons (phases) and checkpoints that use it. */
export type DrillLinks = Map<string, { phases: Set<string>; checkpoints: GuideCheckpoint[] }>;

export function drillLinks(guide: ActionGuide | undefined): DrillLinks {
  const out: DrillLinks = new Map();
  for (const cp of guide?.checkpoints ?? []) {
    for (const id of cp.drill_ids) {
      const entry = out.get(id) ?? { phases: new Set<string>(), checkpoints: [] };
      entry.phases.add(cp.phase_id);
      entry.checkpoints.push(cp);
      out.set(id, entry);
    }
  }
  return out;
}

/**
 * The tag that says where a focus came from: MEASURED, COACH, or for the bowler's own pick "YOUR EYE" when they
 * marked that checkpoint "Needs work" (on any ball), otherwise "YOUR CHOICE". `guide` may still be loading.
 */
export function focusSourceLabel(focus: PlanFocus, guide: ActionGuide | null | undefined): string {
  if (focus.source === "measured") return "Measured";
  if (focus.source === "coach") return "Coach";
  const cp = guide ? focusCheckpoint(guide, focus) : null;
  return cp && guide?.latest[cp.id]?.self_check?.answer === "needs_work" ? "Your eye" : "Your choice";
}

export const STRENGTH_WORDS: Record<EvidenceStrength, string> = {
  strong: "Strong evidence: several studies point the same way.",
  mixed: "Mixed evidence: studies do not all agree.",
  limited: "Limited evidence: only a few small studies.",
  convention: "Coaching practice: no study has tested this yet.",
};

/** Short "how to unlock" hints for a row's state column. The full sentence is in the lesson. */
export const UNLOCK_SHORT: Record<GuideFilmSection, string> = {
  side_on: "Needs a side-on camera",
  behind: "Needs a camera behind",
  front_on: "Needs a front-on camera",
  dual: "Needs two phones",
  fps: "Needs slow motion",
  calibration: "Needs the pitch marked out",
  framing: "Needs the whole body in frame",
};

export const LEVEL_LABEL: Record<number, string> = { 1: "Level 1", 2: "Level 2", 3: "Level 3", 4: "Level 4" };

export const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The first sentence of a paragraph. */
export function firstSentence(text: string): string {
  const m = text.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : text).trim();
}

/** Practice this week for one drill, in plain words. */
export function weekPractice(logs: PlanLogEntry[], drillId: string): { text: string; doneToday: boolean } {
  const week = weekOf();
  const today = isoLocalDate();
  const mine = logs.filter((l) => l.drill_id === drillId && l.date >= week[0] && l.date <= week[6]);
  const days = new Set(mine.map((l) => l.date)).size;
  const reps = mine.reduce((s, l) => s + l.reps, 0);
  const doneToday = mine.some((l) => l.date === today);
  if (!days) return { text: "Not done yet this week", doneToday };
  return { text: `Done on ${days} day${days === 1 ? "" : "s"} this week, ${reps} rep${reps === 1 ? "" : "s"} in all`, doneToday };
}
