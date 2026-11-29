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
        "relative flex flex-col items-center justify-center rounded-sheet border-2 border-dashed text-center transition-colors duration-base ease-std",
        compact ? "gap-2 px-5 py-6" : "gap-4 px-6 py-12 md:py-16",
        over ? "border-accent-line bg-accent-soft" : "border-line-2 bg-surface-2",
        disabled && "opacity-60"
      )}
    >
      <div className={cx("flex items-center justify-center rounded-full bg-surface-3 text-ink-2", compact ? "h-10 w-10" : "h-16 w-16")}>
        <UploadCloud size={compact ? 20 : 28} strokeWidth={1.75} aria-hidden />
      </div>
      <div>
        <p className={cx("text-ink-1", compact ? "text-lg" : "text-title")}>{over ? "Drop to add" : title}</p>
        <div className="mx-auto mt-1 max-w-[52ch] text-base text-ink-2">{body}</div>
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
