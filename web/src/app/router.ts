/**
 * Hash router (spec 5). Links are real `<a href="#/...">` so middle-click and open-in-new-tab work.
 * Old v5 routes redirect to their v6 equivalent with `history.replaceState`, so Back still works.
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
  | "train"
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
export type BallTab = "summary" | "metrics" | "moments" | "ball" | "notes";
export type BallMode = "video" | "split" | "3d" | "moments";
export type CompareMode = "side" | "overlay" | "3d" | "numbers";
export type CompareSync = "ffc" | "br" | "warp";
export type CaptureMode = "guide" | "live" | "delay" | "upload" | "net" | "dual";
export type SettingsSection = "profile" | "pitch" | "units" | "appearance" | "privacy" | "data" | "deleted" | "engine" | "about";
export type HelpSection = "metrics" | "shortcuts" | "filming" | "honesty" | "faq";
/** Film guide sections that a Refusal's "How to unlock" link can open. */
export type FilmGuideSection = "side_on" | "behind" | "front_on" | "dual" | "fps" | "calibration" | "framing" | "lighting";

export const BALL_TABS: BallTab[] = ["summary", "metrics", "moments", "ball", "notes"];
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
  ["train", "/train"],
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
  story: "summary",
  practice: "summary",
  details: "metrics",
  lab: "metrics",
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
      return href.ball(id, { t, tab: v6Tab && v6Tab !== "summary" ? v6Tab : undefined });
    }
    case "card": {
      const id = parts[1] ? safeDecode(parts[1]) : null;
      return id ? href.report(id) : href.library();
    }
    case "deliveries":
      if (bowler) setCurrentBowlerId(bowler);
      return href.library();
    case "spell": {
      if (bowler) setCurrentBowlerId(bowler);
      const session = q.get("session");
      return session ? href.session(session) : href.workload();
    }
    case "practice":
      if (bowler) setCurrentBowlerId(bowler);
      return href.train();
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
  ball: (id: string, q: { t?: number; tab?: BallTab; mode?: BallMode } = {}) =>
    buildHash(`/ball/${enc(id)}`, { t: q.t, tab: q.tab === "summary" ? null : q.tab, mode: q.mode === "video" ? null : q.mode }),
  report: (id: string) => `#/ball/${enc(id)}/report`,
  compare: (q: { a?: string; b?: string; ref?: string; mode?: CompareMode; sync?: CompareSync } = {}) => buildHash("/compare", q),
  progress: (q: { metric?: string; view?: string; range?: string } = {}) => buildHash("/progress", q),
  train: (q: { drill?: string } = {}) => buildHash("/train", q),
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
