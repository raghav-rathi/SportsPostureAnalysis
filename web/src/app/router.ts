/**
 * Hash router (Studio v7, docs/studio_v7_design.md section 4). Links are real `<a href="#/...">` so
 * middle-click and open-in-new-tab work. Redirects use `history.replaceState`, so Back still works:
 * - v5 hashes (`#/d/:id`, `#/card/:id`, `#/deliveries`, `#/spell`, `#/practice`, `#/upload`, `#/new`) go to
 *   their v7 pages;
 * - v6 `#/train` goes to `#/improve`, and `#/train?drill=x` to the drill page `#/improve/drills/x`.
 * Improve routes: `#/improve` (plan), `#/improve/learn`, `#/improve/learn/:phase`, `#/improve/drills`,
 * `#/improve/drills/:id`. The ball page `#/ball/:id` takes `tab` (review, numbers, flight, notes; the v6
 * names summary, metrics, moments and ball are read as their v7 tab), `step` (a review moment, a guide phase
 * id), `check` (one checkpoint inside that moment), `t` (frame) and `mode`.
 */
import { useMemo, useSyncExternalStore } from "react";
import { setCurrentBowlerId } from "../lib/bowler";

// ─────────────────────────────────────────────────────────────────────────────
// Route names and query vocabularies
// ─────────────────────────────────────────────────────────────────────────────

export type RouteName =
  | "home"
  | "library"
  | "session"
  | "ball"
  | "report"
  | "compare"
  | "progress"
  | "improve"
  | "learn"
  | "lesson"
  | "drills"
  | "drill"
  | "workload"
  | "squad"
  | "capture"
  | "settings"
  | "help"
  | "metric"
  | "share"
  | "devui"
  | "notfound";

export type LibraryView = "sessions" | "balls";
export type BallTab = "review" | "numbers" | "flight" | "notes";
/** v6 inspector tab names. Old links keep working: each maps to a v7 tab (and `moments` to the Moments stage view). */
export type LegacyBallTab = "summary" | "metrics" | "moments" | "ball";
export type BallMode = "video" | "split" | "3d" | "moments";
export type CompareMode = "side" | "overlay" | "3d" | "numbers";
export type CompareSync = "ffc" | "br" | "warp";
export type CaptureMode = "guide" | "live" | "delay" | "upload" | "net" | "dual";
export type SettingsSection = "profile" | "pitch" | "units" | "appearance" | "privacy" | "data" | "deleted" | "engine" | "about";
export type HelpSection = "metrics" | "shortcuts" | "filming" | "honesty" | "faq";
/** Film guide sections that a Refusal's "How to unlock" link can open. */
export type FilmGuideSection = "side_on" | "behind" | "front_on" | "dual" | "fps" | "calibration" | "framing" | "lighting";

export const BALL_TABS: BallTab[] = ["review", "numbers", "flight", "notes"];
const LEGACY_BALL_TAB: Record<LegacyBallTab, BallTab> = { summary: "review", metrics: "numbers", moments: "review", ball: "flight" };

/** A `tab` query value as a v7 tab, or null when it is neither a v7 nor a v6 name. */
export function ballTabOf(raw: string | null | undefined): BallTab | null {
  if (!raw) return null;
  if ((BALL_TABS as readonly string[]).includes(raw)) return raw as BallTab;
  return raw in LEGACY_BALL_TAB ? LEGACY_BALL_TAB[raw as LegacyBallTab] : null;
}
export const BALL_MODES: BallMode[] = ["video", "split", "3d", "moments"];
export const COMPARE_MODES: CompareMode[] = ["side", "overlay", "3d", "numbers"];
export const COMPARE_SYNCS: CompareSync[] = ["ffc", "br", "warp"];
export const CAPTURE_MODES: CaptureMode[] = ["guide", "live", "delay", "upload", "net", "dual"];
export const SETTINGS_SECTIONS: SettingsSection[] = ["profile", "pitch", "units", "appearance", "privacy", "data", "deleted", "engine", "about"];
export const HELP_SECTIONS: HelpSection[] = ["metrics", "shortcuts", "filming", "honesty", "faq"];

