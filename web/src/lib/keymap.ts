/**
 * One scoped keyboard registry for the whole app (spec 8.5, U16).
 *
 * - A single window `keydown` listener dispatches to registered bindings.
 * - Bindings never fire while focus is in an input, textarea, select, button, link, tab, slider,
 *   menu item, option, radio, checkbox, switch, combobox or contentEditable element. Only bindings
 *   marked `global` (modifier shortcuts such as Mod+K) fire there.
 * - Region bindings fire only while focus is inside their region element. Clicking a non-focusable part
 *   of a region focuses the region, so "click the stage, press Space" works. A region registered with
 *   `fallback: true` also receives keys when nothing is focused (page load, after a route change).
 * - The innermost region wins; later registrations win inside the same region; globals come last.
 */
import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

export interface KeyBinding {
  /** "space", "arrowleft", "shift+arrowleft", "mod+k", "alt+1", "?", "[", "j". Several keys may share a binding. */
  keys: string | string[];
  run: (e: KeyboardEvent) => void;
  /** Shown in the `?` overlay. */
  description: string;
  /** Overlay group heading, e.g. "Playback". */
  group?: string;
  /** Fire even when focus is in a text field or control. Use only for modifier shortcuts. */
  global?: boolean;
  /** Skip the binding when this returns false. */
  when?: () => boolean;
  /** Default true. */
  preventDefault?: boolean;
  /** Hide from the overlay (aliases such as "<" for Shift+","). */
  hidden?: boolean;
}

interface Entry {
  id: number;
  region: RefObject<HTMLElement> | null;
  fallback: boolean;
  bindings: RefObject<KeyBinding[]>;
  enabled: RefObject<boolean>;
}

const entries: Entry[] = [];
const listeners = new Set<() => void>();
let version = 0;
let nextId = 1;
let installed = false;

const bump = () => {
  version += 1;
  listeners.forEach((l) => l());
};

const INTERACTIVE_SELECTOR = [
  "input",
  "textarea",
  "select",
  "button",
  "a[href]",
  "summary",
  "[contenteditable='']",
  "[contenteditable='true']",
  "[role='tab']",
  "[role='slider']",
  "[role='menuitem']",
  "[role='menuitemradio']",
  "[role='menuitemcheckbox']",
  "[role='option']",
  "[role='radio']",
  "[role='checkbox']",
  "[role='switch']",
  "[role='combobox']",
  "[role='textbox']",
  "[role='spinbutton']",
].join(",");

/** True when key presses on this element belong to the element (typing, activating, moving inside a group). */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest(INTERACTIVE_SELECTOR) !== null && !target.matches("[data-keymap-region]");
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

interface ParsedKey {
  key: string;
  mod: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

function parseKey(spec: string): ParsedKey {
  const m = /^((?:(?:mod|ctrl|meta|alt|shift)\+)*)(.+)$/i.exec(spec.trim());
  const mods = (m?.[1] ?? "").toLowerCase();
  return {
    key: (m?.[2] ?? spec).toLowerCase(),
    mod: mods.includes("mod+"),
    ctrl: mods.includes("ctrl+"),
    meta: mods.includes("meta+"),
    alt: mods.includes("alt+"),
    shift: mods.includes("shift+"),
  };
}

function eventKeyName(e: KeyboardEvent): string {
  // Alt changes e.key on macOS (Alt+1 is "¡"), so read the physical key instead.
  if (e.altKey) {
    if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
    if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  }
  if (e.key === " " || e.code === "Space") return "space";
  return e.key.toLowerCase();
}

function matches(spec: ParsedKey, e: KeyboardEvent, name: string): boolean {
  if (spec.key !== name) return false;
  const wantMeta = spec.meta || (spec.mod && IS_MAC);
  const wantCtrl = spec.ctrl || (spec.mod && !IS_MAC);
  if (e.metaKey !== wantMeta || e.ctrlKey !== wantCtrl || e.altKey !== spec.alt) return false;
  // Shift is part of a printable symbol ("?", "+", "<"), so only letters and named keys check it.
  const printableSymbol = name.length === 1 && !/[a-z0-9]/.test(name);
  return printableSymbol || e.shiftKey === spec.shift;
}

function depth(el: Element): number {
  let d = 0;
  for (let n: Element | null = el; n; n = n.parentElement) d += 1;
  return d;
}

function isPassiveFocus(active: Element | null): boolean {
  return !active || active === document.body || active === document.documentElement || active.hasAttribute("data-keymap-passive");
}

function onKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return;
  const name = eventKeyName(e);
  const interactive = isInteractiveTarget(e.target);
  const active = document.activeElement;
  const live = entries.filter((en) => en.enabled.current);

