/**
 * Bowler re-track tap mode. Shows every tracked person's box on the current frame; a tap sends that frame
 * and point as a hard tracking constraint, then polls the job and refreshes the ball when it finishes.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "../../../lib/api";
import { useJob } from "../../../lib/queries";
import type { TelemetryV2 } from "../../../lib/types";
import { toast } from "../../../ui";

export interface RetrackState {
  active: boolean;
  start: () => void;
  cancel: () => void;
  /** Boxes on this frame, in source pixels. */
  boxesAt: (frame: number) => Array<{ xyxy: [number, number, number, number]; selected?: boolean }>;
  onTap: (videoPx: [number, number], frame: number) => void;
  busy: boolean;
  progressText: string | null;
  /** Cache-buster for the video and frame URLs: the last finished re-track job (it rewrites the proxy), or "". */
  mediaVersion: string;
}

export function useRetrack(id: string, telemetry: TelemetryV2 | null, refresh: () => Promise<void>): RetrackState {
  const [active, setActive] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [mediaVersion, setMediaVersion] = useState("");
  const job = useJob(jobId);

  useEffect(() => {
    const j = job.data;
    if (!j || !jobId) return;
    if (j.status === "done") {
      setJobId(null);
      setMediaVersion(jobId);
      void refresh().then(() => toast({ title: "Bowler re-tracked", description: "The analysis now follows the person you tapped.", tone: "success" }));
    } else if (j.status === "failed" || j.status === "cancelled") {
      setJobId(null);
      toast({ title: "Re-tracking did not finish", description: j.error?.message ?? j.message ?? "Try tapping the bowler on a clearer frame.", tone: "error" });
    }
  }, [job.data, jobId, refresh]);

  const boxesAt = useCallback(
    (frame: number) => {
      if (!telemetry) return [];
      const per = telemetry.all_track_boxes;
      const tracks = telemetry.all_tracks ?? [];
      if (per && per.length) {
        return per
          .map((row, k) => ({ b: row?.[frame] ?? null, selected: !!tracks[k]?.is_selected }))
          .filter((x): x is { b: [number, number, number, number]; selected: boolean } => !!x.b)
          .map((x) => ({ xyxy: x.b, selected: x.selected }));
      }
      return tracks.map((t) => ({ xyxy: t.box_xyxy, selected: t.is_selected }));
    },
    [telemetry]
  );

  const onTap = useCallback(
    (px: [number, number], frame: number) => {
      if (!telemetry || sending) return;
      const xy: [number, number] = [px[0] / Math.max(1, telemetry.width), px[1] / Math.max(1, telemetry.height)];
      if (xy[0] < 0 || xy[0] > 1 || xy[1] < 0 || xy[1] > 1) return;
      setSending(true);
      api.deliveries
        .retrackBowler(id, { xy_norm: xy, frame_idx: frame })
        .then((res) => {
          setActive(false);
          setJobId(res.job_id);
          toast({ title: "Re-tracking the bowler", description: "This takes about a minute on the GPU worker." });
        })
        .catch((err) => toast({ title: "Could not start re-tracking", description: errorMessage(err), tone: "error" }))
        .finally(() => setSending(false));
    },
    [id, telemetry, sending]
  );

  const progressText = useMemo(() => {
    const j = job.data;
    if (!jobId) return null;
    if (!j) return "Re-tracking the bowler";
    return `${j.message || "Re-tracking the bowler"}${j.progress ? ` (${Math.round(j.progress * 100)}%)` : ""}`;
  }, [job.data, jobId]);

  return {
    active,
    start: () => setActive(true),
    cancel: () => setActive(false),
    boxesAt,
    onTap,
    busy: sending || !!jobId,
    progressText,
    mediaVersion,
  };
}
