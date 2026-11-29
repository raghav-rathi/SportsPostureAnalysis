/**
 * The one typed client for the studio API.
 *
 * - Every failure becomes an `ApiError` with a plain-language `message` (never "[object Object]").
 *   It understands `{detail: {code, message, hint, fields?}}`, FastAPI 422 arrays, string details,
 *   plain-text or HTML 500s, and network failures.
 * - State-changing requests (POST, PATCH, PUT, DELETE) carry the per-install token in `X-SPA-Token`.
 *   The token comes from the same-origin `GET /api/session/bootstrap`. A 403 `bad_token` refetches the
 *   token once and retries.
 * - Long work (upload, scan, from-scan, fuse-dual, live session) returns 202 `{job_id}`; poll with `api.jobs.get`.
 */
import type {
  ActionGuide,
  BallReview,
  NextStep,
  ReviewDoneResponse,
  SelfCheckAnswer,
  SelfCheckClearResponse,
  SelfCheckResponse,
  ArchetypesResponse,
  BallMarkRequest,
  BallAnalysis,
  BallSuggestResponse,
  BaselineResponse,
  BootstrapResponse,
  BowlerCreateRequest,
  BowlerPatchRequest,
  BowlerProfile,
  BowlerSummary,
  BowlingArm,
  CalibrationPreviewResponse,
  CoachAnswer,
  CoachNote,
  CompareResponse,
  DeletedResponse,
  DeliveryDetail,
  DeliveryPatchRequest,
  DeliveryPatchResponse,
  Drill,
  EventEditRequest,
  ExportFormat,
  FieldLogResponse,
  RadarReading,
  FromScanRequest,
  FuseDualRequest,
  HealthResponse,
  Job,
  JobAccepted,
  LibraryQuery,
  LibraryResponse,
  LiveSessionMark,
  MetricDictionaryEntry,
  NoteCreateRequest,
  OverviewResponse,
  PlanLogRequest,
  PlanResponse,
  PlanUpdateRequest,
  ProgressResponse,
  RecomputeRequest,
  RecomputeResponse,
  ReelResponse,
  ScanJobResult,
  UploadJobResult,
  BatchJobResult,
  PlanLogEntry,
  ServerErrorDetail,
  SessionCreateRequest,
  SessionPatchRequest,
  SessionSummary,
  SessionSummaryResponse,
  ShareCreateRequest,
  ShareInfo,
  SharedBall,
  SpellAnalyticsResponse,
  SquadEntry,
  TelestratorShape,
  WorkloadLog,
  WorkloadLogRequest,
  WorkloadResponse,
  BallView,
} from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint: string | null;
  readonly fields: Array<{ field: string; problem: string }>;
  /** Guard reasons (fuse-dual 409), one plain sentence each. */
  readonly reasons: Array<{ code: string; message: string }>;

  constructor(status: number, detail: ServerErrorDetail) {
    super(detail.message);
    this.name = "ApiError";
    this.status = status;
    this.code = detail.code;
    this.hint = detail.hint;
    this.fields = detail.fields ?? [];
    this.reasons = detail.reasons ?? [];
  }

  /** Message plus hint, for toasts and error states. */
  get plain(): string {
    return this.hint ? `${this.message} ${this.hint}` : this.message;
  }
}

const STATUS_WORDS: Record<number, string> = {
  400: "The studio could not use that request.",
  401: "The studio needs you to sign in again.",
  403: "The studio refused this action.",
  404: "That item could not be found. It may have been deleted.",
  409: "That conflicts with something already saved.",
  413: "That file is too large for the studio.",
  415: "The studio cannot read that file type.",
  422: "Some values were not accepted.",
  429: "Too many requests at once. Wait a moment and try again.",
  500: "The studio server hit an error.",
  502: "The analysis engine failed on this request.",
  503: "The analysis engine is not available right now.",
  504: "The analysis engine took too long to answer.",
  507: "The studio has run out of disk space.",
};

const statusMessage = (status: number) => STATUS_WORDS[status] ?? `The studio answered with an error (HTTP ${status}).`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fieldName(loc: unknown): string {
  if (!Array.isArray(loc)) return "request";
  const parts = loc.map(String).filter((p) => !["body", "query", "path", "form"].includes(p));
  return parts.join(".") || "request";
}

