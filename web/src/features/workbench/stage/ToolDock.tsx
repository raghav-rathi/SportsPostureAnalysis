/**
 * Drawing tools. On desktop: one compact horizontal strip over the stage, shown only while Draw is on, with
 * groups split by a hairline: select; the shapes; ruler and plumb line; pin, undo, redo, erase and clear; zoom.
 * On phones: a grid inside the Tools sheet. Both carry the save state.
 */
import { Fragment, type ReactElement, type ReactNode } from "react";
import { Cloud, CloudOff, Eraser, Loader, Pin, PinOff, Redo2, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { Button, IconButton, Kbd, Tooltip, cx } from "../../../ui";
import { TOOLS, toolUnavailable, type DrawingCaps, type ToolDef } from "./tools";
import type { DrawTool } from "./VideoStage";
import type { DrawingsApi, SaveState } from "./useDrawings";

export interface ToolDockProps {
  tool: DrawTool;
  onTool: (t: DrawTool) => void;
  caps: DrawingCaps;
  drawingsApi: DrawingsApi;
  frame: number;
  pinNew: boolean;
  onPinNew: (v: boolean) => void;
  zoom: number;
  onZoom: (z: number) => void;
  variant: "strip" | "sheet";
}

const SAVE_TEXT: Record<SaveState, string> = {
  idle: "Drawings saved",
  pending: "Saving soon",
  saving: "Saving",
  saved: "Drawings saved",
  error: "Not saved",
};

const GROUPS: DrawTool[][] = [["select"], ["line", "angle", "circle", "arrow", "freehand", "text", "spotlight"], ["ruler", "plumb"]];

export function SaveIndicator({ state, error, onRetry, compact }: { state: SaveState; error: string | null; onRetry: () => void; compact?: boolean }) {
  const icon =
    state === "error" ? (
      <CloudOff size={16} strokeWidth={1.5} className="text-ink-1" />
    ) : state === "saving" || state === "pending" ? (
      <Loader size={16} strokeWidth={1.5} className="animate-spin text-ink-3 motion-reduce:animate-none" />
    ) : (
      <Cloud size={16} strokeWidth={1.5} className="text-ink-3" />
    );
  if (state === "error") {
    return (
      <Tooltip content={error ?? "Your drawings could not be saved."}>
        <button type="button" onClick={onRetry} className="inline-flex min-h-target items-center gap-1.5 rounded-control px-2 text-sm text-ink-1 hover:bg-surface-4">
          {icon}
          {compact ? <span className="sr-only">Not saved, retry</span> : "Not saved, retry"}
        </button>
      </Tooltip>
    );
  }
  return (
    <span role="status" className="inline-flex items-center gap-1.5 px-2 text-sm text-ink-3" title={SAVE_TEXT[state]}>
      {icon}
      <span className={compact ? "sr-only" : ""}>{SAVE_TEXT[state]}</span>
    </span>
  );
}

function Tip({ label, keys, children, placement }: { label: ReactNode; keys?: string; children: ReactElement; placement: "top" | "bottom" }) {
  return (
    <Tooltip
      placement={placement}
      content={
        <span className="flex items-center gap-2">
          {label}
          {keys ? <Kbd keys={keys} /> : null}
        </span>
      }
    >
      {children}
    </Tooltip>
  );
}

export function ToolDock({ tool, onTool, caps, drawingsApi, frame, pinNew, onPinNew, zoom, onZoom, variant }: ToolDockProps) {
  const sheet = variant === "sheet";
  const tip = sheet ? "top" : "bottom";
  const frameCount = drawingsApi.drawings.filter((s) => s.frame === frame && !s.pinned_all_frames).length;
  const total = drawingsApi.drawings.length;
  const byId = new Map(TOOLS.map((t) => [t.id, t]));

  const toolButton = (t: ToolDef) => {
    const unavailable = toolUnavailable(t.id, caps);
    const active = tool === t.id;
    return (
      <Tooltip
        key={t.id}
        placement={tip}
        content={
          <span className="flex max-w-[260px] flex-col gap-1">
            <span className="flex items-center gap-2 text-ink-1">
              {t.label}
              {t.key ? <Kbd keys={t.key} /> : null}
            </span>
            <span className="text-ink-2">{unavailable ?? t.hint}</span>
          </span>
        }
      >
        <button
          type="button"
          aria-pressed={active}
          aria-label={t.label}
          aria-disabled={unavailable ? true : undefined}
          onClick={() => !unavailable && onTool(t.id)}
          className={cx(
            "relative inline-flex items-center justify-center rounded-control transition-colors duration-fast ease-std",
            sheet ? "h-14 flex-col gap-1 text-caption" : "h-8 w-8 min-h-target min-w-target",
            active ? "bg-accent text-accent-ink" : "text-ink-1 hover:bg-surface-4",
            unavailable && "cursor-not-allowed opacity-40 hover:bg-transparent"
          )}
        >
          {t.icon}
          {sheet ? <span>{t.label}</span> : null}
        </button>
      </Tooltip>
    );
  };

  const i = { size: 16, strokeWidth: 1.5 } as const;
  const edit = (
    <>
      <Tip placement={tip} label={pinNew ? "New drawings show on every frame" : "New drawings belong to this frame"} keys="shift+p">
        <IconButton size="sm" aria-label={pinNew ? "Pin new drawings to all frames: on" : "Pin new drawings to all frames: off"} aria-pressed={pinNew} icon={pinNew ? <Pin {...i} /> : <PinOff {...i} />} onClick={() => onPinNew(!pinNew)} />
      </Tip>
      <Tip placement={tip} label="Undo" keys="mod+z">
        <IconButton size="sm" aria-label="Undo drawing" disabled={!drawingsApi.canUndo} icon={<Undo2 {...i} />} onClick={drawingsApi.undo} />
      </Tip>
      <Tip placement={tip} label="Redo" keys="mod+shift+z">
        <IconButton size="sm" aria-label="Redo drawing" disabled={!drawingsApi.canRedo} icon={<Redo2 {...i} />} onClick={drawingsApi.redo} />
      </Tip>
      <Tip placement={tip} label={frameCount ? `Erase ${frameCount} drawing${frameCount === 1 ? "" : "s"} on this frame` : "No drawings on this frame"}>
        <IconButton size="sm" aria-label="Erase drawings on this frame" disabled={!frameCount} icon={<Eraser {...i} />} onClick={() => drawingsApi.clearFrame(frame)} />
      </Tip>
      <Tip placement={tip} label={total ? "Clear every drawing on this ball (Undo brings them back)" : "No drawings on this ball"}>
        <IconButton size="sm" aria-label="Clear every drawing" disabled={!total} icon={<Trash2 {...i} />} onClick={() => drawingsApi.setDrawings([])} />
      </Tip>
    </>
  );

  const zoomControls = (
    <>
      <Tip placement={tip} label="Zoom out" keys="-">
        <IconButton size="sm" aria-label="Zoom out" disabled={zoom <= 1} icon={<ZoomOut {...i} />} onClick={() => onZoom(Math.max(1, zoom / 1.25))} />
      </Tip>
      {zoom > 1 ? (
        <button type="button" onClick={() => onZoom(1)} className="tabular h-8 rounded-control px-1.5 font-mono text-caption text-ink-2 hover:bg-surface-4 hover:text-ink-1" aria-label="Reset zoom">
          {zoom.toFixed(1)}×
        </button>
      ) : null}
      <Tip placement={tip} label="Zoom in" keys="+">
        <IconButton size="sm" aria-label="Zoom in" disabled={zoom >= 4} icon={<ZoomIn {...i} />} onClick={() => onZoom(Math.min(4, zoom * 1.25))} />
      </Tip>
      {sheet ? null : toolButton(byId.get("magnifier")!)}
    </>
  );

  if (sheet) {
    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-2" role="group" aria-label="Drawing tools">
          {TOOLS.map(toolButton)}
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t border-line-1 pt-3">
          {edit}
          {zoomControls}
          {zoom > 1 ? (
            <Button size="sm" variant="ghost" onClick={() => onZoom(1)}>
              Reset zoom
            </Button>
          ) : null}
        </div>
        <SaveIndicator state={drawingsApi.saveState} error={drawingsApi.saveError} onRetry={drawingsApi.retry} />
      </div>
    );
  }

  const sep = <span className="mx-1 h-5 w-px shrink-0 bg-line-2" aria-hidden />;
  return (
    <div role="toolbar" aria-label="Drawing tools" className="pointer-events-auto flex max-w-full items-center overflow-x-auto rounded-card bg-surface-0 p-1 backdrop-blur-md [scrollbar-width:none]">
      {GROUPS.map((g, gi) => (
        <Fragment key={gi}>
          {gi > 0 ? sep : null}
          <div className="flex items-center gap-0.5">{g.map((id) => toolButton(byId.get(id)!))}</div>
        </Fragment>
      ))}
      {sep}
      <div className="flex items-center gap-0.5">{edit}</div>
      {sep}
      <div className="flex items-center gap-0.5">{zoomControls}</div>
      {sep}
      <SaveIndicator state={drawingsApi.saveState} error={drawingsApi.saveError} onRetry={drawingsApi.retry} compact />
    </div>
  );
}
