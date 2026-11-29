import { useRef, useState, type ReactNode } from "react";
import { UploadCloud } from "lucide-react";
import { Button, cx } from "../../../ui";
import { VIDEO_ACCEPT, isVideoFile } from "./constants";

export interface DropZoneProps {
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  onRejected?: (names: string[]) => void;
  title: string;
  body: ReactNode;
  buttonLabel: string;
  compact?: boolean;
  disabled?: boolean;
}

/** Drag and drop plus a real file button (keyboard and touch users never need to drag). */
export function DropZone({ multiple, onFiles, onRejected, title, body, buttonLabel, compact, disabled }: DropZoneProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  const take = (list: FileList | null) => {
    if (!list || disabled) return;
    const all = Array.from(list);
    const ok = all.filter(isVideoFile);
    const bad = all.filter((f) => !isVideoFile(f)).map((f) => f.name);
    if (bad.length) onRejected?.(bad);
    if (ok.length) onFiles(multiple ? ok : ok.slice(0, 1));
  };

  return (
    <div
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = disabled ? "none" : "copy";
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        take(e.dataTransfer.files);
      }}
      className={cx(
        "relative flex rounded-sheet border border-dashed transition-colors duration-base ease-std",
        compact ? "flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4" : "flex-col items-center justify-center gap-4 px-6 py-12 text-center md:py-14",
        over ? "border-ink-1 bg-accent-soft" : "border-line-3 bg-surface-2",
        disabled && "opacity-60"
      )}
    >
      <UploadCloud size={compact ? 20 : 24} strokeWidth={1.5} className="shrink-0 text-ink-2" aria-hidden />
      <div className={compact ? "min-w-[12rem] flex-1" : undefined}>
        <p className={cx("text-ink-1", compact ? "text-base font-medium" : "text-title")}>{over ? "Drop to add" : title}</p>
        <div className={cx("mt-1 max-w-[52ch] text-ink-3", compact ? "text-sm" : "mx-auto text-base")}>{body}</div>
      </div>
      <Button variant={compact ? "secondary" : "primary"} size={compact ? "md" : "lg"} disabled={disabled} onClick={() => input.current?.click()}>
        {buttonLabel}
      </Button>
      <input
        ref={input}
        type="file"
        accept={VIDEO_ACCEPT}
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