/** Turn any error body into `{code, message, hint, fields}`. Exported for tests and upload code. */
export function parseErrorBody(status: number, body: unknown, rawText: string): ServerErrorDetail {
  const fallbackCode = status === 422 ? "invalid_input" : `http_${status}`;
  const detail = isRecord(body) ? body.detail : undefined;

  // {detail: {code, message, hint, fields?}}
  if (isRecord(detail) && typeof detail.message === "string") {
    const fields = Array.isArray(detail.fields)
      ? detail.fields.filter(isRecord).map((f) => ({ field: String(f.field ?? "request"), problem: String(f.problem ?? "") }))
      : undefined;
    const reasons = Array.isArray(detail.reasons)
      ? detail.reasons.filter(isRecord).map((r) => ({ code: String(r.code ?? "refused"), message: String(r.message ?? "") })).filter((r) => r.message)
      : undefined;
    return {
      code: typeof detail.code === "string" ? detail.code : fallbackCode,
      message: detail.message,
      hint: typeof detail.hint === "string" ? detail.hint : null,
      fields,
      reasons,
    };
  }

  // FastAPI 422: {detail: [{loc, msg, type}]}
  if (Array.isArray(detail)) {
    const fields = detail.filter(isRecord).map((e) => ({ field: fieldName(e.loc), problem: String(e.msg ?? "value not accepted") }));
    const names = [...new Set(fields.map((f) => f.field))].join(", ");
    return {
      code: "invalid_input",
      message: names ? `Some values were not accepted: ${names}.` : statusMessage(422),
      hint: fields[0] ? `${fields[0].field}: ${fields[0].problem}` : null,
      fields,
    };
  }

  // {detail: "plain words"}
  if (typeof detail === "string" && detail.trim()) {
    return { code: fallbackCode, message: detail.trim(), hint: null };
  }

  // {message: "..."} from proxies
  if (isRecord(body) && typeof body.message === "string") {
    return { code: fallbackCode, message: body.message, hint: null };
  }

  // Plain text: keep it only when it reads as a short sentence, never an HTML page or a stack trace.
  const text = rawText.trim();
  const looksPlain = text.length > 0 && text.length <= 240 && !/[<>{}]/.test(text) && !text.includes("\n");
  return {
    code: fallbackCode,
    message: looksPlain ? text : statusMessage(status),
    hint: status >= 500 ? "Try again. If it keeps happening, restart the studio and check its terminal output." : null,
  };
}

export function networkError(cause: unknown): ApiError {
  const aborted = cause instanceof DOMException && cause.name === "AbortError";
  return new ApiError(0, {
    code: aborted ? "aborted" : "network",
    message: aborted ? "The request was cancelled." : "Cannot reach the studio server.",
    hint: aborted ? null : "Check that the studio is running and this page points at it, then try again.",
  });
}

/** Plain words for any thrown value (ApiError, Error, string, unknown). */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.plain;
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return "Something went wrong.";
}

// ─────────────────────────────────────────────────────────────────────────────
// Install token
// ─────────────────────────────────────────────────────────────────────────────

export const TOKEN_HEADER = "X-SPA-Token";
const MUTATING = new Set(["POST", "PATCH", "PUT", "DELETE"]);
let tokenPromise: Promise<string> | null = null;

async function fetchToken(): Promise<string> {
  let res: Response;
  try {
    res = await fetch("/api/session/bootstrap", { credentials: "same-origin", cache: "no-store" });
  } catch (err) {
    throw networkError(err);
  }
  if (!res.ok) {
    const text = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    const detail = parseErrorBody(res.status, body, text);
    throw new ApiError(res.status, {
      ...detail,
      message: `Could not get the studio access token. ${detail.message}`,
    });
  }
  const data = (await res.json()) as BootstrapResponse;
  if (!data.token) throw new ApiError(res.status, { code: "bad_token", message: "The studio sent an empty access token.", hint: null });
  return data.token;
}

/** The per-install token, fetched once per page load (and again after a `bad_token` answer). */
export function getInstallToken(refresh = false): Promise<string> {
  if (refresh || !tokenPromise) {
    tokenPromise = fetchToken();
    tokenPromise.catch(() => {
      tokenPromise = null;
    });
  }
  return tokenPromise;
}

