import { useState } from "react";
import { LENGTH_ZONES, LENGTH_ZONE_NOTE } from "../../lib/vocabulary";
import { useMeasure } from "./useMeasure";

/** Laws of Cricket dimensions in metres (Law 7 the pitch, Law 8 the wickets). */
export const PITCH = {
  /** Stump to stump, 22 yards. */
  length: 20.12,
  /** 10 ft. */
  width: 3.05,
  /** Bowling crease length, 8 ft 8 in, centred on the stumps. */
  bowlingCrease: 2.64,
  /** Popping crease 4 ft in front of the bowling crease. */
  poppingOffset: 1.22,
  /** Popping crease reaches at least 6 ft either side of the middle-stump line. */
  poppingHalf: 1.83,
  /** Return creases 4 ft 4 in either side of the middle-stump line. */
  returnHalf: 1.32,
  /** Return creases run at least 8 ft behind the popping crease. */
  returnBack: 2.44,
  /** Wicket width 9 in. */
  wicketWidth: 0.2286,
  /** Ball diameter, about 7.2 cm. */
  ball: 0.072,
} as const;

export interface PitchMapPoint {
  id: string;
  /** Metres from the batter's stumps toward the bowler. */
  length_m: number;
  /** Metres from the middle-stump line; + is the bowler's right looking down the pitch. */
  line_m: number;
  length_ci?: [number, number] | null;
  line_ci?: [number, number] | null;
  label?: string;
  href?: string;
}

export interface PitchMapProps {
  ariaLabel: string;
  points: PitchMapPoint[];
  /** Stump-to-stump length (16 to 22 yards for juniors). */
  pitchLength?: number;
  /** Show the batter's half (default) or the whole pitch. */
  range?: "half" | "full";
  height?: number;
  showZones?: boolean;
}

/**
 * Bounce points on a to-scale pitch seen from behind the bowler: the batter's stumps at the top, the bowler's
 * right on the right. Creases follow Law 7, the wicket Law 8; length bands follow the broadcast convention.
 */
