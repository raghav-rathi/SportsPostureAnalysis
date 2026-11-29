import { useHealth } from "../lib/queries";
import type { HealthResponse } from "../lib/types";
import { cx } from "../ui";
import { Tooltip } from "../ui";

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

export const ENGINE_COPY: Record<EngineState, { label: string; detail: string; dot: string }> = {
  gpu_ready: { label: "GPU ready", detail: "New clips can be analysed now.", dot: "bg-positive" },
  gpu_busy: { label: "GPU busy", detail: "The engine is analysing another clip. New uploads wait in the queue.", dot: "bg-positive" },
  warming: { label: "GPU warming up", detail: "The pose engine is loading. The first clip takes longer.", dot: "bg-warning" },
  cpu_only: {
    label: "CPU only",
    detail: "No pose engine is connected. You can review saved balls and samples, but new clips cannot be analysed.",
    dot: "bg-ink-3",
  },
  engine_error: { label: "Engine error", detail: "The pose engine reported an error. Check its terminal output.", dot: "bg-negative" },
  offline: { label: "Studio offline", detail: "Cannot reach the studio server. Check that it is running.", dot: "bg-negative" },
  checking: { label: "Checking engine", detail: "Asking the studio which engine is available.", dot: "bg-ink-4" },
};

export function useEngineState() {
  const q = useHealth();
  return { state: engineState(q.data, q.isError), health: q.data };
}

/** Status dot with label (expanded rail) or dot only (collapsed rail), polled from /api/health. */
export function EngineStatus({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { state, health } = useEngineState();
  const copy = ENGINE_COPY[state];
  const device = health?.gpu_worker.gpu?.device_name;
  const content = (
    <span
      tabIndex={0}
      role="status"
      aria-label={`Engine: ${copy.label}`}
      className={cx("inline-flex min-h-target items-center gap-2 rounded-control px-3 text-sm text-ink-2", compact && "justify-center px-0", className)}
    >
      <span className={cx("h-2 w-2 shrink-0 rounded-full", copy.dot)} aria-hidden="true" />
      {compact ? null : <span className="truncate">{copy.label}</span>}
    </span>
  );
  return (
    <Tooltip content={`${copy.label}. ${copy.detail}${device ? ` (${device})` : ""}`} placement={compact ? "right-start" : "top"}>
      {content}
    </Tooltip>
  );
}
