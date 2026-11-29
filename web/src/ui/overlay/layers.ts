/**
 * The one layer manager for Menu, Popover, Tooltip, Dialog and Sheet (spec 6.4, U8, U17).
 *
 * - Escape closes the topmost layer only (captured before the keymap sees the key).
 * - A pointer press outside the topmost layer (and outside its trigger) closes it. Pressing inside a lower
 *   layer closes every layer above it.
 * - Closing returns focus to the trigger when focus was inside the layer or was lost to <body>.
 * - Modal layers make everything else inert (siblings up the tree), so Tab cannot leave them and screen
 *   readers ignore the background. Elements marked `data-layer-keep-live` (the toast region) stay live.
 * - Transient layers (tooltips) close on any press or Escape and never block other layers.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export type DismissReason = "escape" | "outside";

interface Layer {
  id: number;
  element: RefObject<HTMLElement>;
  trigger: RefObject<HTMLElement> | null;
  onDismiss: RefObject<(reason: DismissReason) => void>;
  modal: boolean;
  transient: boolean;
  dismissOnOutside: boolean;
}

const stack: Layer[] = [];
let nextId = 1;
let installed = false;

function contains(ref: RefObject<HTMLElement> | null, target: Node): boolean {
  return !!ref?.current && ref.current.contains(target);
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || stack.length === 0) return;
  const transient = [...stack].reverse().find((l) => l.transient);
  const top = transient ?? stack[stack.length - 1];
  e.preventDefault();
  e.stopPropagation();
  top.onDismiss.current?.("escape");
}

function onPointerDown(e: PointerEvent) {
  const target = e.target;
  if (!(target instanceof Node)) return;
  stack.filter((l) => l.transient).forEach((l) => l.onDismiss.current?.("outside"));
  const persistent = stack.filter((l) => !l.transient);
  if (persistent.length === 0) return;
  const insideIndex = persistent.map((l) => contains(l.element, target)).lastIndexOf(true);
  if (insideIndex >= 0) {
    // Close layers stacked above the one that was pressed.
    persistent
      .slice(insideIndex + 1)
      .reverse()
      .forEach((l) => l.dismissOnOutside && !contains(l.trigger, target) && l.onDismiss.current?.("outside"));
    return;
  }
  const top = persistent[persistent.length - 1];
  if (top.dismissOnOutside && !contains(top.trigger, target)) top.onDismiss.current?.("outside");
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("pointerdown", onPointerDown, true);
}

/** Make every element outside `el` inert; returns a function that restores exactly what it changed. */
function inertOthers(el: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const sib of Array.from(parent.children)) {
      if (sib === node || !(sib instanceof HTMLElement)) continue;
      if (sib.inert || sib.hasAttribute("data-layer-keep-live") || sib.tagName === "SCRIPT") continue;
      sib.inert = true;
      changed.push(sib);
    }
  }
  return () => changed.forEach((s) => (s.inert = false));
}

export interface UseLayerOptions {
  open: boolean;
  onDismiss: (reason: DismissReason) => void;
  /** The layer's panel (the part that counts as "inside"). */
  element: RefObject<HTMLElement>;
  /** The control that opened the layer; receives focus back on close. */
  trigger?: RefObject<HTMLElement> | null;
  modal?: boolean;
  transient?: boolean;
  dismissOnOutside?: boolean;
  /** Return focus to the trigger on close. Default true for non-transient layers. */
  returnFocus?: boolean;
}

/** Register an open overlay with the manager. */
export function useLayer({
  open,
  onDismiss,
  element,
  trigger = null,
  modal = false,
  transient = false,
  dismissOnOutside = true,
  returnFocus = !transient,
}: UseLayerOptions): void {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useLayoutEffect(() => {
    if (!open) return;
    install();
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer: Layer = { id: nextId++, element, trigger, onDismiss: dismissRef, modal, transient, dismissOnOutside };
    stack.push(layer);
    const restoreInert = modal && element.current ? inertOthers(element.current) : null;
    return () => {
      const i = stack.indexOf(layer);
      if (i >= 0) stack.splice(i, 1);
      restoreInert?.();
      if (!returnFocus) return;
      const target = trigger?.current ?? previouslyFocused;
      // After the commit: React restores the pre-commit selection at the end of a commit, which would undo a
      // focus move made here during the mutation phase.
      queueMicrotask(() => {
        const active = document.activeElement;
        const lost = !active || active === document.body || (element.current?.contains(active) ?? false);
        if (lost && target && target.isConnected) target.focus({ preventScroll: true });
      });
    };
  }, [open, element, trigger, modal, transient, dismissOnOutside, returnFocus]);
}

/** Keep an overlay mounted through its exit transition. `visible` flips one frame after mount for enter transitions. */
export function usePresence(open: boolean, exitMs = 200): { mounted: boolean; visible: boolean } {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)));
      return () => cancelAnimationFrame(raf);
    }
    setVisible(false);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = window.setTimeout(() => setMounted(false), reduce ? 0 : exitMs);
    return () => window.clearTimeout(t);
  }, [open, exitMs]);
  return { mounted: mounted || open, visible: visible && open };
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0);
}

/**
 * Trap Tab inside `element` while open and move focus in on open
 * (to `initialFocus`, else the first focusable control, else the panel itself).
 */
export function useFocusTrap(element: RefObject<HTMLElement>, open: boolean, initialFocus?: RefObject<HTMLElement> | null) {
  useEffect(() => {
    const root = element.current;
    if (!open || !root) return;
    const target = initialFocus?.current ?? focusableIn(root)[0] ?? root;
    target.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = focusableIn(root);
      if (items.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    root.addEventListener("keydown", onKey);
    return () => root.removeEventListener("keydown", onKey);
  }, [element, open, initialFocus]);
}
