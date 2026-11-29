import { useEffect, useRef, useState } from "react";
import type { FocusBox } from "../../lib/types";
import { cx } from "../../ui";

/**
 * One video frame cropped to the bowler (`focus_box`, fractions of the frame), fitted inside its parent without
 * stretching: the crop keeps its shape and is as large as the parent allows in both directions.
 */
export function FrameCrop({ src, box, alt, className }: { src: string; box: FocusBox | null; alt: string; className?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<[number, number] | null>(null);
  const [room, setRoom] = useState<[number, number]>([0, 0]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setRoom([e.contentRect.width, e.contentRect.height]));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [x0, y0, x1, y1] = box ?? [0, 0, 1, 1];
  const bw = Math.max(0.05, x1 - x0);
  const bh = Math.max(0.05, y1 - y0);
  const aspect = natural ? (bw * natural[0]) / (bh * natural[1]) : 3 / 4;
  const width = Math.min(room[0], room[1] * aspect);

  return (
    <div ref={wrap} className={cx("flex h-full w-full min-w-0 items-center justify-center", className)}>
      <div className="relative overflow-hidden rounded-card bg-video" style={{ width, height: width / aspect }}>
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onLoad={(e) => setNatural([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
          className="absolute max-w-none select-none"
          style={{ width: `${100 / bw}%`, height: `${100 / bh}%`, left: `${(-x0 / bw) * 100}%`, top: `${(-y0 / bh) * 100}%` }}
        />
      </div>
    </div>
  );
}
