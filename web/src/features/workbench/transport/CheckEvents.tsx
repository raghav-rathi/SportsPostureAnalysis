/**
 * Check events (spec 8.5): a guided review. Each detected event is proposed in turn at the playhead; the
 * arrow keys (or the buttons) nudge it, Enter accepts and moves on, Esc cancels. Saving posts only the
 * changed events, the server recomputes and logs the edit, and the toast confirms.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowLeft, ArrowRight, Check, History, RotateCcw, X } from "lucide-react";
import { errorMessage } from "../../../lib/api";
import { useKeymap, type KeyBinding } from "../../../lib/keymap";
import { usePlayback, usePlaybackControls } from "../../../lib/playback";
import { useEditEvents } from "../../../lib/queries";
import { formatDateTime } from "../../../lib/format";
import type { EventEditRequest, EventKey } from "../../../lib/types";
import { EVENT_ORDER, eventLabel } from "../../../lib/vocabulary";
import { Button, IconButton, Kbd, cx, toast } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";

type Proposed = Record<EventKey, number | null>;

export interface CheckEventsProps {
  region: RefObject<HTMLElement>;
  onClose: () => void;
  className?: string;
}

const isEventKey = (k: string): k is EventKey => (EVENT_ORDER as string[]).includes(k);
/** Event pairs that must be on different frames (server rule `event_order`). */
const STRICT_PAIRS: Array<[EventKey, EventKey]> = [
  ["bfc", "ffc"],
  ["uah", "br"],
  ["ffc", "br"],
];
const frameText = (f: number | null | undefined) => (typeof f === "number" ? String(Math.round(f)) : "none");