// ─────────────────────────────────────────────────────────────────────────────
// Core request
// ─────────────────────────────────────────────────────────────────────────────

type Query = Record<string, string | number | boolean | null | undefined>;

export function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === null || v === undefined || v === "") continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `${path}${path.includes("?") ? "&" : "?"}${s}` : path;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  query?: Query;
  json?: unknown;
  form?: FormData;
  signal?: AbortSignal;
}

async function send(path: string, opts: RequestOptions, token: string | null): Promise<Response> {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form;
  }
  if (token) headers[TOKEN_HEADER] = token;
  try {
    return await fetch(withQuery(path, opts.query), {
      method,
      headers,
      body,
      signal: opts.signal,
      credentials: "same-origin",
    });
  } catch (err) {
    throw networkError(err);
  }
}

async function readError(res: Response): Promise<ApiError> {
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return new ApiError(res.status, parseErrorBody(res.status, body, text));
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const needsToken = MUTATING.has(method);
  let res = await send(path, opts, needsToken ? await getInstallToken() : null);
  if (res.status === 403 && needsToken) {
    const err = await readError(res);
    if (err.code !== "bad_token") throw err;
    res = await send(path, opts, await getInstallToken(true));
  }
  if (!res.ok) throw await readError(res);
  if (res.status === 204) return undefined as T;
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("json")) {
    throw new ApiError(res.status, {
      code: "unexpected_response",
      message: "The studio answered with something other than data.",
      hint: "The page may be pointing at the wrong server.",
    });
  }
  return (await res.json()) as T;
}

/**
 * Multipart upload with progress (XMLHttpRequest, because fetch has no upload progress).
 * Carries the install token and retries once on `bad_token`, like `request`.
 */
export function uploadWithProgress<T>(
  path: string,
  form: FormData,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal
): Promise<T> {
  const attempt = (token: string) =>
    new Promise<{ status: number; text: string; type: string }>((resolve, reject) => {
      if (signal?.aborted) {
        reject(networkError(new DOMException("aborted", "AbortError")));
        return;
      }
      const xhr = new XMLHttpRequest();
      const onAbort = () => xhr.abort();
      xhr.open("POST", path);
      xhr.setRequestHeader(TOKEN_HEADER, token);
      xhr.setRequestHeader("Accept", "application/json");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
      };
      xhr.onloadend = () => signal?.removeEventListener("abort", onAbort);
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText, type: xhr.getResponseHeader("content-type") ?? "" });
      xhr.onerror = () => reject(networkError(new TypeError("network")));
      xhr.onabort = () => reject(networkError(new DOMException("aborted", "AbortError")));
      signal?.addEventListener("abort", onAbort, { once: true });
      xhr.send(form);
    });

  const parse = (r: { status: number; text: string }) => {
    let body: unknown = null;
    try {
      body = r.text ? JSON.parse(r.text) : null;
    } catch {
      body = null;
    }
    return body;
  };

  return (async () => {
    let r = await attempt(await getInstallToken());
    if (r.status === 403) {
      const detail = parseErrorBody(r.status, parse(r), r.text);
      if (detail.code !== "bad_token") throw new ApiError(r.status, detail);
      r = await attempt(await getInstallToken(true));
    }
    const body = parse(r);
    if (r.status < 200 || r.status >= 300) throw new ApiError(r.status, parseErrorBody(r.status, body, r.text));
    onProgress?.(1);
    return body as T;
  })();
}

// ─────────────────────────────────────────────────────────────────────────────
// Endpoints
// ─────────────────────────────────────────────────────────────────────────────

const enc = encodeURIComponent;
const post = <T>(path: string, json?: unknown, query?: Query) => request<T>(path, { method: "POST", json: json ?? {}, query });
const patch = <T>(path: string, json: unknown) => request<T>(path, { method: "PATCH", json });
const del = <T>(path: string, query?: Query) => request<T>(path, { method: "DELETE", query });