const PATTERNS: Array<[RouteName, string]> = [
  ["home", "/"],
  ["library", "/library"],
  ["session", "/session/:id"],
  ["report", "/ball/:id/report"],
  ["ball", "/ball/:id"],
  ["compare", "/compare"],
  ["progress", "/progress"],
  ["improve", "/improve"],
  ["learn", "/improve/learn"],
  ["lesson", "/improve/learn/:phase"],
  ["drills", "/improve/drills"],
  ["drill", "/improve/drills/:id"],
  ["workload", "/workload"],
  ["squad", "/squad"],
  ["capture", "/capture"],
  ["settings", "/settings"],
  ["metric", "/help/metric/:key"],
  ["help", "/help"],
  ["share", "/share/:token"],
  ["devui", "/dev/ui"],
];

// ─────────────────────────────────────────────────────────────────────────────
// Parsing
// ─────────────────────────────────────────────────────────────────────────────

export interface AppLocation {
  /** "/ball/abc" */
  path: string;
  query: URLSearchParams;
  /** In-page anchor after a second "#", e.g. "log" for "#/workload#log". */
  anchor: string | null;
  /** The raw hash. */
  hash: string;
}

export interface RouteMatch {
  name: RouteName;
  params: Record<string, string>;
  location: AppLocation;
}

export function parseLocation(hash: string): AppLocation {
  let raw = hash.replace(/^#/, "");
  let anchor: string | null = null;
  const anchorAt = raw.indexOf("#");
  if (anchorAt >= 0) {
    anchor = raw.slice(anchorAt + 1) || null;
    raw = raw.slice(0, anchorAt);
  }
  const [pathPart, queryPart = ""] = raw.split("?");
  const path = "/" + pathPart.split("/").filter(Boolean).join("/");
  return { path, query: new URLSearchParams(queryPart), anchor, hash };
}

export function matchRoute(location: AppLocation): RouteMatch {
  const parts = location.path.split("/").filter(Boolean);
  for (const [name, pattern] of PATTERNS) {
    const pp = pattern.split("/").filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(":")) {
        try {
          params[pp[i].slice(1)] = decodeURIComponent(parts[i]);
        } catch {
          ok = false;
        }
      } else if (pp[i] !== parts[i]) ok = false;
      if (!ok) break;
    }
    if (ok) return { name, params, location };
  }
  return { name: "notfound", params: {}, location };
}

// ─────────────────────────────────────────────────────────────────────────────
// v5 redirects (spec 5)
// ─────────────────────────────────────────────────────────────────────────────

const V5_TAB_TO_V6: Record<string, BallTab> = {
  story: "review",
  practice: "review",
  details: "numbers",
  lab: "numbers",
};

const V5_MODE_TO_V6: Record<string, CaptureMode> = {
  live: "live",
  clip: "upload",
  net: "net",
  dual: "dual",
};

