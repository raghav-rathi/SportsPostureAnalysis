import { useState } from "react";
import { href } from "../../app/router";
import type { Drill } from "../../lib/types";
import { Button, EmptyState, Section, Segmented, Select, Tag, cx } from "../../ui";
import { DrillSchematic } from "./DrillSchematic";
import { LEVEL_LABEL, capitalise } from "./DrillCard";

type LevelFilter = "all" | "1" | "2" | "3" | "4";

/** The drill library (spec 7.7): body-area and level filters; general warm-ups sit in their own group. */
export function DrillLibrary({ drills, selectedId, assigned }: { drills: Drill[]; selectedId: string | null; assigned: Set<string> }) {
  const [area, setArea] = useState("");
  const [level, setLevel] = useState<LevelFilter>("all");
  const technique = drills.filter((d) => !d.general);
  const general = drills.filter((d) => d.general);
  const areas = [...new Set(technique.map((d) => d.body_area))].sort();
  const match = (d: Drill) => (!area || d.body_area === area) && (level === "all" || String(d.level) === level);
  const shown = technique.filter(match);
  const shownGeneral = general.filter((d) => level === "all" || String(d.level) === level);

  return (
    <Section id="library" title="Drill library" description="Technique drills are matched to measured numbers. Each opens with its steps, cues and exit criterion.">
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Select
          label="Body area"
          placeholder="All areas"
          value={area}
          onChange={(e) => setArea(e.target.value)}
          options={areas.map((a) => ({ value: a, label: capitalise(a) }))}
          containerClassName="min-w-[180px]"
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink-2">Level</span>
          <Segmented<LevelFilter>
            label="Level"
            value={level}
            onChange={setLevel}
            options={[
              { value: "all", label: "All" },
              { value: "1", label: "L1" },
              { value: "2", label: "L2" },
              { value: "3", label: "L3" },
              { value: "4", label: "L4" },
            ]}
          />
        </div>
        {area || level !== "all" ? (
          <Button
            variant="ghost"
            onClick={() => {
              setArea("");
              setLevel("all");
            }}
          >
            Clear
          </Button>
        ) : null}
      </div>
      {shown.length ? (
        <Grid drills={shown} selectedId={selectedId} assigned={assigned} />
      ) : (
        <EmptyState compact title="No drills match" body="Try another body area or level." />
      )}

      <div className="mt-10">
        <h3 className="text-title text-ink-1">General drills, warm-ups and conditioning</h3>
        <p className="mt-1 max-w-[70ch] text-base text-ink-3">Not suggested by any measured number, either because they suit every session or because video can't measure what they train.</p>
        <div className="mt-4">
          {shownGeneral.length ? <Grid drills={shownGeneral} selectedId={selectedId} assigned={assigned} /> : <EmptyState compact title="None at this level" />}
        </div>
      </div>
    </Section>
  );
}

function Grid({ drills, selectedId, assigned }: { drills: Drill[]; selectedId: string | null; assigned: Set<string> }) {
  const [active, setActive] = useState<string | null>(null);
  return (
    <ul className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))" }}>
      {drills.map((d) => (
        <li key={d.id}>
          <a
            href={href.train({ drill: d.id })}
            aria-current={d.id === selectedId ? "true" : undefined}
            onPointerEnter={() => setActive(d.id)}
            onPointerLeave={() => setActive((cur) => (cur === d.id ? null : cur))}
            onFocus={() => setActive(d.id)}
            onBlur={() => setActive((cur) => (cur === d.id ? null : cur))}
            className={cx(
              "card-surface group flex h-full flex-col gap-3 p-3 transition-colors duration-fast ease-std hover:border-line-3",
              d.id === selectedId && "border-accent-line/60"
            )}
          >
            <DrillSchematic id={d.schematic} compact playing={active === d.id} />
            <div className="flex flex-wrap gap-1.5">
              <Tag>{LEVEL_LABEL[d.level]}</Tag>
              <Tag>{capitalise(d.body_area)}</Tag>
              {assigned.has(d.id) ? <Tag tone="accent">This week</Tag> : null}
            </div>
            <span className="text-base font-medium text-ink-1 group-hover:underline">{d.title}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
