/**
 * Drawing tools: a translucent vertical dock on the stage's left edge (desktop) or a grid inside the
 * phone Tools sheet. Holds the tools, pin, undo and redo, clear frame, zoom and the save state.
 */
import { Cloud, CloudOff, Eraser, Loader, Pin, PinOff, Redo2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { Button, IconButton, Kbd, Tooltip, cx } from "../../../ui";
import { TOOLS, TOOL_UNAVAILABLE } from "./tools";
import type { DrawTool } from "./VideoStage";
import type { DrawingsApi, SaveState } from "./useDrawings";

export interface ToolDockProps {
  tool: DrawTool;
  onTool: (t: DrawTool) => void;
  caps: { ruler: boolean; plumb: boolean };
  drawingsApi: DrawingsApi;
  frame: number;
  pinNew: boolean;
  onPinNew: (v: boolean) => void;
  zoom: number;
  onZoom: (z: number) => void;
  variant: "dock" | "sheet";
}

const SAVE_TEXT: Record<SaveState, string> = {
  idle: "Drawings saved",
  pending: "Saving soon",
  saving: "Saving",
  saved: "Drawings saved",
  error: "Not saved",
};

export function SaveIndicator({ state, error, onRetry, compact }: { state: SaveState; error: string | null; onRetry: () => void; compact?: boolean }) {
  const icon =
    state === "error" ? <CloudOff size={16} strokeWidth={1.75} className="text-negative" /> : state === "saving" || state === "pending" ? <Loader size={16} strokeWidth={1.75} className="animate-spin text-ink-3 motion-reduce:animate-none" /> : <Cloud size={16} strokeWidth={1.75} className="text-ink-3" />;
  if (state === "error") {
    return (
      <Tooltip content={error ?? "Your drawings could not be saved."}>
        <button type="button" onClick={onRetry} className="inline-flex min-h-target items-center gap-1.5 rounded-control px-2 text-sm text-negative hover:bg-surface-3">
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

export function ToolDock({ tool, onTool, caps, drawingsApi, frame, pinNew, onPinNew, zoom, onZoom, variant }: ToolDockProps) {
  const sheet = variant === "sheet";
  const tip = sheet ? "top" : "right-start";
  const frameCount = drawingsApi.drawings.filter((s) => s.frame === frame && !s.pinned_all_frames).length;

  const toolButton = (t: (typeof TOOLS)[number]) => {
    const unavailable = (t.id === "ruler" && !caps.ruler) || (t.id === "plumb" && !caps.plumb) ? TOOL_UNAVAILABLE[t.id] : null;
    const active = tool === t.id;
    const btn = (
      <button
        key={t.id}
        type="button"
        aria-pressed={active}
        aria-label={t.label}
        aria-disabled={unavailable ? true : undefined}
        onClick={() => !unavailable && onTool(t.id)}
        className={cx(
          "relative inline-flex items-center justify-center rounded-control transition-colors duration-fast ease-std",
          sheet ? "h-14 flex-col gap-1 text-caption" : "h-10 w-10 min-h-target min-w-target",
          active ? "bg-accent text-accent-ink" : "text-ink-1 hover:bg-surface-4",
          unavailable && "cursor-not-allowed opacity-40 hover:bg-transparent"
        )}
      >
        {t.icon}
        {sheet ? <span>{t.label}</span> : null}
      </button>
    );
    return (
      <Tooltip
        key={t.id}
        placement={tip}
        content={
          <span className="flex max-w-[260px] flex-col gap-1">
            <span className="flex items-center gap-2 font-medium text-ink-1">
              {t.label}
              {t.key ? <Kbd keys={t.key} /> : null}
            </span>
            <span className="text-ink-2">{unavailable ?? t.hint}</span>
          </span>
        }
      >
        {btn}
      </Tooltip>
    );
  };

  const actions = (
    <>
      <Tooltip placement={tip} content={<span className="flex items-center gap-2">{pinNew ? "New drawings show on every frame" : "New drawings belong to this frame"}<Kbd keys="p" /></span>}>
        <IconButton aria-label={pinNew ? "Pin new drawings to all frames: on" : "Pin new drawings to all frames: off"} aria-pressed={pinNew} icon={pinNew ? <Pin size={18} strokeWidth={1.75} /> : <PinOff size={18} strokeWidth={1.75} />} onClick={() => onPinNew(!pinNew)} />
      </Tooltip>
      <Tooltip placement={tip} content={<span className="flex items-center gap-2">Undo<Kbd keys="mod+z" /></span>}>
        <IconButton aria-label="Undo drawing" disabled={!drawingsApi.canUndo} icon={<Undo2 size={18} strokeWidth={1.75} />} onClick={drawingsApi.undo} />
      </Tooltip>
      <Tooltip placement={tip} content={<span className="flex items-center gap-2">Redo<Kbd keys="mod+shift+z" /></span>}>
        <IconButton aria-label="Redo drawing" disabled={!drawingsApi.canRedo} icon={<Redo2 size={18} strokeWidth={1.75} />} onClick={drawingsApi.redo} />
      </Tooltip>
      <Tooltip placement={tip} content={frameCount ? `Clear ${frameCount} drawing${frameCount === 1 ? "" : "s"} on this frame` : "No drawings on this frame"}>
        <IconButton aria-label="Clear drawings on this frame" disabled={!frameCount} icon={<Eraser size={18} strokeWidth={1.75} />} onClick={() => drawingsApi.clearFrame(frame)} />
      </Tooltip>
    </>
  );

  const zoomControls = (
    <>
      <Tooltip placement={tip} content={<span className="flex items-center gap-2">Zoom in<Kbd keys="+" /></span>}>
        <IconButton aria-label="Zoom in" disabled={zoom >= 4} icon={<ZoomIn size={18} strokeWidth={1.75} />} onClick={() => onZoom(Math.min(4, zoom * 1.25))} />
      </Tooltip>
      <Tooltip placement={tip} content={<span className="flex items-center gap-2">Zoom out<Kbd keys="-" /></span>}>
        <IconButton aria-label="Zoom out" disabled={zoom <= 1} icon={<ZoomOut size={18} strokeWidth={1.75} />} onClick={() => onZoom(Math.max(1, zoom / 1.25))} />
      </Tooltip>
    </>
  );

  if (sheet) {
    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-2" role="group" aria-label="Drawing tools">
          {TOOLS.map(toolButton)}
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t border-line-1 pt-3">
          {actions}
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

  return (
    <div
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation="vertical"
      className="pointer-events-auto flex max-h-full flex-col items-center gap-1 overflow-y-auto rounded-card border border-line-2/60 bg-surface-0/70 p-1 shadow-pop backdrop-blur-md [scrollbar-width:none]"
    >
      <div className="grid grid-cols-2 gap-0.5">{TOOLS.map(toolButton)}</div>
      <span className="h-px w-16 bg-line-2" aria-hidden />
      <div className="grid grid-cols-2 gap-0.5">
        {actions}
        {zoomControls}
      </div>
      {zoom > 1 ? (
        <button type="button" onClick={() => onZoom(1)} className="tabular rounded-chip px-1 py-0.5 font-mono text-caption text-ink-2 hover:text-ink-1" aria-label="Reset zoom">
          {zoom.toFixed(1)}×
        </button>
      ) : null}
      <SaveIndicator state={drawingsApi.saveState} error={drawingsApi.saveError} onRetry={drawingsApi.retry} compact />
    </div>
  );
}
