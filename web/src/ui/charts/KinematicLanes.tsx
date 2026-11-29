import { scaleLinear } from "d3-scale";
import { useMeasure } from "./useMeasure";
import { seriesColour, type SeriesColour } from "./series";
import type { ChartEvent } from "./ChartFrame";

export interface KinematicLane {
  id: string;
  label: string;
  colour: SeriesColour;
  /** Peak time in ms relative to the chart origin (usually release), or null when not measured. */
  peak_ms: number | null;
  /** 95% interval of the peak time. */
  lo_ms: number | null;
  hi_ms: number | null;
  /** Optional normalised speed curve [{t_ms, v01}] drawn faintly in the lane. */
  curve?: Array<{ t_ms: number; v01: number | null }>;
}

export interface KinematicLanesProps {
  ariaLabel: string;
  lanes: KinematicLane[];
  xDomain: [number, number];
  events?: ChartEvent[];
  playhead?: number | null;
  /** Capture frame rate: below 90 fps the order cannot be resolved and the lanes say so. */
  fps: number;
  /** The backend's order statement when present; otherwise overlap is checked here and stated plainly. */
  orderNote?: string | null;
  laneHeight?: number;
  onSeek?: (ms: number) => void;
}

const MIN_FPS = 90;

function overlaps(a: KinematicLane, b: KinematicLane): boolean {
  if (a.lo_ms === null || a.hi_ms === null || b.lo_ms === null || b.hi_ms === null) return true;
  return a.lo_ms <= b.hi_ms && b.lo_ms <= a.hi_ms;
}

/**
 * Peak-time lanes for pelvis, trunk, arm and wrist with their intervals. Never scored. When neighbouring
 * intervals overlap it says "Order not resolvable"; below 90 fps it says "Needs 120 fps or more".
 */
export function KinematicLanes({ ariaLabel, lanes, xDomain, events = [], playhead = null, fps, orderNote, laneHeight = 36, onSeek }: KinematicLanesProps) {
  const [ref, width] = useMeasure();
  const labelW = 96;
  const iw = Math.max(0, width - labelW - 8);
  const x = scaleLinear().domain(xDomain).range([0, iw]);
  const tooSlow = fps < MIN_FPS;
  const h = lanes.length * laneHeight;
  const unresolved = lanes.some((l, i) => i > 0 && overlaps(lanes[i - 1], l));
  const note = tooSlow ? "Needs 120 fps or more to time these peaks." : orderNote ?? (unresolved ? "Order not resolvable: the peak-time ranges overlap." : null);

  return (
    <figure aria-label={ariaLabel} className="flex flex-col gap-2">
      <div ref={ref} className="w-full">
        {width > 0 ? (
          <svg width={width} height={h + 24} className="spa-chart block" aria-hidden="true">
            <g transform={`translate(${labelW},0)`}>
              {x.ticks(6).map((t) => (
                <g key={t}>
                  <line x1={x(t)} x2={x(t)} y1={0} y2={h} stroke="var(--line-1)" />
                  <text x={x(t)} y={h + 16} textAnchor="middle" fontSize={12} fill="var(--ink-3)">
                    {t > 0 ? `+${t}` : t}
                  </text>
                </g>
              ))}
              {events.map((ev, i) => (
                <g key={i}>
                  <line x1={x(ev.x)} x2={x(ev.x)} y1={0} y2={h} stroke="var(--line-2)" strokeDasharray="3 3" />
                </g>
              ))}
            </g>
            {lanes.map((l, i) => {
              const y = i * laneHeight;
              const colour = seriesColour(l.colour);
              const measured = !tooSlow && l.peak_ms !== null && l.lo_ms !== null && l.hi_ms !== null;
              return (
                <g key={l.id} transform={`translate(0,${y})`}>
                  <text x={0} y={laneHeight / 2} dy="0.32em" fontSize={12} fill="var(--ink-2)">
                    {l.label}
                  </text>
                  <g transform={`translate(${labelW},0)`}>
                    <line x1={0} x2={iw} y1={laneHeight - 0.5} y2={laneHeight - 0.5} stroke="var(--line-1)" />
                    {l.curve ? (
                      <polyline
                        fill="none"
                        stroke={colour}
                        strokeOpacity={0.35}
                        strokeWidth={1.5}
                        points={l.curve
                          .filter((p) => p.v01 !== null)
                          .map((p) => `${x(p.t_ms)},${laneHeight - 4 - (p.v01 ?? 0) * (laneHeight - 10)}`)
                          .join(" ")}
                      />
                    ) : null}
                    {measured ? (
                      <>
                        <rect
                          x={x(l.lo_ms!)}
                          y={laneHeight / 2 - 3}
                          width={Math.max(2, x(l.hi_ms!) - x(l.lo_ms!))}
                          height={6}
                          rx={3}
                          fill={colour}
                          fillOpacity={0.25}
                          stroke={colour}
                        />
                        {/* The peak is the black triangle, its tip on the range bar (spec 3.5). */}
                        <path
                          d={`M${x(l.peak_ms!) - 5} ${laneHeight / 2 - 12} h10 L${x(l.peak_ms!)} ${laneHeight / 2 - 3}z`}
                          fill="var(--glyph)"
                        />
                      </>
                    ) : (
                      <text x={4} y={laneHeight / 2} dy="0.32em" fontSize={12} fill="var(--ink-4)">
                        Not measured
                      </text>
                    )}
                  </g>
                </g>
              );
            })}
            {playhead !== null ? (
              <line x1={labelW + x(playhead)} x2={labelW + x(playhead)} y1={0} y2={h} stroke="var(--ink-1)" strokeWidth={1.5} />
            ) : null}
            {onSeek ? (
              <rect
                x={labelW}
                y={0}
                width={iw}
                height={h}
                fill="transparent"
                style={{ cursor: "ew-resize" }}
                onPointerDown={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  onSeek(x.invert(e.clientX - box.left));
                }}
              />
            ) : null}
          </svg>
        ) : (
          <div style={{ height: h + 24 }} />
        )}
      </div>
      <figcaption className="flex flex-wrap justify-between gap-2 text-caption text-ink-3">
        <span>Peak rotation speed timing, ms from release. The triangle marks the peak; bars show the likely range.</span>
        {note ? <span className="font-medium text-ink-2">{note}</span> : null}
      </figcaption>
      <ul className="sr-only">
        {lanes.map((l) => (
          <li key={l.id}>
            {l.label}:{" "}
            {!tooSlow && l.peak_ms !== null && l.lo_ms !== null && l.hi_ms !== null
              ? `peak at ${Math.round(l.peak_ms)} ms, likely ${Math.round(l.lo_ms)} to ${Math.round(l.hi_ms)} ms`
              : "not measured"}
          </li>
        ))}
        {note ? <li>{note}</li> : null}
      </ul>
    </figure>
  );
}
