import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cx } from "./cx";

export type ToastTone = "neutral" | "success" | "error" | "info";

export type ToastAction =
  | { label: string; onClick: () => void }
  /** A real link (e.g. "Download" for an export), so no popup is needed after an await (U9). */
  | { label: string; href: string; download?: string | boolean };

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: ToastAction;
  /** ms; default 5 s, errors 8 s, toasts with an action 8 s. `Infinity` stays until dismissed. */
  duration?: number;
  /** Reuse an id to replace a toast in place (e.g. progress then done). */
  id?: string;
}

interface ToastRecord extends Required<Pick<ToastOptions, "title" | "tone">> {
  id: string;
  description?: string;
  action?: ToastAction;
  duration: number;
}

let toasts: ToastRecord[] = [];
const listeners = new Set<() => void>();
let seq = 0;
const emit = () => listeners.forEach((l) => l());

/** Show a toast from anywhere (components, mutation callbacks). Returns its id. */
export function toast(opts: ToastOptions): string {
  const id = opts.id ?? `t${++seq}`;
  const tone = opts.tone ?? "neutral";
  const duration = opts.duration ?? (tone === "error" || opts.action ? 8000 : 5000);
  const record: ToastRecord = { id, title: opts.title, description: opts.description, tone, action: opts.action, duration };
  const existing = toasts.findIndex((t) => t.id === id);
  toasts = existing >= 0 ? toasts.map((t, i) => (i === existing ? record : t)) : [...toasts, record].slice(-4);
  emit();
  return id;
}

export function dismissToast(id: string): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function useToast() {
  return { toast, dismiss: dismissToast };
}

const ICON: Record<ToastTone, typeof Info | null> = {
  neutral: null,
  success: CircleCheck,
  error: CircleAlert,
  info: Info,
};

const ICON_CLASS: Record<ToastTone, string> = {
  neutral: "",
  success: "text-positive",
  error: "text-negative",
  info: "text-info",
};

function ToastItem({ t }: { t: ToastRecord }) {
  const [paused, setPaused] = useState(false);
  const [shown, setShown] = useState(false);
  const remaining = useRef(t.duration);
  const started = useRef(0);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    remaining.current = t.duration;
  }, [t]);

  useEffect(() => {
    if (paused || !Number.isFinite(remaining.current)) return;
    started.current = performance.now();
    const timer = window.setTimeout(() => dismissToast(t.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current -= performance.now() - started.current;
    };
  }, [paused, t]);

  const Icon = ICON[t.tone];
  const action = t.action;
  const actionClass =
    "inline-flex min-h-target shrink-0 items-center rounded-chip px-2.5 text-sm font-semibold text-accent-line hover:bg-surface-4";

  return (
    <div
      role={t.tone === "error" ? "alert" : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cx(
        "pop-surface pointer-events-auto flex w-full items-start gap-3 rounded-[12px] py-3 pl-4 pr-2",
        "transition-[opacity,transform] duration-base ease-std",
        shown ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"
      )}
    >
      {Icon ? <Icon size={18} strokeWidth={1.75} className={cx("mt-px shrink-0", ICON_CLASS[t.tone])} aria-hidden /> : null}
      <div className="min-w-0 flex-1 py-px">
        <p className="text-base font-medium text-ink-1">{t.title}</p>
        {t.description ? <p className="mt-0.5 text-sm text-ink-2">{t.description}</p> : null}
      </div>
      {action ? (
        "href" in action ? (
          <a
            href={action.href}
            download={action.download === true ? "" : action.download || undefined}
            className={actionClass}
            onClick={() => dismissToast(t.id)}
          >
            {action.label}
          </a>
        ) : (
          <button
            type="button"
            className={actionClass}
            onClick={() => {
              dismissToast(t.id);
              action.onClick();
            }}
          >
            {action.label}
          </button>
        )
      ) : null}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => dismissToast(t.id)}
        className="inline-flex min-h-target min-w-target shrink-0 items-center justify-center rounded-chip text-ink-3 hover:bg-surface-4 hover:text-ink-1"
      >
        <X size={16} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/**
 * The toast region: bottom right on desktop, top on phones (spec 5). Mount once in the app shell.
 * It stays live while dialogs are open (`data-layer-keep-live`).
 */
export function ToastViewport() {
  const list = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => toasts,
    () => toasts
  );
  return createPortal(
    <div
      data-layer-keep-live
      aria-live="polite"
      className={cx(
        "pointer-events-none fixed z-toast flex flex-col gap-2",
        "inset-x-3 top-[calc(8px+var(--safe-top))]",
        "md:inset-x-auto md:bottom-6 md:right-6 md:top-auto md:w-[380px] md:flex-col-reverse"
      )}
    >
      {list.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>,
    document.body
  );
}