/** `decodeURIComponent` that returns null for a malformed `%` sequence instead of throwing. */
function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** The v6 hash for an old v5 hash, or null when the hash is already v6. A malformed id goes to the library. */
export function redirectV5(location: AppLocation): string | null {
  const parts = location.path.split("/").filter(Boolean);
  const q = location.query;
  const bowler = q.get("bowler");
  switch (parts[0]) {
    case "d": {
      const id = parts[1] ? safeDecode(parts[1]) : null;
      if (!id) return href.library();
      const tab = parts[2];
      if (tab === "card") return href.report(id);
      const f = q.get("f");
      const t = f !== null && f !== "" && Number.isFinite(Number(f)) ? Math.max(0, Math.round(Number(f))) : undefined;
      const v6Tab = tab ? V5_TAB_TO_V6[tab] : undefined;
      return href.ball(id, { t, tab: v6Tab && v6Tab !== "review" ? v6Tab : undefined });
    }
    case "card": {
      const id = parts[1] ? safeDecode(parts[1]) : null;
      return id ? href.report(id) : href.library();
    }
    case "deliveries":
      if (bowler) setCurrentBowlerId(bowler);
      return href.library();
    case "balls":
      // The place is called Balls in the top bar; its route is `#/library`.
      return href.library();
    case "spell": {
      if (bowler) setCurrentBowlerId(bowler);
      const session = q.get("session");
      return session ? href.session(session) : href.workload();
    }
    case "practice":
      if (bowler) setCurrentBowlerId(bowler);
      return href.improve();
    case "train": {
      // v6 Train lives under Improve in v7; `?drill=` opens that drill's page.
      const drill = q.get("drill");
      return drill ? href.drill(drill) : href.improve();
    }
    case "upload":
    case "new": {
      if (bowler) setCurrentBowlerId(bowler);
      const mode = V5_MODE_TO_V6[q.get("mode") ?? "clip"] ?? "upload";
      return href.capture({ mode });
    }
    default:
      return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Location store
// ─────────────────────────────────────────────────────────────────────────────

const LOCATION_EVENT = "spa:locationchange";

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  window.addEventListener(LOCATION_EVENT, cb);
  return () => {
    window.removeEventListener("hashchange", cb);
    window.removeEventListener(LOCATION_EVENT, cb);
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Leave guard
// ─────────────────────────────────────────────────────────────────────────────

type LeaveGuard = () => string | null;
let leaveGuard: LeaveGuard | null = null;
let committedHash = "";

/** While set and returning a message, a hash change (Back, Forward, a link, a typed URL) asks before leaving. */
export function setLeaveGuard(guard: LeaveGuard | null): void {
  leaveGuard = guard;
}

/**
 * Install before anything else listens to `hashchange`, so a refused change never reaches React or the redirects.
 * Hash changes cannot be cancelled, so a refusal puts the previous hash back on the current history entry.
 */
export function installLeaveGuard(): void {
  committedHash = window.location.hash;
  window.addEventListener("hashchange", (e) => {
    const next = window.location.hash;
    const message = next === committedHash ? null : (leaveGuard?.() ?? null);
    if (!message) {
      committedHash = next;
      return;
    }
    e.stopImmediatePropagation();
    if (window.confirm(message)) {
      leaveGuard = null;
      committedHash = next;
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: e.oldURL, newURL: e.newURL }));
    } else {
      window.history.replaceState(window.history.state, "", committedHash);
    }
  });
  window.addEventListener(LOCATION_EVENT, () => {
    committedHash = window.location.hash;
  });
}

const getHash = () => window.location.hash;

/** Apply v5 redirects once at startup and on every hash change. */
export function installRedirects(): void {
  const apply = () => {
    const target = redirectV5(parseLocation(window.location.hash));
    if (target) navigate(target, { replace: true });
  };
  apply();
  window.addEventListener("hashchange", apply);
}

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  const hash = to.startsWith("#") ? to : `#${to}`;
  if (hash === window.location.hash) return;
  if (opts.replace) {
    window.history.replaceState(window.history.state, "", hash);
    window.dispatchEvent(new Event(LOCATION_EVENT));
  } else {
    window.location.hash = hash;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// In-app back
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every history entry this tab creates is numbered in `history.state.spaIdx`: 0 for the entry the app
 * opened on, then one more per hash change. The browser keeps the state per entry, so after Back or
 * Forward the number is the entry's own. An entry above 0 means the previous entry is ours.
 */
let lastIndex = 0;

function entryIndex(): number | null {
  const s: unknown = window.history.state;
  if (s && typeof s === "object" && "spaIdx" in s && typeof s.spaIdx === "number") return s.spaIdx;
  return null;
}

function markEntry(initial: boolean): void {
  let idx = entryIndex();
  if (idx === null) {
    idx = initial ? 0 : lastIndex + 1;
    const state: unknown = window.history.state;
    window.history.replaceState({ ...(state && typeof state === "object" ? state : {}), spaIdx: idx }, "");
  }
  lastIndex = idx;
}

/** Install before the app renders, so the entry is numbered before any page reads `canGoBack`. */
export function installHistoryIndex(): void {
  markEntry(true);
  window.addEventListener("hashchange", () => markEntry(false));
}

/** True when the previous history entry is an in-app page of this tab (a cold deep link has none). */
export function canGoBack(): boolean {
  return (entryIndex() ?? 0) > 0;
}

/** Back to the previous in-app page when there is one, else to the page's declared parent. */
export function goBack(fallback: string): void {
  if (canGoBack()) window.history.back();
  else navigate(fallback);
}

export function useLocation(): AppLocation {
  const hash = useSyncExternalStore(subscribe, getHash, () => "");
  return useMemo(() => parseLocation(hash), [hash]);
}

export function useRoute(): RouteMatch {
  const location = useLocation();
  return useMemo(() => matchRoute(location), [location]);
}

// ─────────────────────────────────────────────────────────────────────────────
// Query helpers
// ─────────────────────────────────────────────────────────────────────────────

type QueryValue = string | number | boolean | null | undefined;

function buildHash(path: string, query?: Record<string, QueryValue>, anchor?: string | null): string {
  const p = new URLSearchParams();
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === null || v === undefined || v === "" || v === false) continue;
      p.set(k, v === true ? "1" : String(v));
    }
  }
  const s = p.toString();
  return `#${path}${s ? `?${s}` : ""}${anchor ? `#${anchor}` : ""}`;
}

