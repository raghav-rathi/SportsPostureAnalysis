/** Frame images cropped to the bowler box, shared by the kinogram, the moments stage, the report and the share card. */
import { useEffect, useRef, useState } from "react";
import { api } from "../../../lib/api";
import { cx } from "../../../ui";

/** Small LRU: the 1280 px frame JPEGs of every ball visited would otherwise stay in memory for the session. */
const CACHE_MAX = 48;
const cache = new Map<string, Promise<HTMLImageElement>>();

/** Load a same-origin image once per URL (canvas-safe, so the kinogram and share card can export PNGs). */
export function loadImage(url: string): Promise<HTMLImageElement> {
  let p = cache.get(url);
  if (p) {
    // Refresh its place in the LRU order.
    cache.delete(url);
    cache.set(url, p);
    return p;
  }
  p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load that frame."));
    img.src = url;
  });
  p.catch(() => cache.delete(url));
  cache.set(url, p);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return p;
}

export function frameImageUrl(id: string, frame: number): string {
  return api.deliveries.frameUrl(id, frame, 1280);
}

/** Draw `img` cropped to `box` (source-video pixels) into a w x h rectangle. */
export function drawCropped(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  box: [number, number, number, number] | null,
  srcSize: [number, number],
  x: number,
  y: number,
  w: number,
  h: number
) {
  const sx = img.naturalWidth / srcSize[0];
  const sy = img.naturalHeight / srcSize[1];
  let [bx, by, bw, bh] = box ?? [0, 0, srcSize[0], srcSize[1]];
  // Cover-fit the box to the target aspect without stretching, then keep it inside the frame.
  const target = w / h;
  if (bw / bh > target) {
    const nh = bw / target;
    by -= (nh - bh) / 2;
    bh = nh;
  } else {
    const nw = bh * target;
    bx -= (nw - bw) / 2;
    bw = nw;
  }
  if (bw > srcSize[0]) {
    bh *= srcSize[0] / bw;
    bw = srcSize[0];
  }
  if (bh > srcSize[1]) {
    bw *= srcSize[1] / bh;
    bh = srcSize[1];
  }
  bx = Math.min(Math.max(0, bx), srcSize[0] - bw);
  by = Math.min(Math.max(0, by), srcSize[1] - bh);
  ctx.drawImage(img, bx * sx, by * sy, bw * sx, bh * sy, x, y, w, h);
}

export interface CroppedFrameProps {
  id: string;
  frame: number;
  box: [number, number, number, number] | null;
  srcSize: [number, number];
  /** CSS aspect ratio (w / h). */
  aspect?: number;
  alt: string;
  className?: string;
}

/** One frame, cropped to the bowler box, drawn on a canvas at device resolution. */
export function CroppedFrame({ id, frame, box, srcSize, aspect = 3 / 4, alt, className }: CroppedFrameProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const boxKey = box ? box.map((v) => Math.round(v)).join(",") : "full";

  useEffect(() => {
    let alive = true;
    setState("loading");
    loadImage(frameImageUrl(id, frame))
      .then((img) => {
        const c = ref.current;
        if (!alive || !c) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.round(c.clientWidth * dpr));
        const h = Math.max(1, Math.round(w / aspect));
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        drawCropped(ctx, img, box, srcSize, 0, 0, w, h);
        setState("ready");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
    // boxKey stands in for box
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, frame, boxKey, srcSize[0], srcSize[1], aspect]);

  return (
    <div className={cx("relative overflow-hidden bg-surface-3", className)} style={{ aspectRatio: String(aspect) }}>
      <canvas ref={ref} role="img" aria-label={alt} className="absolute inset-0 h-full w-full" />
      {state === "loading" ? <div className="absolute inset-0 animate-pulse bg-surface-3" aria-hidden /> : null}
      {state === "error" ? <div className="absolute inset-0 grid place-items-center text-caption text-ink-3">Frame not available</div> : null}
    </div>
  );
}
