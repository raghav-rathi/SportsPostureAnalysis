import type { WeekStatus, WorkloadLog, WorkloadLogRequest } from "../../lib/types";
import type { TagTone } from "../../ui";

/** Plain words for the backend's rule status. The status itself always comes from the server. */
export function ruleStatusWord(status: string): { word: string; tone: TagTone } {
  switch (status) {
    case "within":
      return { word: "Within", tone: "positive" };
    case "over":
    case "over_max":
      return { word: "Over", tone: "warning" };
    case "above":
    case "above_target":
      return { word: "Above the target band", tone: "neutral" };
    case "below":
      return { word: "Below the suggested band", tone: "neutral" };
    case "not_logged":
      return { word: "Not logged yet", tone: "neutral" };
    default:
      return { word: "Not known", tone: "neutral" };
  }
}

export function weekStatusWord(status: WeekStatus): { word: string; tone: TagTone } {
  switch (status) {
    case "within":
      return { word: "Within the guideline", tone: "positive" };
    case "over":
      return { word: "Over the guideline", tone: "warning" };
    case "under":
      return { word: "Below the suggested band", tone: "neutral" };
    default:
      return { word: "No published limit", tone: "neutral" };
  }
}

/** Source dates arrive as "2025-05-08" or "2026-04". */
export function formatSourceDate(date: string): string {
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (full) return new Date(Number(full[1]), Number(full[2]) - 1, Number(full[3])).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const month = /^(\d{4})-(\d{2})$/.exec(date);
  if (month) return new Date(Number(month[1]), Number(month[2]) - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  return date;
}

export const SESSION_TYPE_LABEL: Record<string, string> = {
  net: "Nets",
  nets: "Nets",
  match: "Match",
  training: "Training",
};

export function sessionTypeLabel(t: string): string {
  return SESSION_TYPE_LABEL[t.toLowerCase()] ?? t.charAt(0).toUpperCase() + t.slice(1);
}

/** The request that recreates a removed log (Undo after a delete). */
export function logToRequest(log: WorkloadLog): WorkloadLogRequest {
  return {
    log_date: log.log_date,
    deliveries_count: log.deliveries_count,
    session_type: log.session_type,
    notes: log.notes,
    rpe: log.rpe,
    spells: log.spells ?? null,
    intensity: log.intensity ?? null,
    max_spell_balls: log.max_spell_balls ?? null,
    soreness_lumbar: log.soreness_lumbar ?? null,
    fatigue_level: log.fatigue_level ?? null,
    pain_when_bowling: !!log.pain_when_bowling,
  };
}

/** Same sentence the server returns as `referral_text`, shown as soon as "Yes" is picked, before saving. */
export const PAIN_REFERRAL_FALLBACK =
  "You reported pain when bowling. Cricket Australia and the England and Wales Cricket Board (ECB) advise stopping fast bowling and seeing a sports physiotherapist or doctor. This app cannot assess pain or injury, so it has paused its workload tips.";

/** A governing body's name: spelled out on its first mention on a screen ("England and Wales Cricket Board (ECB)"), short after. */
export function boardName(body: string, first: boolean): string {
  return first && body === "ECB" ? "England and Wales Cricket Board (ECB)" : body;
}
