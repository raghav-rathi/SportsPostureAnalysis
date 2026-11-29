import { useState } from "react";
import { Segmented } from "../Segmented";
import { seriesColour, type SeriesColour } from "./series";

export interface Phase {
  id: string;
  label: string;
  duration_ms: number;
  /** One standard deviation from frame quantisation and event timing. */
  sigma_ms?: number | null;
  colour?: SeriesColour;
}

export interface PhaseReference {
  id: string;
  mean_ms: number;
  sd_ms: number;
}

export interface StackedPhaseBarProps {
  /** Accessible name, e.g. "Phase durations for this ball". */
  ariaLabel: string;
  phases: Phase[];
  /** Published reference per phase id (e.g. Felton et al. 2019: 192 ± 31 ms and 103 ± 11 ms). */
  reference?: PhaseReference[];
  /** Citation printed under the reference row. */
  referenceLabel?: string;
  /** Controlled unit; omit to let the user toggle ms or %. */
  unit?: "ms" | "%";
}

const DEFAULT_COLOURS: SeriesColour[] = ["legs", "trunk", "arm", "wrist", "lead"];

/** Stacked horizontal bars of phase durations, this ball against a reference band, in ms or % of total. */
export function StackedPhaseBar({ ariaLabel, phases, reference, referenceLabel, unit: unitProp }: StackedPhaseBarProps) {
  const [unitState, setUnit] = useState<"ms" | "%">("ms");
  const unit = unitProp ?? unitState;
  const total = phases.reduce((s, p) => s + Math.max(0, p.duration_ms), 0);
  const refTotal = reference?.reduce((s, r) => s + r.mean_ms, 0) ?? 0;
  const scaleMax = unit === "%" ? 100 : Math.max(total, refTotal) * 1.1 || 1;
  const val = (ms: number, tot: number) => (unit === "%" ? (tot > 0 ? (ms / tot) * 100 : 0) : ms);
  const text = (ms: number, tot: number, sd?: number | null) =>
    unit === "%" ? `${Math.round(val(ms, tot))}%` : `${Math.round(ms)}${sd ? ` ± ${Math.round(sd)}` : ""} ms`;

  const row = (label: string, items: Array<{ id: string; label: string; ms: number; sd?: number | null; colour: SeriesColour }>, tot: number, hatched = false) => {
    let acc = 0;
    return (
      <div className="flex items-center gap-3">
        <span className="w-24 shrink-0 text-sm text-ink-2">{label}</span>
        <div className="relative h-8 flex-1 overflow-hidden rounded-chip bg-surface-3">
          {items.map((it) => {
            const left = (val(acc, tot) / scaleMax) * 100;
            const width = (val(it.ms, tot) / scaleMax) * 100;
            acc += it.ms;
            return (
              <div
                key={it.id}
                title={`${it.label}: ${text(it.ms, tot, it.sd)}`}
                className="absolute inset-y-0 flex items-center overflow-hidden border-r-2 border-surface-2 px-2"
                style={{
                  left: `${left}%`,
                  width: `${width}%`,
                  background: seriesColour(it.colour),
                  opacity: hatched ? 0.45 : 0.9,
                }}
              >
                <span className="truncate text-caption font-semibold text-surface-0">{text(it.ms, tot, it.sd)}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const items = phases.map((p, i) => ({ id: p.id, label: p.label, ms: p.duration_ms, sd: p.sigma_ms, colour: p.colour ?? DEFAULT_COLOURS[i % DEFAULT_COLOURS.length] }));
  const refItems = (reference ?? []).map((r) => {
    const i = phases.findIndex((p) => p.id === r.id);
    const p = phases[i];
    return { id: r.id, label: p?.label ?? r.id, ms: r.mean_ms, sd: r.sd_ms, colour: p?.colour ?? DEFAULT_COLOURS[Math.max(0, i) % DEFAULT_COLOURS.length] };
  });

  return (
    <figure aria-label={ariaLabel} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-2">
          {items.map((it) => (
            <span key={it.id} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: seriesColour(it.colour) }} />
              {it.label}
            </span>
          ))}
        </div>
        {unitProp === undefined ? (
          <Segmented size="sm" label="Units" value={unit} onChange={setUnit} options={[{ value: "ms", label: "ms" }, { value: "%", label: "%" }]} />
        ) : null}
      </div>
      {row("This ball", items, total)}
      {refItems.length > 0 ? row("Reference", refItems, refTotal, true) : null}
      {referenceLabel ? <figcaption className="text-caption text-ink-3">{referenceLabel}</figcaption> : null}
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {items.map((it) => (
            <tr key={it.id}>
              <th scope="row">{it.label}</th>
              <td>{text(it.ms, total, it.sd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
