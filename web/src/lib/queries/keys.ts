/**
 * Query keys for every resource. Prefix keys (`qk.deliveries.all`) invalidate a whole family.
 */
import type { BowlingArm, LibraryQuery } from "../types";

export const qk = {
  health: ["health"] as const,
  overview: ["overview"] as const,
  /**
   * Studio v7 learn data (guide, ball review, next step), nested under the overview prefix on purpose: every
   * mutation that refreshes the overview (a new or deleted ball, a recompute, a plan change) also refreshes these.
   * `qk.learn.all` refreshes all three after a self-check or a finished review.
   */
  learn: {
    all: ["overview", "learn"] as const,
    guide: (bowlerId: string | null, arm: BowlingArm | null) => ["overview", "learn", "guide", bowlerId, arm] as const,
    review: (deliveryId: string) => ["overview", "learn", "review", deliveryId] as const,
    nextStep: (bowlerId: string) => ["overview", "learn", "next-step", bowlerId] as const,
  },
  bowlers: {
    all: ["bowlers"] as const,
    list: () => ["bowlers", "list"] as const,
    detail: (id: string) => ["bowlers", "detail", id] as const,
    progress: (id: string, q: { cursor?: string; limit?: number } = {}) => ["bowlers", "progress", id, q] as const,
    spell: (id: string, sessionId: string) => ["bowlers", "spell", id, sessionId] as const,
  },
  workload: {
    all: ["workload"] as const,
    bowler: (id: string) => ["workload", id] as const,
  },
  plan: {
    all: ["plan"] as const,
    bowler: (id: string) => ["plan", id] as const,
  },
  library: {
    all: ["library"] as const,
    list: (q: LibraryQuery) => ["library", q] as const,
  },
  sessions: {
    all: ["sessions"] as const,
    list: () => ["sessions", "list"] as const,
    summary: (id: string) => ["sessions", "summary", id] as const,
  },
  deliveries: {
    all: ["deliveries"] as const,
    detail: (id: string) => ["deliveries", "detail", id] as const,
    baseline: (id: string, n: number) => ["deliveries", "baseline", id, n] as const,
    ballSuggest: (id: string) => ["deliveries", "ball-suggest", id] as const,
    notes: (id: string) => ["deliveries", "notes", id] as const,
    annotations: (id: string) => ["deliveries", "annotations", id] as const,
  },
  jobs: {
    detail: (id: string) => ["jobs", id] as const,
  },
  compare: (a: string, b: string) => ["compare", a, b] as const,
  archetypes: (arm: string) => ["archetypes", arm] as const,
  dictionary: ["dictionary"] as const,
  drills: ["drills"] as const,
  squad: ["squad"] as const,
  deleted: ["deleted"] as const,
  fieldLog: (bowlerId: string) => ["field-log", bowlerId] as const,
  share: (token: string) => ["share", token] as const,
};
