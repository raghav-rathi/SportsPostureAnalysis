import { useHealth } from "../lib/queries";
import type { HealthResponse } from "../lib/types";

export type EngineState = "gpu_ready" | "gpu_busy" | "warming" | "cpu_only" | "engine_error" | "offline" | "checking";

export function engineState(health: HealthResponse | undefined, failed: boolean): EngineState {
  if (failed) return "offline";
  if (!health) return "checking";
  const w = health.gpu_worker;
  if (health.pose_engine === "local_nlf_model") return "gpu_ready";
  if (w.configured && w.reachable) {
    if (w.status === "ready") return "gpu_ready";
    if (w.status === "busy") return "gpu_busy";
    if (w.status === "cold" || w.status === "loading") return "warming";
    if (w.status === "error") return "engine_error";
    return "warming";
  }
  return "cpu_only";
}

/** Green only when new clips can be analysed; every other state is ink or grey and the label says why. */
export const ENGINE_COPY: Record<EngineState, { label: string; detail: string; dot: string }> = {
  gpu_ready: { label: "GPU ready", detail: "New clips can be analysed now.", dot: "bg-positive" },
  gpu_busy: { label: "GPU busy", detail: "The engine is analysing another clip. New uploads wait in the queue.", dot: "bg-positive" },
  warming: { label: "GPU warming up", detail: "The pose engine is loading. The first clip takes longer.", dot: "bg-ink-1" },
  cpu_only: {
    label: "CPU only",
    detail: "No pose engine is connected. You can review saved balls and samples, but new clips cannot be analysed.",
    dot: "bg-ink-4",
  },
  engine_error: { label: "Engine error", detail: "The pose engine reported an error. Check its terminal output.", dot: "bg-ink-1" },
  offline: { label: "Studio offline", detail: "Cannot reach the studio server. Check that it is running.", dot: "bg-ink-1" },
  checking: { label: "Checking engine", detail: "Asking the studio which engine is available.", dot: "bg-line-2" },
};

export function useEngineState() {
  const q = useHealth();
  return { state: engineState(q.data, q.isError), health: q.data };
}