export function PitchMap({ ariaLabel, points, pitchLength = PITCH.length, range = "half", height = 420, showZones = true }: PitchMapProps) {
  const [ref, width] = useMeasure();
  const [hover, setHover] = useState<PitchMapPoint | null>(null);
  const yMin = -(PITCH.returnBack - PITCH.poppingOffset) - 0.4;
  const yMax = range === "half" ? Math.min(pitchLength / 2 + 2, 13) : pitchLength + PITCH.returnBack - PITCH.poppingOffset + 0.4;
  const xMin = -2.1;
  const xMax = 2.1;
  /** Zone labels sit in a fixed-width gutter left of the pitch (in px, not metres, so they never clip). */
  const gutter = showZones ? 112 : 8;
  const k = width > 0 ? Math.min((width - gutter - 8) / (xMax - xMin), height / (yMax - yMin)) : 1;
  const w = (xMax - xMin) * k + gutter + 8;
  const h = (yMax - yMin) * k;
  const X = (m: number) => gutter + (m - xMin) * k;
  const Y = (m: number) => (m - yMin) * k;
  const halfW = PITCH.width / 2;
  const clampY = (v: number) => Math.min(yMax - 0.1, Math.max(yMin + 0.1, v));
  const clampX = (v: number) => Math.min(xMax - 0.1, Math.max(xMin + 0.1, v));

  const ends = range === "full" ? [0, pitchLength] : [0];
  const zones = LENGTH_ZONES.filter((z) => z.from_m < yMax);

  return (
    <div ref={ref} className="relative w-full">
      {width > 0 ? (
        <svg width={w} height={h} role="img" aria-label={ariaLabel} className="mx-auto block">
          {/* Pitch strip */}
          <rect x={X(-halfW)} y={Y(yMin)} width={PITCH.width * k} height={h} fill="var(--data-legs)" fillOpacity={0.07} stroke="var(--line-2)" />
          {showZones
            ? zones.map((z, i) => {
                const y0 = Math.max(z.from_m, 0);
                const y1 = Math.min(z.to_m, yMax);
                return (
                  <g key={z.id}>
                    <rect x={X(-halfW)} y={Y(y0)} width={PITCH.width * k} height={(y1 - y0) * k} fill="var(--ink-3)" fillOpacity={i % 2 === 0 ? 0.07 : 0.02} />
                    <line x1={X(-halfW)} x2={X(halfW)} y1={Y(y0)} y2={Y(y0)} stroke="var(--line-2)" strokeDasharray="2 3" />
                    <text x={gutter - 8} y={Y((y0 + y1) / 2)} dy="0.32em" textAnchor="end" fontSize={12} fill="var(--ink-3)">
                      {z.label}
                    </text>
                  </g>
                );
              })
            : null}
          {/* Creases and wickets at each end shown */}
          {ends.map((end) => {
            const dir = end === 0 ? 1 : -1; // popping crease sits toward the middle of the pitch
            const popping = end + dir * PITCH.poppingOffset;
            const back = popping - dir * PITCH.returnBack;
            return (
              <g key={end} stroke="var(--ink-1)" strokeWidth={Math.max(1, 0.05 * k)} strokeLinecap="square">
                <line x1={X(-PITCH.bowlingCrease / 2)} x2={X(PITCH.bowlingCrease / 2)} y1={Y(end)} y2={Y(end)} />
                <line x1={X(-PITCH.poppingHalf)} x2={X(PITCH.poppingHalf)} y1={Y(popping)} y2={Y(popping)} />
                <line x1={X(-PITCH.returnHalf)} x2={X(-PITCH.returnHalf)} y1={Y(popping)} y2={Y(back)} />
                <line x1={X(PITCH.returnHalf)} x2={X(PITCH.returnHalf)} y1={Y(popping)} y2={Y(back)} />
                {[-1, 0, 1].map((s) => (
                  <circle
                    key={s}
                    cx={X((s * (PITCH.wicketWidth - 0.035)) / 2)}
                    cy={Y(end)}
                    r={Math.max(1.6, 0.0175 * k)}
                    fill="var(--data-arm)"
                    stroke="none"
                  />
                ))}
              </g>
            );
          })}
          {/* Bounce points with whiskers */}
          {points.map((p) => {
            const cx = X(clampX(p.line_m));
            const cy = Y(clampY(p.length_m));
            const r = Math.max(4, (PITCH.ball / 2) * k);
            const outside = p.length_m > yMax || p.length_m < yMin;
            const mark = (
              <g key={p.id} onPointerEnter={() => setHover(p)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(p)} onBlur={() => setHover(null)}>
                {p.length_ci ? (
                  <line x1={cx} x2={cx} y1={Y(clampY(p.length_ci[0]))} y2={Y(clampY(p.length_ci[1]))} stroke="var(--data-ball)" strokeOpacity={0.6} strokeWidth={1.5} />
                ) : null}
                {p.line_ci ? (
                  <line x1={X(clampX(p.line_ci[0]))} x2={X(clampX(p.line_ci[1]))} y1={cy} y2={cy} stroke="var(--data-ball)" strokeOpacity={0.6} strokeWidth={1.5} />
                ) : null}
                <circle
                  cx={cx}
                  cy={cy}
                  r={hover?.id === p.id ? r + 1.5 : r}
                  fill={outside ? "none" : "var(--data-ball)"}
                  stroke={outside ? "var(--data-ball)" : "var(--bg-1)"}
                  strokeWidth={1.5}
                  style={{ filter: "drop-shadow(0 0 3px var(--data-ball-glow))" }}
                />
                <circle cx={cx} cy={cy} r={12} fill="transparent" />
              </g>
            );
            return p.href ? (
              <a key={p.id} href={p.href} aria-label={`${p.label ?? "Ball"}: pitched ${p.length_m.toFixed(1)} m from the stumps`}>
                {mark}
              </a>
            ) : (
              mark
            );
          })}
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {showZones ? <p className="mt-2 text-center text-caption text-ink-3">{LENGTH_ZONE_NOTE}</p> : null}
      {hover ? (
        <div className="pointer-events-none absolute left-1/2 top-2 z-10 w-max -translate-x-1/2 rounded-chip border border-line-2 bg-surface-4 px-2.5 py-1.5 text-caption text-ink-1 shadow-pop">
          {hover.label ? <span className="text-ink-3">{hover.label}: </span> : null}
          {hover.length_m.toFixed(1)} m from the stumps
          {hover.length_ci ? ` (likely ${hover.length_ci[0].toFixed(1)} to ${hover.length_ci[1].toFixed(1)} m)` : ""}, {Math.abs(hover.line_m).toFixed(2)} m{" "}
          {hover.line_m >= 0 ? "right" : "left"} of middle
          {hover.line_ci ? ` (likely ${hover.line_ci[0].toFixed(2)} to ${hover.line_ci[1].toFixed(2)} m)` : ""}
        </div>
      ) : null}
    </div>
  );
}