/** The device's local calendar date (YYYY-MM-DD), so workload weeks follow the bowler's day, not UTC. */
function localRefDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Multipart fields of POST /api/bowlers/{id}/deliveries/upload (strict: unknown fields are rejected). */
export interface UploadClipFields {
  video: File;
  label?: string;
  /** Trim in source frames. */
  start_frame?: number | null;
  end_frame?: number | null;
  /** 1 to 1000; slow-motion clips need the true capture rate. */
  capture_fps_override?: number | null;
  bowling_arm?: BowlingArm | null;
  /** Pitch landmarks tapped on a frame, sent as JSON. */
  mcc_landmarks_json?: Record<string, [number, number]> | null;
  /** 14 to 20.12 m (junior pitches 16 to 22 yards). */
  pitch_length_m?: number | null;
  view_hint?: UploadViewHint | null;
}

export type UploadViewHint = Exclude<BallView, "fused">;

export interface LiveSessionFields {
  video: Blob;
  marks: LiveSessionMark[];
  fps_hint?: number | null;
  view_hint?: UploadViewHint | null;
  label?: string;
  bowling_arm?: BowlingArm | null;
  pitch_length_m?: number | null;
}

function clipForm(fields: UploadClipFields): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined || v === "") continue;
    if (v instanceof File) fd.append(k, v);
    else fd.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  return fd;
}

