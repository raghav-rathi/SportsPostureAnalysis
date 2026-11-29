/**
 * Key positions and the kinogram (spec 8.4.3), used by the Moments tab and the stage's Moments mode.
 * Key events are never moved: events on the same frame share one tile with both labels. Kinogram cells can
 * be nudged one frame either way for display; a nudged cell no longer claims the event and says how far off it is.
 */
import { useCallback, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, RotateCcw } from "lucide-react";
import { api } from "../../../lib/api";
import { usePlayback } from "../../../lib/playback";
import type { EventKey } from "../../../lib/types";
import { useVocabulary } from "../../../lib/vocabulary";
import { Button, IconButton, cx, toast, useTokens } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";
import { CroppedFrame, drawCropped, frameImageUrl, loadImage } from "./frames";
import { kinogramBoxes, kinogramFrames, momentTiles, relLabel } from "./model";

const CANVAS_FONT = '"Inter Variable", system-ui, sans-serif';

function useEventsTitle() {
  const vocab = useVocabulary();
  return useCallback((keys: EventKey[]) => keys.map((k, i) => vocab.event(k, i === 0)).join(" and "), [vocab]);
}

// ─────────────────────────────────────────────────────────────────────────────
// Key positions
// ─────────────────────────────────────────────────────────────────────────────

