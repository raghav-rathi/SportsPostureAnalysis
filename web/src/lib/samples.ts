/**
 * The sample balls the app offers to a newcomer: one real side-on clip, the behind-the-bowler clip and the
 * two-phone sample, plus the best side-on sample to open as a first review (`reviewId`).
 * The overview lists the samples (with real or synthetic); the library cards add the view, the grade and the frame rate.
 */
import { useMemo } from "react";
import { useLibrary, useOverview } from "./queries";
import type { BallCard, BallView, OverviewSample } from "./types";

export interface SampleBall {
  card: BallCard;
  kind: OverviewSample["kind"];
  /** The whole frame at release (landscape), which suits a wide card better than the bowler-cropped portrait thumbnail. */
  frameUrl: string | null;
}

export interface SamplePick {
  slot: "side_on" | "behind" | "dual";
  title: string;
  /** One plain sentence on what the sample shows. */
  body: string;
  ball: SampleBall;
}

const GRADE_RANK: Record<string, number> = { clear: 0, fair: 1, rough: 2, unusable: 3 };

function best(pool: SampleBall[], view: BallView, preferReal: boolean): SampleBall | null {
  const usable = pool.filter((s) => s.card.usable && s.card.view === view);
  const real = preferReal ? usable.filter((s) => s.kind === "real") : [];
  // Clearest view first, then the newest.
  return (
    [...(real.length ? real : usable)].sort(
      (a, b) => (GRADE_RANK[a.card.grade] ?? 9) - (GRADE_RANK[b.card.grade] ?? 9) || b.card.created_at.localeCompare(a.card.created_at)
    )[0] ?? null
  );
}

export function useSampleBalls() {
  const overview = useOverview();
  // Samples are seeded before any ball of the user's, so the oldest page holds them.
  const library = useLibrary({ include_samples: true, sort: "oldest", limit: 50 });
  const balls = useMemo<SampleBall[]>(() => {
    const listed = new Map((overview.data?.samples ?? []).map((s) => [s.delivery_id, s]));
    return (library.data?.items ?? [])
      .filter((c) => c.is_sample && listed.has(c.id))
      .map((card) => ({ card, kind: listed.get(card.id)!.kind, frameUrl: listed.get(card.id)!.thumbnail_url }));
  }, [overview.data, library.data]);

  const picks = useMemo<SamplePick[]>(() => {
    const out: SamplePick[] = [];
    const side = best(balls, "side_on", true);
    const behind = best(balls, "behind", false);
    const dual = best(balls, "fused", false);
    if (side)
      out.push({
        slot: "side_on",
        title: "Side-on at the nets",
        body: side.kind === "real" ? "A real net session filmed side-on in slow motion. The best view for the body." : "A side-on ball in slow motion. The best view for the body.",
        ball: side,
      });
    if (behind) out.push({ slot: "behind", title: "Behind the bowler", body: "Filmed from behind the stumps, with a ball flight you can measure.", ball: behind });
    if (dual) out.push({ slot: "dual", title: "Two phones together", body: "Side-on and behind on the same ball, joined into one 3D body.", ball: dual });
    return out;
  }, [balls]);

  return {
    picks,
    /** The best side-on sample to open as a first review. */
    reviewId: picks.find((p) => p.slot === "side_on")?.ball.card.id ?? balls.find((s) => s.card.usable)?.card.id ?? null,
    isLoading: overview.isLoading || library.isLoading,
  };
}