  const regional = live
    .filter((en) => en.region?.current && active && en.region.current.contains(active))
    .sort((a, b) => depth(b.region!.current!) - depth(a.region!.current!) || b.id - a.id);
  const fallbacks = isPassiveFocus(active)
    ? live.filter((en) => en.fallback && en.region?.current).sort((a, b) => b.id - a.id)
    : [];
  const globals = live.filter((en) => !en.region).sort((a, b) => b.id - a.id);

  for (const en of [...regional, ...fallbacks, ...globals]) {
    for (const b of en.bindings.current ?? []) {
      if (interactive && !b.global) continue;
      const specs = (Array.isArray(b.keys) ? b.keys : [b.keys]).map(parseKey);
      if (!specs.some((s) => matches(s, e, name))) continue;
      if (b.when && !b.when()) continue;
      if (b.preventDefault !== false) e.preventDefault();
      b.run(e);
      return;
    }
  }
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("keydown", onKeyDown);
}

function isFocusable(el: Element): boolean {
  return el.closest("input,textarea,select,button,a[href],[tabindex]:not([tabindex='-1']),[contenteditable='true']") !== null;
}

export interface UseKeymapOptions {
  /** Scope the bindings to this element. Omit for app-wide bindings. */
  region?: RefObject<HTMLElement>;
  /** Region also receives keys when nothing has focus. */
  fallback?: boolean;
  enabled?: boolean;
}

/**
 * Register bindings for the lifetime of the calling component. The bindings array may change every render.
 */
export function useKeymap(bindings: KeyBinding[], options: UseKeymapOptions = {}): void {
  const bindingsRef = useRef<KeyBinding[]>(bindings);
  bindingsRef.current = bindings;
  const enabledRef = useRef<boolean>(options.enabled ?? true);
  const enabledNow = options.enabled ?? true;
  enabledRef.current = enabledNow;
  useEffect(bump, [enabledNow]);
  const { region, fallback = false } = options;

  useEffect(() => {
    install();
    const entry: Entry = { id: nextId++, region: region ?? null, fallback, bindings: bindingsRef, enabled: enabledRef };
    entries.push(entry);
    bump();
    return () => {
      const i = entries.indexOf(entry);
      if (i >= 0) entries.splice(i, 1);
      bump();
    };
  }, [region, fallback]);

  // Make the region focusable and focus it when the user clicks a non-focusable part of it.
  useEffect(() => {
    const el = region?.current;
    if (!el) return;
    el.setAttribute("data-keymap-region", "");
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Element && !isFocusable(e.target)) el.focus({ preventScroll: true });
    };
    el.addEventListener("pointerdown", onPointerDown);
    return () => el.removeEventListener("pointerdown", onPointerDown);
  }, [region]);
}

export interface ActiveBindingGroup {
  group: string;
  bindings: Array<{ keys: string[]; description: string }>;
}

/** Every enabled, visible binding currently registered, grouped for the `?` overlay. */
export function useActiveBindings(): ActiveBindingGroup[] {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
    () => version
  );
  const groups = new Map<string, ActiveBindingGroup>();
  for (const en of entries) {
    if (!en.enabled.current) continue;
    for (const b of en.bindings.current ?? []) {
      if (b.hidden) continue;
      const g = b.group ?? (en.region ? "This screen" : "Anywhere");
      if (!groups.has(g)) groups.set(g, { group: g, bindings: [] });
      const keys = Array.isArray(b.keys) ? b.keys : [b.keys];
      const list = groups.get(g)!.bindings;
      if (!list.some((x) => x.description === b.description)) list.push({ keys, description: b.description });
    }
  }
  return [...groups.values()];
}

const KEY_GLYPHS: Record<string, string> = {
  space: "Space",
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  escape: "Esc",
  enter: "Enter",
  home: "Home",
  end: "End",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
};

/** Human key caps for one key spec: "mod+k" is ["⌘", "K"] on a Mac and ["Ctrl", "K"] elsewhere. */
export function keyCaps(spec: string): string[] {
  const p = parseKey(spec);
  const caps: string[] = [];
  if (p.mod) caps.push(IS_MAC ? "⌘" : "Ctrl");
  if (p.ctrl) caps.push("Ctrl");
  if (p.meta) caps.push(IS_MAC ? "⌘" : "Win");
  if (p.alt) caps.push(IS_MAC ? "⌥" : "Alt");
  if (p.shift) caps.push("Shift");
  caps.push(KEY_GLYPHS[p.key] ?? (p.key.length === 1 ? p.key.toUpperCase() : p.key.charAt(0).toUpperCase() + p.key.slice(1)));
  return caps;
}

export const isMac = IS_MAC;
