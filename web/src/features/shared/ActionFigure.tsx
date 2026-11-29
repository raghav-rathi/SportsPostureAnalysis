/**
 * A line drawing of one moment of the action (design spec 5.3): ink strokes on paper, the lesson's joints in green.
 * The pose comes from the reference model in the action guide (`figure.joints2d` in a 0..1 box, y down).
 */
import { cx } from "../../ui";

export interface FigurePose {
  joints2d: number[][];
  bones: number[][];
  ground_y: number;
}

export interface ActionFigureProps {
  figure: FigurePose;
  /** Joint indices to draw in green (the part of the body a lesson is about). */
  highlight?: number[];
  /** Accessible name, for example "Front-foot landing, reference figure". */
  label: string;
  className?: string;
}

// SMPL-24 indices the drawing needs: the head is a circle on the neck-to-head line.
const NECK = 12;
const HEAD = 15;
const PAD = 6;

export function ActionFigure({ figure, highlight, label, className }: ActionFigureProps) {
  const lit = new Set(highlight ?? []);
  const scale = 100 - 2 * PAD;
  const at = (i: number): [number, number] => {
    const p = figure.joints2d[i];
    return [PAD + p[0] * scale, PAD + p[1] * scale];
  };
  const [nx, ny] = at(NECK);
  const [hx, hy] = at(HEAD);
  const headR = Math.max(2.5, Math.hypot(hx - nx, hy - ny) * 0.8);
  const groundY = PAD + figure.ground_y * scale;
  const plain = figure.bones.filter(([a, b]) => !(lit.has(a) && lit.has(b)));
  const marked = figure.bones.filter(([a, b]) => lit.has(a) && lit.has(b));

  return (
    <svg viewBox="0 0 100 100" role="img" aria-label={label} className={cx("block h-auto w-full", className)}>
      <line x1={2} x2={98} y1={groundY} y2={groundY} className="stroke-line-2" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <g className="stroke-ink-1" fill="none" strokeWidth={1.75} strokeLinecap="round" vectorEffect="non-scaling-stroke">
        {plain.map(([a, b]) => {
          const [x1, y1] = at(a);
          const [x2, y2] = at(b);
          return <line key={`${a}-${b}`} x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" />;
        })}
        <circle cx={hx} cy={hy} r={headR} className="fill-surface-2" vectorEffect="non-scaling-stroke" />
      </g>
      <g className="stroke-positive" fill="none" strokeWidth={2.5} strokeLinecap="round">
        {marked.map(([a, b]) => {
          const [x1, y1] = at(a);
          const [x2, y2] = at(b);
          return <line key={`${a}-${b}`} x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" />;
        })}
      </g>
      <g className="fill-positive">
        {[...lit].map((i) => {
          const [x, y] = at(i);
          return <circle key={i} cx={x} cy={y} r={1.6} />;
        })}
      </g>
    </svg>
  );
}