export function KeyPositions({ size = "sm" }: { size?: "sm" | "lg" }) {
  const { id, events, detail } = useWorkbench();
  const pb = usePlayback();
  const title = useEventsTitle();
  const tiles = useMemo(() => momentTiles(events), [events]);
  if (tiles.length === 0) {
    return <p className="text-sm text-ink-3">The key events were not found on this clip, so there are no key positions to show.</p>;
  }
  return (
    <ul className={cx("grid gap-2", size === "lg" ? "grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3" : "grid-cols-2 min-[440px]:grid-cols-3")}>
      {tiles.map((t) => {
        const name = title(t.keys);
        const active = pb.frame === t.frame;
        return (
          <li key={t.frame}>
            <button
              type="button"
              onClick={() => pb.seek(t.frame)}
              aria-label={`${name}: go to frame`}
              aria-current={active ? "true" : undefined}
              className={cx(
                "group flex w-full flex-col overflow-hidden rounded-card border bg-surface-2 text-left transition-colors duration-fast ease-std",
                active ? "border-accent-line" : "border-line-1 hover:border-line-3"
              )}
            >
              <img
                src={api.deliveries.thumbUrl(id, t.keys[0])}
                alt=""
                loading="lazy"
                className="aspect-[3/4] w-full bg-surface-3 object-cover"
              />
              <span className="flex flex-col gap-0.5 p-2.5">
                <span className="text-sm font-medium text-ink-1">{name}</span>
                <span className="tabular text-caption text-ink-3">{relLabel(detail.telemetry, events, t.frame)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Kinogram
// ─────────────────────────────────────────────────────────────────────────────

interface Cell {
  base: number;
  frame: number;
  keys: EventKey[];
  label: string;
}

function useKinogram() {
  const { detail, events } = useWorkbench();
  const tel = detail.telemetry;
  const title = useEventsTitle();
  const [nudges, setNudges] = useState<Record<number, number>>({});
  const base = useMemo(() => (tel ? kinogramFrames(events, tel.num_frames, tel.analysis_fps || 30) : []), [tel, events]);
  const cells = useMemo<Cell[]>(() => {
    if (!tel) return [];
    return base.map((b, i) => {
      const frame = Math.min(tel.num_frames - 1, Math.max(0, b + (nudges[i] ?? 0)));
      const keys = (Object.keys(events) as EventKey[]).filter((k) => events[k] === frame);
      const baseKeys = (Object.keys(events) as EventKey[]).filter((k) => events[k] === b);
      const off = frame - b;
      let label: string;
      if (keys.length) label = title(keys);
      else if (baseKeys.length && off !== 0) label = `${off > 0 ? "+" : "-"}${Math.abs(off)} frame from ${title(baseKeys).toLowerCase()}`;
      else label = relLabel(tel, events, frame);
      return { base: b, frame, keys, label };
    });
  }, [tel, base, nudges, events, title]);
  // Same-size crops (from the unnudged frames) so the figure keeps its scale; each follows its own bowler.
  const boxes = useMemo(() => (tel ? kinogramBoxes(tel, base, 3 / 4) : []), [tel, base]);
  return { cells, boxes, setNudges, nudged: Object.values(nudges).some((v) => v !== 0) };
}

export function Kinogram({ columns = 4 }: { columns?: 2 | 4 }) {
  const { id, detail, events } = useWorkbench();
  const pb = usePlayback();
  const tokens = useTokens();
  const tel = detail.telemetry;
  const { cells, boxes, setNudges, nudged } = useKinogram();
  const [busy, setBusy] = useState(false);

  if (!tel || cells.length === 0) {
    return <p className="text-sm text-ink-3">No tracked frames on this clip, so there is no kinogram.</p>;
  }
  const src: [number, number] = [tel.width, tel.height];

  const exportPng = async () => {
    setBusy(true);
    try {
      const cols = 4;
      const rows = Math.ceil(cells.length / cols);
      const cw = 360;
      const ch = 480;
      const gap = 12;
      const labelH = 64;
      const head = 72;
      const W = cols * cw + (cols + 1) * gap;
      const H = head + rows * (ch + labelH + gap) + gap + 40;
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = tokens.bg1;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = tokens.ink1;
      ctx.font = `600 28px ${CANVAS_FONT}`;
      ctx.fillText(detail.delivery.label || "Kinogram", gap + 4, 46);
      const imgs = await Promise.all(cells.map((cell) => loadImage(frameImageUrl(id, cell.frame))));
      cells.forEach((cell, i) => {
        const x = gap + (i % cols) * (cw + gap);
        const y = head + Math.floor(i / cols) * (ch + labelH + gap);
        ctx.fillStyle = tokens.bg3;
        ctx.fillRect(x, y, cw, ch);
        drawCropped(ctx, imgs[i], boxes[i] ?? null, src, x, y, cw, ch);
        ctx.fillStyle = cell.keys.length ? tokens.ink1 : tokens.ink2;
        ctx.font = `${cell.keys.length ? 600 : 500} 22px ${CANVAS_FONT}`;
        ctx.fillText(cell.label, x + 2, y + ch + 30, cw - 4);
        ctx.fillStyle = tokens.ink3;
        ctx.font = `500 18px ${CANVAS_FONT}`;
        ctx.fillText(cell.keys.length ? relLabel(tel, events, cell.frame) : `frame ${cell.frame}`, x + 2, y + ch + 54, cw - 4);
      });
      ctx.fillStyle = tokens.ink3;
      ctx.font = `500 18px ${CANVAS_FONT}`;
      ctx.fillText("Frames from the clip, cropped to the bowler. Key events sit at their detected frames.", gap + 4, H - 18);
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
      if (!blob) throw new Error("The browser could not make the image.");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kinogram_${id}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast({ title: "Kinogram saved", tone: "success" });
    } catch (err) {
      toast({ title: "Could not save the kinogram", description: err instanceof Error ? err.message : undefined, tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ol className={cx("grid gap-2", columns === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2")}>
        {cells.map((cell, i) => {
          const active = pb.frame === cell.frame;
          return (
            <li key={i} className={cx("flex flex-col overflow-hidden rounded-control border bg-surface-2", active ? "border-accent-line" : "border-line-1")}>
              <button type="button" onClick={() => pb.seek(cell.frame)} aria-label={`${cell.label}: go to frame ${cell.frame}`} className="block">
                <CroppedFrame id={id} frame={cell.frame} box={boxes[i] ?? null} srcSize={src} alt={cell.label} />
              </button>
              <div className="flex items-center gap-0.5 px-1 py-1">
                <IconButton size="sm" aria-label={`Previous frame for cell ${i + 1}`} icon={<ChevronLeft size={14} strokeWidth={1.75} />} onClick={() => setNudges((n) => ({ ...n, [i]: Math.max(-1, (n[i] ?? 0) - 1) }))} disabled={cell.frame - cell.base <= -1} />
                <span className={cx("min-w-0 flex-1 truncate text-center text-caption", cell.keys.length ? "font-semibold text-ink-1" : "text-ink-3")} title={cell.label}>
                  {cell.label}
                </span>
                <IconButton size="sm" aria-label={`Next frame for cell ${i + 1}`} icon={<ChevronRight size={14} strokeWidth={1.75} />} onClick={() => setNudges((n) => ({ ...n, [i]: Math.min(1, (n[i] ?? 0) + 1) }))} disabled={cell.frame - cell.base >= 1} />
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={exportPng} loading={busy} icon={<Download size={16} strokeWidth={1.75} />}>
          Save as PNG
        </Button>
        {nudged ? (
          <Button size="sm" variant="ghost" onClick={() => setNudges({})} icon={<RotateCcw size={16} strokeWidth={1.75} />}>
            Reset nudges
          </Button>
        ) : null}
      </div>
    </div>
  );
}