export function CheckEvents({ region, onClose, className }: CheckEventsProps) {
  const wb = useWorkbench();
  const { frame } = usePlayback();
  const controls = usePlaybackControls();
  const edit = useEditEvents(wb.id);
  const original = wb.events;
  const [proposed, setProposed] = useState<Proposed>(() => ({ ...original }));
  const [resets, setResets] = useState<Set<EventKey>>(() => new Set());
  const [step, setStep] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const reviewing = step < EVENT_ORDER.length;
  const key = EVENT_ORDER[Math.min(step, EVENT_ORDER.length - 1)];
  const research = wb.researchView;
  const history = wb.detail.event_edits ?? [];
  const editedKeys = useMemo(() => new Set(history.map((h) => h.event).filter(isEventKey)), [history]);

  // Propose the current event at the playhead.
  useEffect(() => {
    if (!reviewing) return;
    const f = proposed[key] ?? original[key];
    if (typeof f === "number") controls.seek(f);
    region.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const refocus = () => region.current?.focus({ preventScroll: true });

  const accept = () => {
    setProposed((p) => ({ ...p, [key]: frame }));
    setResets((r) => {
      const n = new Set(r);
      n.delete(key);
      return n;
    });
    setStep((s) => s + 1);
    refocus();
  };
  const skip = () => {
    setStep((s) => s + 1);
    refocus();
  };
  const back = () => {
    setStep((s) => Math.max(0, s - 1));
    refocus();
  };
  const nudge = (d: number) => {
    controls.step(d);
    refocus();
  };

  const changes = useMemo(() => {
    const body: EventEditRequest = {};
    for (const k of EVENT_ORDER) {
      if (resets.has(k)) body[k] = null;
      else if (proposed[k] !== original[k] && typeof proposed[k] === "number") body[k] = proposed[k];
    }
    return body;
  }, [proposed, original, resets]);
  const changeCount = Object.keys(changes).length;

  const orderProblem = useMemo(() => {
    const seq = EVENT_ORDER.filter((k) => !resets.has(k))
      .map((k) => ({ k, f: proposed[k] }))
      .filter((x): x is { k: EventKey; f: number } => typeof x.f === "number");
    for (let i = 1; i < seq.length; i++) {
      if (seq[i].f < seq[i - 1].f) return `${eventLabel(seq[i].k, research, true)} comes before ${eventLabel(seq[i - 1].k, research)}.`;
    }
    // The server also rejects these pairs on the same frame.
    for (const [a, b] of STRICT_PAIRS) {
      const fa = seq.find((x) => x.k === a)?.f;
      const fb = seq.find((x) => x.k === b)?.f;
      if (fa !== undefined && fa === fb) return `${eventLabel(a, research, true)} and ${eventLabel(b, research)} cannot be on the same frame.`;
    }
    return null;
  }, [proposed, resets, research]);

  const savingRef = useRef(false);
  const save = async () => {
    if (savingRef.current || edit.isPending) return;
    savingRef.current = true;
    try {
      await edit.mutateAsync(changes);
      await wb.refresh();
      toast({ title: "Metrics updated with your event edits", tone: "success" });
      onClose();
    } catch (err) {
      toast({ title: "Could not save your event edits", description: errorMessage(err), tone: "error" });
    } finally {
      savingRef.current = false;
    }
  };

  const bindings = useMemo<KeyBinding[]>(
    () => [
      { keys: "enter", run: () => (reviewing ? accept() : changeCount && !orderProblem ? void save() : undefined), description: "Accept this event", group: "Check events" },
      { keys: "escape", run: onClose, description: "Cancel checking events", group: "Check events" },
      { keys: ["arrowleft", ","], run: () => nudge(-1), description: "Nudge back 1 frame", group: "Check events", when: () => reviewing },
      { keys: ["arrowright", "."], run: () => nudge(1), description: "Nudge forward 1 frame", group: "Check events", when: () => reviewing },
      { keys: "shift+arrowleft", run: () => nudge(-5), description: "Nudge back 5 frames", group: "Check events", when: () => reviewing },
      { keys: "shift+arrowright", run: () => nudge(5), description: "Nudge forward 5 frames", group: "Check events", when: () => reviewing },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reviewing, step, frame, changeCount, orderProblem, changes]
  );
  useKeymap(bindings, { region, fallback: true });

  const detected = original[key];
  const delta = typeof detected === "number" ? frame - detected : null;

  return (
    <div
      ref={panelRef}
      role="region"
      aria-label="Check events"
      className={cx("w-full max-w-[560px] rounded-card border border-line-2 bg-surface-3/95 p-4 shadow-pop backdrop-blur-md", className)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label uppercase text-ink-3">{reviewing ? `Check events · ${step + 1} of ${EVENT_ORDER.length}` : "Check events · review"}</p>
          <h2 className="mt-1 text-lg text-ink-1">
            {reviewing ? `Is this ${eventLabel(key, research)}?` : changeCount ? `Save ${changeCount} event ${changeCount === 1 ? "edit" : "edits"}?` : "No changes to save"}
          </h2>
        </div>
        <div className="flex items-center gap-1">
          {history.length ? (
            <IconButton
              aria-label={showHistory ? "Hide edit history" : `Show edit history (${history.length})`}
              aria-pressed={showHistory}
              size="sm"
              icon={<History size={16} strokeWidth={1.75} />}
              onClick={() => setShowHistory((s) => !s)}
            />
          ) : null}
          <IconButton aria-label="Cancel checking events" size="sm" icon={<X size={16} strokeWidth={1.75} />} onClick={onClose} />
        </div>
      </div>

      {reviewing ? (
        <>
          <p className="mt-2 text-base text-ink-2">
            {typeof detected === "number"
              ? delta === 0
                ? "This is the detected frame. Nudge it if the moment is earlier or later."
                : `Moved ${Math.abs(delta!)} ${Math.abs(delta!) === 1 ? "frame" : "frames"} ${delta! > 0 ? "later" : "earlier"} than detected.`
              : "This event was not detected. Step to the right frame, then accept it, or skip."}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" icon={<ArrowLeft size={16} strokeWidth={1.75} />} onClick={() => nudge(-1)} aria-label="Nudge back 1 frame">
              1 frame
            </Button>
            <Button size="sm" variant="secondary" iconAfter={<ArrowRight size={16} strokeWidth={1.75} />} onClick={() => nudge(1)} aria-label="Nudge forward 1 frame">
              1 frame
            </Button>
            <span className="flex-1" />
            {step > 0 ? (
              <Button size="sm" variant="ghost" onClick={back}>
                Back
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={skip}>
              {typeof detected === "number" ? "Keep detected" : "Skip"}
            </Button>
            <Button size="sm" variant="primary" icon={<Check size={16} strokeWidth={2} />} onClick={accept}>
              Use this frame
            </Button>
          </div>
          <p className="kbd-hint mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-3">
            <span className="flex items-center gap-1"><Kbd keys="arrowleft" /><Kbd keys="arrowright" /> nudge</span>
            <span className="flex items-center gap-1"><Kbd keys="enter" /> accept</span>
            <span className="flex items-center gap-1"><Kbd keys="escape" /> cancel</span>
          </p>
        </>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-line-1 rounded-control border border-line-1 bg-surface-2">
            {EVENT_ORDER.map((k) => {
              const was = original[k];
              const now = proposed[k];
              const changed = !resets.has(k) && now !== was && typeof now === "number";
              return (
                <li key={k} className="flex min-h-[40px] items-center gap-3 px-3 py-1.5 text-base">
                  <span className="flex-1 text-ink-2">{eventLabel(k, research, true)}</span>
                  <span className={cx("tabular font-mono text-sm", changed ? "text-ink-1" : "text-ink-3")}>
                    {resets.has(k) ? "reset to detected" : changed ? `frame ${was ?? "none"} → ${now}` : typeof was === "number" ? `frame ${was}` : "not detected"}
                  </span>
                  {editedKeys.has(k) ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<RotateCcw size={14} strokeWidth={1.75} />}
                      aria-pressed={resets.has(k)}
                      onClick={() =>
                        setResets((r) => {
                          const n = new Set(r);
                          if (n.has(k)) n.delete(k);
                          else n.add(k);
                          return n;
                        })
                      }
                    >
                      {resets.has(k) ? "Keep edit" : "Reset"}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {orderProblem ? <p className="mt-2 text-sm text-warning">Events are out of order: {orderProblem}</p> : null}
          <p className="mt-2 text-sm text-ink-3">Saving recomputes every metric. The detected events are kept, and your edit is logged.</p>
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setStep(EVENT_ORDER.length - 1)}>
              Back
            </Button>
            <Button size="sm" variant="primary" loading={edit.isPending} disabled={!changeCount || !!orderProblem} onClick={() => void save()}>
              Save and recompute
            </Button>
          </div>
        </>
      )}

      {showHistory && history.length ? (
        <div className="mt-4 border-t border-line-1 pt-3">
          <p className="text-label uppercase text-ink-3">Edit history</p>
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
            {[...history].reverse().map((h) => (
              <li key={h.id} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-ink-2">
                  {isEventKey(h.event) ? eventLabel(h.event, research, true) : h.event}:{" "}
                  <span className="tabular font-mono">{h.reset ? "reset to detected" : `frame ${frameText(h.old)} → ${frameText(h.new)}`}</span>
                </span>
                <span className="shrink-0 text-caption text-ink-3">
                  {h.who ? `${h.who}, ` : ""}
                  {formatDateTime(h.when)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
