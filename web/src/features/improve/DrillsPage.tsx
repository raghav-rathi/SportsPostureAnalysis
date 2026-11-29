import { useMemo } from "react";
import { usePageMeta } from "../../app/pageMeta";
import { useQueryParam } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { useDrills, useGuide, usePlan } from "../../lib/queries";
import type { Drill } from "../../lib/types";
import { Button, EmptyState, ErrorState, Segmented, Select, Skeleton } from "../../ui";
import { DrillTile, drillLine } from "./DrillTile";
import { drillLinks, orderedPhases } from "./guide";

const LEVELS = ["all", "1", "2", "3", "4"] as const;
type LevelFilter = (typeof LEVELS)[number];

/** The drill library (spec 5.3): filter by lesson and level. General warm-ups and conditioning sit in their own group. */
export default function DrillsPage() {
  usePageMeta({
    title: "Drill library",
    eyebrow: "Drills",
    description: "Drills for each part of the action, from level 1 up. Each one says when to move on.",
  });
  const { bowler } = useCurrentBowler();
  const drills = useDrills();
  const guide = useGuide(bowler?.id ?? null, bowler?.bowling_arm ?? null);
  const plan = usePlan(bowler?.id);
  const [lesson, setLesson] = useQueryParam<string>("lesson", "");
  const [level, setLevel] = useQueryParam<LevelFilter>("level", "all", LEVELS);
  const links = useMemo(() => drillLinks(guide.data), [guide.data]);

  if (drills.isLoading || guide.isLoading) {
    return (
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))" }} aria-busy="true" aria-label="Loading">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} height={220} className="rounded-card" />
        ))}
      </div>
    );
  }
  if (drills.error) return <ErrorState error={drills.error} onRetry={() => drills.refetch()} />;

  const all = drills.data ?? [];
  const phases = guide.data ? orderedPhases(guide.data) : [];
  const assigned = new Set((plan.data?.drills ?? []).map((d) => d.drill_id));
  const levelOk = (d: Drill) => level === "all" || String(d.level) === level;
  const inLesson = (d: Drill) => !lesson || links.get(d.id)?.phases.has(lesson);
  const technique = lesson === "general" ? [] : all.filter((d) => !d.general && levelOk(d) && inLesson(d));
  // General drills keep their own group; a lesson filter still shows the general drills that lesson uses.
  const general = all.filter((d) => d.general && levelOk(d) && (lesson === "general" || !lesson || inLesson(d)));
  const line = (d: Drill) => drillLine(d, (links.get(d.id)?.checkpoints ?? []).map((c) => c.title));
  const filtered = lesson !== "" || level !== "all";

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Lesson"
          value={lesson}
          onChange={(e) => setLesson(e.target.value || null)}
          options={[{ value: "", label: "All lessons" }, ...phases.map((p) => ({ value: p.id, label: p.title })), { value: "general", label: "General drills" }]}
          containerClassName="w-full sm:w-56"
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-ink-3">Level</span>
          <Segmented<LevelFilter>
            label="Level"
            value={level}
            onChange={(v) => setLevel(v)}
            options={[
              { value: "all", label: "All" },
              { value: "1", label: "1", ariaLabel: "Level 1" },
              { value: "2", label: "2", ariaLabel: "Level 2" },
              { value: "3", label: "3", ariaLabel: "Level 3" },
              { value: "4", label: "4", ariaLabel: "Level 4" },
            ]}
          />
        </div>
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              setLesson(null);
              setLevel(null);
            }}
          >
            Clear
          </Button>
        ) : null}
      </div>

      {lesson !== "general" ? (
        <section aria-labelledby="technique-title">
          <h2 id="technique-title" className="text-title text-ink-1">
            Technique drills
          </h2>
          <p className="mt-1 text-base text-ink-3">Each one trains a part of the action you can see on video.</p>
          <div className="mt-5">
            {technique.length ? (
              <Grid drills={technique} line={line} assigned={assigned} />
            ) : (
              <EmptyState
                compact
                title="No drill matches"
                body="Try another level, or see every drill for this lesson."
                action={
                  <Button variant="secondary" size="sm" onClick={() => setLevel(null)}>
                    Show every level
                  </Button>
                }
              />
            )}
          </div>
        </section>
      ) : null}

      {general.length || lesson === "general" || !lesson ? (
        <section aria-labelledby="general-title">
          <h2 id="general-title" className="text-title text-ink-1">
            General drills
          </h2>
          <p className="mt-1 max-w-[70ch] text-base text-ink-3">Warm-ups and conditioning. They suit every session, or train something video cannot measure.</p>
          <div className="mt-5">
            {general.length ? (
              <Grid drills={general} line={line} assigned={assigned} />
            ) : (
              <EmptyState
                compact
                title="No general drill at this level"
                action={
                  <Button variant="secondary" size="sm" onClick={() => setLevel(null)}>
                    Show every level
                  </Button>
                }
              />
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Grid({ drills, line, assigned }: { drills: Drill[]; line: (d: Drill) => string; assigned: Set<string> }) {
  return (
    <ul className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))" }}>
      {[...drills]
        .sort((a, b) => a.level - b.level)
        .map((d) => (
          <li key={d.id}>
            <DrillTile drill={d} line={line(d)} thisWeek={assigned.has(d.id)} />
          </li>
        ))}
    </ul>
  );
}
