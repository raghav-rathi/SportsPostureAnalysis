import { seriesColour, type SeriesColour } from "./series";

export interface LegendItem {
  label: string;
  colour: SeriesColour;
  dashed?: boolean;
}

/** Chart legend: swatch plus label, with an optional note such as "Shaded: likely range". */
export function Legend({ items, note }: { items: LegendItem[]; note?: string }) {
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-2">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <svg width="16" height="8" aria-hidden="true">
            <line x1="0" x2="16" y1="4" y2="4" stroke={seriesColour(it.colour)} strokeWidth="2.5" strokeDasharray={it.dashed ? "4 3" : undefined} />
          </svg>
          {it.label}
        </span>
      ))}
      {note ? <span className="text-ink-3">{note}</span> : null}
    </div>
  );
}
