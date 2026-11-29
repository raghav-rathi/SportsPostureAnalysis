import { useMemo } from "react";
import { area, line } from "d3-shape";
import { ChartFrame, ChartTooltip, type ChartEvent } from "./ChartFrame";
import { Legend } from "./Legend";
import { extent, seriesColour, type SeriesColour } from "./series";

export interface TimePoint {
  x: number;
  y: number | null;
  /** One standard deviation; the band shows y plus or minus `bandK * sigma`. */
  sigma?: number | null;
}

export interface TimeSeriesLine {
  id: string;
  label: string;
  colour: SeriesColour;
  points: TimePoint[];
  dashed?: boolean;
}

export interface TimeSeriesProps {
  ariaLabel: string;
  series: TimeSeriesLine[];
  height?: number;
  xLabel?: string;
  yLabel?: string;
  /** Unit appended to tooltip values. */
  unit?: string;
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  yDomain?: [number, number];
  events?: ChartEvent[];
  playhead?: number | null;
  onSeek?: (x: number) => void;
  /** Band half-width in sigmas; 1.96 gives a 95% band. */
  bandK?: number;
  legend?: boolean;
}

/** Lines with a sigma band, event lines and a playhead. Gaps where y is null are left open. */
export function TimeSeries({
  ariaLabel,
  series,
  height = 200,
  xLabel,
  yLabel,
  unit = "",
  xFormat,
  yFormat,
  yDomain,
  events,
  playhead,
  onSeek,
  bandK = 1.96,
  legend = true,
}: TimeSeriesProps) {
  const xDomain = useMemo(() => extent(series.flatMap((s) => s.points.map((p) => p.x)), 0), [series]);
  const yExtent = useMemo(
    () =>
      yDomain ??
      extent(
        series.flatMap((s) =>
          s.points.flatMap((p) => (p.y === null ? [] : [p.y - bandK * (p.sigma ?? 0), p.y + bandK * (p.sigma ?? 0)]))
        )
      ),
    [series, yDomain, bandK]
  );
  const hasBand = series.some((s) => s.points.some((p) => (p.sigma ?? 0) > 0));

  return (
    <div>
      {legend ? (
        <Legend items={series.map((s) => ({ label: s.label, colour: s.colour, dashed: s.dashed }))} note={hasBand ? "Shaded: likely range" : undefined} />
      ) : null}
      <ChartFrame
        ariaLabel={ariaLabel}
        height={height}
        xDomain={xDomain}
        yDomain={yExtent}
        xLabel={xLabel}
        yLabel={yLabel}
        xFormat={xFormat}
        yFormat={yFormat}
        events={events}
        playhead={playhead}
        onSeek={onSeek}
        overlay={({ x, y, width, hoverX }) => {
          if (hoverX === null) return null;
          const rows = series
            .map((s) => {
              let best: TimePoint | null = null;
              for (const p of s.points) if (p.y !== null && (!best || Math.abs(p.x - hoverX) < Math.abs(best.x - hoverX))) best = p;
              return best ? { s, p: best } : null;
            })
            .filter((r): r is { s: TimeSeriesLine; p: TimePoint } => r !== null);
          if (rows.length === 0) return null;
          const px = x(rows[0].p.x);
          return (
            <ChartTooltip x={px} y={y(rows[0].p.y ?? 0) - 40} width={width}>
              <div className="mb-0.5 text-ink-3">{xFormat ? xFormat(rows[0].p.x) : rows[0].p.x}</div>
              {rows.map(({ s, p }) => (
                <div key={s.id} className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: seriesColour(s.colour) }} />
                  {s.label}: {yFormat ? yFormat(p.y ?? 0) : (p.y ?? 0).toFixed(1)}
                  {unit}
                  {p.sigma ? <span className="text-ink-3"> (±{(bandK * p.sigma).toFixed(1)})</span> : null}
                </div>
              ))}
            </ChartTooltip>
          );
        }}
      >
        {({ x, y }) => (
          <g>
            {series.map((s) => {
              const defined = (p: TimePoint) => p.y !== null && Number.isFinite(p.y);
              const band = area<TimePoint>()
                .defined((p) => defined(p) && (p.sigma ?? 0) > 0)
                .x((p) => x(p.x))
                .y0((p) => y((p.y ?? 0) - bandK * (p.sigma ?? 0)))
                .y1((p) => y((p.y ?? 0) + bandK * (p.sigma ?? 0)));
              const path = line<TimePoint>()
                .defined(defined)
                .x((p) => x(p.x))
                .y((p) => y(p.y ?? 0));
              const colour = seriesColour(s.colour);
              return (
                <g key={s.id}>
                  <path d={band(s.points) ?? ""} fill={colour} fillOpacity={0.14} />
                  <path
                    d={path(s.points) ?? ""}
                    fill="none"
                    stroke={colour}
                    strokeWidth={2}
                    strokeDasharray={s.dashed ? "5 4" : undefined}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </g>
              );
            })}
          </g>
        )}
      </ChartFrame>
    </div>
  );
}