/** Merge a patch into the current query string (null or "" removes a key). Replaces history by default. */
export function setQuery(patch: Record<string, QueryValue>, opts: { replace?: boolean } = { replace: true }): void {
  const loc = parseLocation(window.location.hash);
  const next: Record<string, QueryValue> = Object.fromEntries(loc.query.entries());
  Object.assign(next, patch);
  navigate(buildHash(loc.path, next, loc.anchor), opts);
}

/**
 * One query parameter as state, for URL-bound tabs, modes and filters.
 * `allowed` restricts values; anything else reads as the fallback.
 */
export function useQueryParam<T extends string>(
  name: string,
  fallback: T,
  allowed?: readonly T[]
): [T, (value: T | null, opts?: { replace?: boolean }) => void] {
  const { query } = useLocation();
  const raw = query.get(name);
  const value = raw !== null && (!allowed || (allowed as readonly string[]).includes(raw)) ? (raw as T) : fallback;
  const set = (v: T | null, opts: { replace?: boolean } = { replace: true }) =>
    setQuery({ [name]: v === fallback ? null : v }, opts);
  return [value, set];
}

/** Integer query parameter (e.g. `t` frame), null when absent or not a number. */
export function useQueryInt(name: string): [number | null, (value: number | null) => void] {
  const { query } = useLocation();
  const raw = query.get(name);
  const n = raw !== null && raw !== "" && Number.isFinite(Number(raw)) ? Math.round(Number(raw)) : null;
  return [n, (v) => setQuery({ [name]: v })];
}

// ─────────────────────────────────────────────────────────────────────────────
// Href builders: always use these for links
// ─────────────────────────────────────────────────────────────────────────────

const enc = encodeURIComponent;

export const href = {
  home: () => "#/",
  library: (q: { view?: LibraryView; q?: string; session?: string; grade?: string; tag?: string } = {}) =>
    buildHash("/library", { ...q, view: q.view === "sessions" ? null : q.view }),
  session: (id: string) => `#/session/${enc(id)}`,
  /** `step` opens a review moment (a guide phase id), `check` one checkpoint inside it (its moment opens with it). */
  ball: (id: string, q: { t?: number; tab?: BallTab | LegacyBallTab; mode?: BallMode; step?: string; check?: string } = {}) => {
    const tab = ballTabOf(q.tab);
    const mode = q.mode ?? (q.tab === "moments" ? "moments" : undefined);
    return buildHash(`/ball/${enc(id)}`, {
      t: q.t,
      tab: tab === "review" ? null : tab,
      mode: mode === "video" ? null : mode,
      step: q.step,
      check: q.check,
    });
  },
  report: (id: string) => `#/ball/${enc(id)}/report`,
  compare: (q: { a?: string; b?: string; ref?: string; mode?: CompareMode; sync?: CompareSync } = {}) => buildHash("/compare", q),
  progress: (q: { metric?: string; view?: string; range?: string } = {}) => buildHash("/progress", q),
  improve: () => "#/improve",
  learn: () => "#/improve/learn",
  lesson: (phase: string) => `#/improve/learn/${enc(phase)}`,
  drills: (q: { lesson?: string; level?: number } = {}) => buildHash("/improve/drills", q),
  drill: (id: string) => `#/improve/drills/${enc(id)}`,
  workload: (opts: { log?: boolean } = {}) => buildHash("/workload", undefined, opts.log ? "log" : null),
  squad: () => "#/squad",
  capture: (q: { mode?: CaptureMode; section?: FilmGuideSection } = {}) => buildHash("/capture", q),
  filmGuide: (section?: FilmGuideSection) => buildHash("/capture", { mode: "guide", section }),
  settings: (section?: SettingsSection) => buildHash("/settings", { section }),
  help: (section?: HelpSection) => buildHash("/help", { section }),
  metric: (key: string) => `#/help/metric/${enc(key)}`,
  share: (token: string) => `#/share/${enc(token)}`,
  devUi: () => "#/dev/ui",
};