export const api = {
  health: () => request<HealthResponse>("/api/health"),
  overview: () => request<OverviewResponse>("/api/overview"),

  bowlers: {
    list: () => request<{ bowlers: BowlerSummary[] }>("/api/bowlers"),
    get: (id: string) => request<{ bowler: BowlerProfile }>(`/api/bowlers/${enc(id)}`),
    /** Name, arm, age band and an optional height in one request. */
    create: (body: BowlerCreateRequest) => post<{ bowler: BowlerSummary }>("/api/bowlers", body),
    update: (id: string, body: BowlerPatchRequest) => patch<{ bowler: BowlerProfile }>(`/api/bowlers/${enc(id)}`, body),
    /** Deleting a bowler needs their exact name as confirmation. */
    remove: (id: string, confirmName: string) => del<{ deleted: boolean }>(`/api/bowlers/${enc(id)}`, { confirm: confirmName }),
    /** Newest first with cursor paging (limit up to 500). */
    progress: (id: string, query?: { cursor?: string; limit?: number }) => request<ProgressResponse>(`/api/bowlers/${enc(id)}/progress`, { query }),
    spellAnalytics: (id: string, sessionId: string) =>
      request<SpellAnalyticsResponse>(`/api/bowlers/${enc(id)}/spell-analytics`, { query: { session_id: sessionId } }),
    exportUrl: (id: string, includeVideo = false) => withQuery(`/api/export/bowler/${enc(id)}`, { include_video: includeVideo }),
    /** The one next step for Home (v7 spec 6.4). Samples never count as the bowler's own balls. */
    nextStep: (id: string) => request<NextStep>(`/api/bowlers/${enc(id)}/next-step`),
  },

  workload: {
    get: (bowlerId: string) => request<WorkloadResponse>(`/api/bowlers/${enc(bowlerId)}/workload`, { query: { ref_date: localRefDate() } }),
    log: (bowlerId: string, body: WorkloadLogRequest) =>
      post<{ entry: WorkloadLog; log: WorkloadLog } & Omit<WorkloadResponse, "logs">>(`/api/bowlers/${enc(bowlerId)}/workload`, body, { ref_date: localRefDate() }),
    remove: (bowlerId: string, logId: string) =>
      del<{ deleted: boolean; log_id: string }>(`/api/bowlers/${enc(bowlerId)}/workload/${enc(logId)}`),
  },

  plan: {
    get: (bowlerId: string) => request<PlanResponse>(`/api/bowlers/${enc(bowlerId)}/plan`),
    update: (bowlerId: string, body: PlanUpdateRequest) => post<PlanResponse>(`/api/bowlers/${enc(bowlerId)}/plan`, body),
    log: (bowlerId: string, body: PlanLogRequest) => post<PlanResponse & { log: PlanLogEntry }>(`/api/bowlers/${enc(bowlerId)}/plan/log`, body),
  },

  library: (query: LibraryQuery = {}) => request<LibraryResponse>("/api/library", { query: { ...query } }),

  sessions: {
    list: () => request<{ sessions: SessionSummary[] }>("/api/sessions"),
    get: (id: string) => request<{ session: SessionSummary }>(`/api/sessions/${enc(id)}`),
    create: (body: SessionCreateRequest) => post<{ session: SessionSummary }>("/api/sessions", body),
    summary: (id: string) => request<SessionSummaryResponse>(`/api/sessions/${enc(id)}/summary`),
    update: (id: string, body: SessionPatchRequest) =>
      patch<{ session: Pick<SessionSummary, "id" | "title" | "notes" | "bowler_id" | "created_at"> }>(`/api/sessions/${enc(id)}`, body),
    /** Soft delete; cascades to the session's balls. */
    remove: (id: string, hard = false) => del<{ deleted: boolean }>(`/api/sessions/${enc(id)}`, hard ? { hard: true } : undefined),
    restore: (id: string) => post<{ restored: boolean; session_id: string }>(`/api/sessions/${enc(id)}/restore`),
    exportUrl: (id: string, format: ExportFormat = "csv") => withQuery(`/api/sessions/${enc(id)}/export`, { format }),
    fuseDual: (id: string, body: FuseDualRequest) => post<JobAccepted>(`/api/sessions/${enc(id)}/fuse-dual`, body),
  },

  deliveries: {
    get: (id: string, signal?: AbortSignal) => request<DeliveryDetail>(`/api/deliveries/${enc(id)}`, { signal }),
    update: (id: string, body: DeliveryPatchRequest) => patch<DeliveryPatchResponse>(`/api/deliveries/${enc(id)}`, body),
    /** Soft delete by default (restorable for 30 days). */
    remove: (id: string, hard = false) =>
      del<{ deleted: boolean; delivery_id: string }>(`/api/deliveries/${enc(id)}`, hard ? { hard: true } : undefined),
    restore: (id: string) => post<{ restored: boolean; delivery_id: string }>(`/api/deliveries/${enc(id)}/restore`),
    recompute: (id: string, body: RecomputeRequest) => post<RecomputeResponse>(`/api/deliveries/${enc(id)}/recompute`, body),
    /** Answer "What frame rate was it filmed at?": recompute at that rate (fps_status "confirmed"). 422 when out of range. */
    confirmFps: (id: string, capture_fps: number) =>
      post<RecomputeResponse>(`/api/deliveries/${enc(id)}/confirm-fps`, { capture_fps }),
    /** `pitch_length_m` for junior pitches; defaults to the delivery's stored pitch length. */
    previewCalibration: (id: string, mcc_landmarks_px: Record<string, [number, number]>, pitch_length_m?: number) =>
      post<CalibrationPreviewResponse>(
        `/api/deliveries/${enc(id)}/preview-calibration`,
        pitch_length_m === undefined ? { mcc_landmarks_px } : { mcc_landmarks_px, pitch_length_m }
      ),
    /** Re-run pose on a picked bowler (anchor) or, with no anchor, refit with the calibrated camera (needs_gpu_refit_for_K). 202. */
    retrackBowler: (id: string, anchor?: { xy_norm: [number, number]; frame_idx: number }) =>
      post<JobAccepted>(
        `/api/deliveries/${enc(id)}/retrack-bowler`,
        anchor ? { anchor_xy_norm: anchor.xy_norm, anchor_frame_idx: anchor.frame_idx } : {}
      ),
    editEvents: (id: string, body: EventEditRequest) => post<DeliveryDetail>(`/api/deliveries/${enc(id)}/events`, body),
    baseline: (id: string, n = 10) => request<BaselineResponse>(`/api/deliveries/${enc(id)}/baseline`, { query: { n } }),
    ballSuggest: (id: string) => request<BallSuggestResponse>(`/api/deliveries/${enc(id)}/ball/suggest`),
    markBall: (id: string, body: BallMarkRequest) => post<BallAnalysis>(`/api/deliveries/${enc(id)}/ball`, body),
    clearBall: (id: string) => del<{ cleared: boolean }>(`/api/deliveries/${enc(id)}/ball`),
    /** The guided review: the action guide joined to this ball, steps in time order (v7 spec 6.2). */
    review: (id: string) => request<BallReview>(`/api/deliveries/${enc(id)}/review`),
    /** Stamp the ball as reviewed (moves the next step on). */
    reviewDone: (id: string) => post<ReviewDoneResponse>(`/api/deliveries/${enc(id)}/review/done`),
    /** Your eye: the user's own observation for one checkpoint. Never a measurement, never used for a verdict. */
    setCheck: (id: string, checkpointId: string, answer: SelfCheckAnswer) =>
      request<SelfCheckResponse>(`/api/deliveries/${enc(id)}/checks/${enc(checkpointId)}`, { method: "PUT", json: { answer } }),
    clearCheck: (id: string, checkpointId: string) =>
      del<SelfCheckClearResponse>(`/api/deliveries/${enc(id)}/checks/${enc(checkpointId)}`),
    annotations: (id: string) => request<{ delivery_id: string; annotations: TelestratorShape[] }>(`/api/deliveries/${enc(id)}/annotations`),
    saveAnnotations: (id: string, annotations: TelestratorShape[]) =>
      request<{ delivery_id: string; annotations: TelestratorShape[] }>(`/api/deliveries/${enc(id)}/annotations`, {
        method: "PUT",
        json: { annotations },
      }),
    notes: (id: string) => request<{ delivery_id: string; notes: CoachNote[] }>(`/api/deliveries/${enc(id)}/notes`),
    addNote: (id: string, body: NoteCreateRequest) => post<{ note: CoachNote }>(`/api/deliveries/${enc(id)}/notes`, body),
    removeNote: (id: string, noteId: string) =>
      del<{ deleted: boolean; note_id: string }>(`/api/deliveries/${enc(id)}/notes/${enc(noteId)}`),
    /** Voice-over lesson. `media` must be video/webm, audio/webm, video/mp4 or audio/mp4. */
    uploadVoiceover: (
      id: string,
      media: Blob,
      fields: { frame_idx?: number | null; body?: string; duration_s?: number | null },
      onProgress?: (f: number) => void
    ) => {
      const fd = new FormData();
      fd.append("media", media, media.type.includes("mp4") ? "voiceover.mp4" : "voiceover.webm");
      if (fields.frame_idx !== undefined && fields.frame_idx !== null) fd.append("frame_idx", String(fields.frame_idx));
      if (fields.duration_s !== undefined && fields.duration_s !== null) fd.append("duration_s", String(fields.duration_s));
      if (fields.body) fd.append("body", fields.body);
      return uploadWithProgress<{ note: CoachNote }>(`/api/deliveries/${enc(id)}/voiceover`, fd, onProgress);
    },
    askCoach: (id: string, question: string) => post<CoachAnswer>(`/api/deliveries/${enc(id)}/coach/ask`, { question }),
    exportReel: (id: string) => post<ReelResponse>(`/api/deliveries/${enc(id)}/export-reel`),
    share: (id: string, body: ShareCreateRequest = {}) => post<{ share: ShareInfo }>(`/api/deliveries/${enc(id)}/share`, body),
    /** Save or clear (radar_kmh: null) the user's radar reading for the field log. */
    setRadar: (id: string, body: RadarReading) =>
      request<{ delivery_id: string; radar: (RadarReading & { updated_at: string }) | null }>(`/api/deliveries/${enc(id)}/radar`, {
        method: "PUT",
        json: body,
      }),
    /** Rendered reel file (after `exportReel` succeeds); use as a download link in a toast. */
    reelUrl: (id: string) => `/api/deliveries/${enc(id)}/reel`,

    // URLs (GET, no token needed)
    videoUrl: (id: string) => `/api/deliveries/${enc(id)}/video`,
    frameUrl: (id: string, frame: number, width = 480) =>
      `/api/deliveries/${enc(id)}/frame/${Math.max(0, Math.round(frame))}.jpg?w=${width}`,
    thumbUrl: (id: string, event: "bfc" | "ffc" | "uah" | "br" | "ft" = "br") => `/api/deliveries/${enc(id)}/thumb.jpg?event=${event}`,
    strobeUrl: (id: string, opts: { w?: number; skeleton?: boolean; trails?: boolean } = {}) =>
      withQuery(`/api/deliveries/${enc(id)}/stroboscopic.jpg`, {
        w: opts.w ?? 1280,
        skeleton: opts.skeleton ?? false,
        trails: opts.trails ?? true,
      }),
    exportUrl: (id: string, format: ExportFormat = "csv") => withQuery(`/api/deliveries/${enc(id)}/export`, { format }),
  },

  notes: {
    mediaUrl: (noteId: string) => `/api/notes/${enc(noteId)}/media`,
  },

  share: {
    get: (token: string) => request<SharedBall>(`/api/share/${enc(token)}`),
    revoke: (token: string) => del<{ revoked: boolean; token: string }>(`/api/share/${enc(token)}`),
  },

  jobs: {
    get: (id: string) => request<Job>(`/api/jobs/${enc(id)}`),
    cancel: (id: string) => post<Job>(`/api/jobs/${enc(id)}/cancel`),
  },

  uploads: {
    /** One clip for a bowler. Returns 202 {job_id}. */
    clip: (bowlerId: string, fields: UploadClipFields, onProgress?: (f: number) => void, signal?: AbortSignal) =>
      uploadWithProgress<JobAccepted>(`/api/bowlers/${enc(bowlerId)}/deliveries/upload`, clipForm(fields), onProgress, signal),
    /** Long net-session video scan. Returns 202 {job_id}; the job result holds the candidates. */
    scan: (bowlerId: string, video: File, onProgress?: (f: number) => void, signal?: AbortSignal) => {
      const fd = new FormData();
      fd.append("video", video);
      return uploadWithProgress<JobAccepted>(`/api/bowlers/${enc(bowlerId)}/scan-video`, fd, onProgress, signal);
    },
    fromScan: (bowlerId: string, body: FromScanRequest) => post<JobAccepted>(`/api/bowlers/${enc(bowlerId)}/deliveries/from-scan`, body),
    /** Hands-free capture: one file plus ball marks, sliced and analysed server-side. */
    liveSession: (bowlerId: string, fields: LiveSessionFields, onProgress?: (f: number) => void, signal?: AbortSignal) => {
      const fd = new FormData();
      fd.append("video", fields.video, fields.video.type.includes("mp4") ? "live.mp4" : "live.webm");
      fd.append("marks_json", JSON.stringify(fields.marks));
      if (fields.fps_hint) fd.append("fps_hint", String(fields.fps_hint));
      if (fields.view_hint) fd.append("view_hint", fields.view_hint);
      if (fields.label) fd.append("label", fields.label);
      if (fields.bowling_arm) fd.append("bowling_arm", fields.bowling_arm);
      if (fields.pitch_length_m) fd.append("pitch_length_m", String(fields.pitch_length_m));
      return uploadWithProgress<JobAccepted>(`/api/bowlers/${enc(bowlerId)}/sessions/live`, fd, onProgress, signal);
    },
  },

  compare: (a: string, b: string) => request<CompareResponse>("/api/compare", { query: { a, b } }),
  learn: {
    /** The action guide (v7 spec 6.1). With a bowler, `latest` holds their newest measurement per checkpoint;
     *  the arm defaults to the bowler's, else right. */
    guide: (query: { bowler_id?: string | null; arm?: BowlingArm | null } = {}) =>
      request<ActionGuide>("/api/learn/guide", { query: { ...query } }),
  },
  archetypes: (arm: BowlingArm = "right") => request<ArchetypesResponse>("/api/archetypes", { query: { arm } }),
  dictionary: () => request<MetricDictionaryEntry[]>("/api/metrics/dictionary"),
  drills: () => request<Drill[]>("/api/drills"),
  squad: () => request<SquadEntry[]>("/api/squad", { query: { ref_date: localRefDate() } }),
  deleted: () => request<DeletedResponse>("/api/deleted"),
  fieldLog: (bowlerId?: string | null) => request<FieldLogResponse>("/api/field-log", { query: { bowler_id: bowlerId } }),
};

/** Narrow a job result by kind. The server tags results by the job that produced them. */
export function scanJobResult(job: Job | null | undefined): ScanJobResult | null {
  const r = job?.result;
  return r && "candidates" in r ? r : null;
}
export function uploadJobResult(job: Job | null | undefined): UploadJobResult | null {
  const r = job?.result;
  return r && "probed_meta" in r ? r : null;
}
export function batchJobResult(job: Job | null | undefined): BatchJobResult | null {
  const r = job?.result;
  return r && "failures" in r ? r : null;
}
