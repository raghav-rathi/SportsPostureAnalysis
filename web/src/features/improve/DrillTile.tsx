import { useState } from "react";
import { href } from "../../app/router";
import type { Drill } from "../../lib/types";
import { Tag } from "../../ui";
import { DrillSchematic } from "./DrillSchematic";
import { LEVEL_LABEL, capitalise } from "./guide";

/** A drill card: schematic (plays on hover or focus), level stamp, title and one line. The whole card is the link. */
export function DrillTile({ drill, line, thisWeek }: { drill: Drill; line: string; thisWeek?: boolean }) {
  const [active, setActive] = useState(false);
  return (
    <a
      href={href.drill(drill.id)}
      onPointerEnter={() => setActive(true)}
      onPointerLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      className="card-surface group flex h-full min-w-0 flex-col gap-3 p-3 transition-shadow duration-fast ease-std hover:shadow-hover"
    >
      <DrillSchematic id={drill.schematic} compact playing={active} />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-label text-ink-1">{LEVEL_LABEL[drill.level]}</span>
        <span className="text-label text-ink-4">·</span>
        <span className="text-label text-ink-3">{drill.general ? "General" : capitalise(drill.body_area)}</span>
        {thisWeek ? <Tag className="ml-auto">This week</Tag> : null}
      </div>
      <div className="min-w-0">
        <span className="block text-base font-medium text-ink-1 group-hover:underline group-hover:underline-offset-4">{drill.title}</span>
        <span className="mt-0.5 block text-sm text-ink-3">{line}</span>
      </div>
    </a>
  );
}

/** The one line under a drill's title: what it teaches, or that it is a general drill. */
export function drillLine(drill: Drill, teaches: string[]): string {
  if (drill.general && !teaches.length) return `General drill: ${drill.body_area}.`;
  if (!teaches.length) return `Trains the ${drill.body_area}.`;
  return `${drill.general ? "General drill. " : ""}Helps with: ${teaches.join(", ").toLowerCase()}.`;
}
