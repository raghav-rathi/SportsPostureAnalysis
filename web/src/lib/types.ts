/**
 * Every response type the v6 app uses. Mirrors docs/studio_v6_product_spec.md section 10 and
 * src/bowling_biomech/schemas.py. v6 fields are additive: stored v5 payloads still load, so fields
 * that older payloads lack are optional here and every consumer handles their absence.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Shared shapes (spec 10.1)
// ─────────────────────────────────────────────────────────────────────────────

export type BowlingArm = "right" | "left";
export type ObservabilityGrade = "high" | "moderate" | "low" | "unmeasurable" | "refused";
export type IntervalType =
  | "repeatability_interval"
  | "model_repeatability"
  | "analytical_uncertainty"
  | "conformal_calibrated_ci";

export type VerdictStatus = "strong" | "on_track" | "watch" | "focus" | "no_reference" | "uncertain" | "not_visible";

export interface ReferenceBand {
  lo: number | null;
  hi: number | null;
  mean: number | null;
  sd: number | null;
  /** "Elite male, n=20 (Worthington 2013a)" */
  cohort: string;
  n: number | null;
  /** Full citation, verified. */
  source: string;
  definition_match: "exact" | "close" | "different";
}

export interface MetricVerdict {
  status: VerdictStatus;
  reason: string;
  reference: ReferenceBand | null;
}

export type MetricPhase = "runup" | "bfc" | "ffc" | "release" | "follow_through" | "ball" | "timing" | "session";

export interface MetricEstimate {
  key: string;
  label: string;
  unit: string;
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  interval_type: IntervalType | string;
  sigma_total: number | null;
  sigma_projective: number | null;
  sigma_temporal: number | null;
  sigma_epistemic: number | null;
  sigma_calibration: number | null;
  /** v6: the literature accuracy floor part of sigma_total. */
  sigma_floor?: number | null;
  /** v6: the clip-specific part, used for same-setup comparisons. */
  sigma_random?: number | null;
  observability: ObservabilityGrade;
  suppressed: boolean;
  suppression_reason: string | null;
  definition_note: string;
  empirical_reference: string;
  literature_source: string;
  // ── v6 additions (MetricEstimateV6Fields) ──
  /** Set by Stage 5; the UI never derives a status. */
  verdict?: MetricVerdict | null;
  phase?: MetricPhase | null;
  /** "Front knee at front-foot landing" */
  plain_label?: string;
  /** Analysis frame the value refers to (seek target). */
  moment_frame?: number | null;
  /** SMPL joint names to highlight. */
  joints?: string[];
  /** e.g. "analytical propagation + literature accuracy floor 7.9° (Abraham 2025, 3-camera OpenCap)" */
  interval_basis?: string;
  /** One-sided report: the value sat on a physical limit. "lower" reads "at least bound_value", "upper" "at most". */
  bound?: "lower" | "upper" | null;
  /** The one-sided limit (equals ci_low for "lower", ci_high for "upper"); `value` equals it too. */
  bound_value?: number | null;
}

export type MetricEstimateV6Fields = Required<
  Pick<MetricEstimate, "verdict" | "phase" | "plain_label" | "moment_frame" | "joints" | "interval_basis">
>;

export type CaptureCheckGrade = "clear" | "fair" | "rough" | "unusable";

export interface CaptureCheckItem {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  fix: string | null;
}

export interface CaptureCheck {
  grade: CaptureCheckGrade;
  checks: CaptureCheckItem[];
  measured: number;
  total: number;
  /** "Arm angle at release: film from behind the bowler" */
  unlocks: Array<{ label: string; how: string }>;
}

export type LengthZone = "yorker" | "full" | "good" | "short_of_good" | "short";

export interface BallAnchors {
  release_frame: number;
  release_source: "pose_event" | "user";
  bounce_frame: number;
  bounce_px: [number, number];
  bounce_source: "user" | "suggested_confirmed";
}

export interface BallAnalysis {
  status: "measured" | "refused";
  /** Plain words. */
  refusal_reason: string | null;
  unlock_hint: string | null;
  anchors: BallAnchors | null;
  /** Release speed, drag-corrected, suppressed when sigma > 8 km/h. */
  speed_kmh: MetricEstimate;
  /** Plain distance over time, release to bounce. */
  avg_speed_kmh: MetricEstimate;
  /** [x down the pitch from the bowling-end stumps, z lateral] */
  bounce_world_m: [number, number] | null;
  /** From the batter's stumps. */
  length_from_stumps_m: MetricEstimate;
  /** + = bowler's right, looking down the pitch. */
  line_from_middle_m: MetricEstimate;
  /** Only when the whole interval sits in one zone. */
  length_zone: LengthZone | null;
  pitch_length_m: number;
  method_note: string;
}

export type BallView = "side_on" | "behind" | "front_on" | "oblique" | "fused" | "unknown";
export type DeliveryTypeTag = "stock" | "bouncer" | "yorker" | "slower" | "other";
export type ContextTag = "nets" | "match";

export interface BallTags {
  delivery_type: DeliveryTypeTag | null;
  context: ContextTag | null;
}

export interface HeadlineMetric {
  key: string;
  label: string;
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  unit: string;
}

/** Library, session and squad lists. */
export interface BallCard {
  id: string;
  session_id: string;
  bowler_id: string;
  label: string;
  created_at: string;
  /** /api/deliveries/{id}/thumb.jpg (bowler-cropped release frame) */
  thumbnail_url: string;
  view: BallView;
  fps: number;
  grade: CaptureCheckGrade;
  usable: boolean;
  tags: BallTags;
  is_sample: boolean;
  /** Up to 3. */
  headline: HeadlineMetric[];
  /** One plain line on what the ball shows (the story's top takeaway). */
  top_takeaway_title?: string | null;
  speed_kmh: { value: number; ci_low: number; ci_high: number } | null;
  /** Unusable balls only: the cause-specific message and fix. */
  refusal?: RefusalInfo | null;
  /** Unusable balls only: the server's plain reason, when there is no refusal. */
  unusable_reason?: string | null;
}

/** A plain {value, ci_low, ci_high} interval, the unit of every comparison. */
export interface Interval {
  value: number;
  ci_low: number;
  ci_high: number;
}

export type ChangeVerdict = "changed_up" | "changed_down" | "no_change" | "insufficient";

export interface ChangeResult {
  delta: number | null;
  ci_low: number | null;
  ci_high: number | null;
  verdict: ChangeVerdict;
  /** Compare rows: true when both balls share the session and camera view, so only clip-specific uncertainty counts. */
  same_setup?: boolean;
}

export interface ServerErrorDetail {
  code: string;
  message: string;
  hint: string | null;
  fields?: Array<{ field: string; problem: string }>;
  /** Guard reasons, e.g. the 409 from fuse-dual: one plain sentence each. */
  reasons?: Array<{ code: string; message: string }>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Fact sheet (schema 3.0.0; v2 to v5 payloads still load)
// ─────────────────────────────────────────────────────────────────────────────

export interface EventTimestamp {
  frame_float: number;
  frame_idx: number;
  source_frame_idx: number | null;
  timestamp_s: number;
  timing_uncertainty_ms: number;
  confidence: number;
  detection_method: string;
}

export interface DeliveryEvents {
  runup_start_frame: number;
  bfc: EventTimestamp;
  ffc: EventTimestamp;
  uah: EventTimestamp | null;
  br: EventTimestamp;
  ft_peak: EventTimestamp | null;
  delivery_stride_duration_ms: number;
  ffc_to_br_duration_ms: number;
  is_complete_delivery: boolean;
  event_warnings: string[];
}

export interface PrioritizedCue {
  category: string;
  title: string;
  evidence_metrics: string[];
  biomechanical_mechanism: string;
  actionable_recommendation: string;
}

export interface CorrectiveDrill {
  id: string;
  target_limiter_metric: string;
  title: string;
  cue_focus: string;
  setup_steps: string[];
  literature_basis: string;
  caution_note: string;
}

export interface CohortComparison {
  metric_key: string;
  label: string;
  value: number;
  ci_low: number;
  ci_high: number;
  unit: string;
  cohort_name: string;
  cohort_mean: number;
  cohort_sd: number;
  z_score: number;
  definition_match: "exact" | "close" | "different" | "proxy_global_frame" | "proxy_trunk_vector" | string;
  source: string;
  cohort_n?: number | null;
  percentile_approx?: number;
  percentile_ci_low?: number | null;
  percentile_ci_high?: number | null;
}

export interface WorkloadGuidance {
  age_band: string;
  governing_body_source: string;
  max_balls_per_spell: number | null;
  max_balls_per_day: number | null;
  max_balls_per_week: number | null;
  current_bowls_per_week: number | null;
  status_note: string;
  max_overs_per_spell?: number | null;
  max_overs_per_day?: number | null;
  weekly_target_overs?: [number, number] | null;
  weekly_max_overs?: number | null;
  sources?: string[];
  rules?: Array<Record<string, string | number | boolean | null>>;
}

export interface VideoAudit {
  video_path: string;
  width: number;
  height: number;
  fps: number;
  container_fps: number | null;
  num_frames: number;
  raw_num_frames: number | null;
  duration_s: number;
  median_laplacian_var: number;
  blur_grade: string;
  blur_roi_method: string;
  fps_grade: string;
  est_arm_deg_per_frame: number;
  est_ball_m_per_frame?: number;
  timebase_status: string;
  timebase_unreliable: boolean;
  held_frame_ratio: number;
  longest_held_run_frames: number;
  // v6 (N23)
  timestamps_source?: "pts" | "container_fps";
  is_vfr?: boolean;
  frame_interval_cv?: number | null;
  frame_times_s?: number[];
  rotation_deg?: 0 | 90 | 180 | 270;
  /** Where `fps` came from: a capture-rate tag in the file, the user, the bowler's motion, or the file's playback rate. */
  fps_status?: "metadata" | "confirmed" | "estimated" | "container";
  fps_estimate?: FpsEstimate | null;
  warnings: string[];
}

/** Capture rate inferred from the bowler's arm speed and back-foot-landing-to-release time (stage 0). */
export interface FpsEstimate {
  proposed_fps: number;
  /** Posterior probability of the proposed rate. */
  confidence: number;
  slow_motion_suspected: boolean;
  slow_motion_probability: number;
  base_fps: number;
  arm_deg_per_frame: number | null;
  candidates: Array<{ fps: number; probability: number; arm_dps: number | null; bfc_to_br_ms: number | null }>;
  method: string;
}

/** "This looks like slow motion. What frame rate was it filmed at?" Answer with POST /confirm-fps. */
export interface FpsPrompt {
  message: string;
  proposed_fps: number | null;
  confidence: number | null;
  choices: number[];
  likely: number[];
  analysed_at_fps: number;
  status: "estimated" | "container";
}

/** Why a ball could not be analysed, naming the cause and the fix. */
export interface RefusalInfo {
  code: "lost_bowler" | "bowler_too_small" | "slow_motion_unconfirmed" | "repeated_frames" | "camera_moved" | "no_release" | string;
  message: string;
  hint: string | null;
}

export interface FactSheetMetadata {
  refusal?: RefusalInfo | null;
  fps_prompt?: FpsPrompt | null;
  /** Set when limiters and drills were withheld on this ball (borderline event or unreliable timing). */
  limiters_blocked?: string;
  tracking_gate?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface PitchCalibrationSummary {
  method: string;
  azimuth_deg: number;
  elevation_deg: number;
  view_class: string;
  reprojection_error_px: number | null;
  is_metric_calibrated: boolean;
  is_intrinsics_calibrated: boolean;
  is_panning_camera: boolean;
  camera_position_world_m: [number, number, number];
  heading_sigma_deg: number;
  gravity_sigma_deg: number;
  gravity_source: string;
  calibration_notes: string[];
  // v6
  pitch_length_m?: number;
  k_consistent_with_pose?: boolean;
  focal_sigma_rel?: number | null;
  camera_position_sigma_m?: number | null;
}

export interface BiomechanicalFactSheet {
  schema_version: string;
  bowler_id: string;
  bowling_arm: BowlingArm;
  action_class: string;
  pose_backend: string;
  pipeline_mode?: string;
  interval_type: string;
  audit: VideoAudit;
  calibration: PitchCalibrationSummary;
  events: DeliveryEvents;
  metrics: Record<string, MetricEstimate>;
  cohort_comparisons: CohortComparison[];
  workload_guidance: WorkloadGuidance | null;
  strengths: PrioritizedCue[];
  limiters: PrioritizedCue[];
  inconclusive_observations: PrioritizedCue[];
  corrective_drills: CorrectiveDrill[];
  capture_upgrades: PrioritizedCue[];
  hard_guardrails: string[];
  // v5 additive
  v5_metrics?: Record<string, MetricEstimate>;
  kinematic_sequence?: KinematicSequenceAnalysis | null;
  com_braking?: COMBrakingAnalysis | null;
  head_stability?: HeadStabilityAnalysis | null;
  lead_arm?: LeadArmAnalysis | null;
  crease_tunnel?: CreaseReleaseTunnelAnalysis | null;
  tempo_rhythm?: TempoRhythmAnalysis | null;
  // v6 additive (spec 10.1 fact sheet additions)
  v6_metrics?: Record<string, MetricEstimate>;
  capture_check?: CaptureCheck | null;
  usable?: boolean;
  unusable_reason?: string | null;
  ball?: BallAnalysis | null;
  metadata?: FactSheetMetadata;
}

// ── Fact-sheet sub-analyses (v5 modules 1 to 6) ─────────────────────────────
/** v6 adds "proximal_to_distal" and "order_not_resolvable"; v5 values stay for stored payloads. */
export type SequenceVerdict =
  | "proximal_to_distal"
  | "order_not_resolvable"
  | "optimal_proximal_to_distal"
  | "simultaneous_rotational"
  | "out_of_order"
  | "unmeasurable";
export type SequenceSegment = "pelvis" | "thorax" | "bowling_arm" | "wrist_whip";

export interface SequenceSegmentPeak {
  segment: SequenceSegment;
  label_plain: string;
  peak_dps: MetricEstimate;
  peak_time_rel_ffc_ms: number | null;
  peak_time_rel_br_ms: number | null;
  timing_sigma_ms: number | null;
}

export interface KinematicSequenceAnalysis {
  verdict: SequenceVerdict;
  verdict_label_plain: string;
  summary_plain: string;
  segments: SequenceSegmentPeak[];
  pelvis_to_thorax_lag_ms: MetricEstimate;
  thorax_to_arm_lag_ms: MetricEstimate;
  arm_to_wrist_lag_ms: MetricEstimate;
  whip_gain_arm_over_thorax: MetricEstimate;
  pelvis_braking_decel_pct: MetricEstimate;
}

export interface COMBrakingAnalysis {
  model_reference: string;
  summary_plain: string;
  com_ffc_speed_mps: MetricEstimate;
  com_br_speed_mps: MetricEstimate;
  com_braking_delta_vx_mps: MetricEstimate;
  com_braking_efficiency_pct: MetricEstimate;
  com_vertical_sink_pct_stature: MetricEstimate;
  front_leg_plant_angle_ffc_deg: MetricEstimate;
}

export interface HeadStabilityAnalysis {
  summary_plain: string;
  head_coronal_angle_br_deg: MetricEstimate;
  head_fall_away_ffc_to_br_deg: MetricEstimate;
  head_lateral_offset_from_ankle_br_pct_stature: MetricEstimate;
  head_lateral_offset_from_ankle_br_cm: MetricEstimate;
  head_vertical_drop_ffc_to_br_pct_stature: MetricEstimate;
}

export interface LeadArmAnalysis {
  summary_plain: string;
  lead_arm_gather_peak_elev_deg: MetricEstimate;
  lead_arm_early_drop_pre_ffc_deg: MetricEstimate;
  lead_arm_pulldown_peak_vel_dps: MetricEstimate;
  lead_elbow_ribcage_flare_br_pct_stature: MetricEstimate;
}

export type CorridorVerdict = "train_tracks_open" | "tightrope_inline" | "crossed_over" | "unmeasurable";

export interface CreaseReleaseTunnelAnalysis {
  corridor_verdict: CorridorVerdict;
  corridor_label_plain: string;
  summary_plain: string;
  foot_plant_corridor_offset_cm: MetricEstimate;
  stride_alignment_angle_deg: MetricEstimate;
  front_heel_crease_margin_cm: MetricEstimate;
  release_height_pct_stature: MetricEstimate;
  release_lateral_from_ankle_m: MetricEstimate;
  release_lateral_from_stump_m: MetricEstimate;
  release_extension_past_crease_m: MetricEstimate;
}

export type TempoPhaseId = "stride_bfc_ffc" | "early_braking_ffc_uah" | "whip_uah_br" | "braking_ffc_br" | "follow_through";

export interface TempoPhaseSegment {
  id: TempoPhaseId;
  label_plain: string;
  start_rel_ffc_ms: number;
  end_rel_ffc_ms: number;
  duration_ms: number;
  uncertainty_ms: number;
  reference_range_ms: [number, number] | null;
}

export interface TempoRhythmAnalysis {
  summary_plain: string;
  tempo_stride_duration_ms: MetricEstimate;
  tempo_braking_to_br_ms: MetricEstimate;
  tempo_uah_to_br_whip_ms: MetricEstimate;
  tempo_gather_to_whip_ratio: MetricEstimate;
  waterfall_phases: TempoPhaseSegment[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Telemetry
// ─────────────────────────────────────────────────────────────────────────────

export type TrailJoint = "bowling_wrist" | "bowling_elbow" | "lead_wrist" | "head" | "com" | "front_ankle" | "rear_ankle";

/** Precomputed multi-joint trails over [BFC - 0.15 s, BR + 0.18 s]. Arrays index-aligned with `frame_indices`. */
export interface TelemetryTrails {
  frame_indices: number[];
  wrist_speed_mps?: Array<number | null>;
  "2d_px": Partial<Record<TrailJoint, Array<[number, number] | null>>>;
  "3d_m": Partial<Record<TrailJoint, Array<[number, number, number] | null>>>;
}

/** Full-length series aligned to `telemetry.time_rel_ffc_ms`; null where unmeasurable. */
export interface SequenceSeries {
  pelvis_omega_dps?: Array<number | null>;
  thorax_omega_dps?: Array<number | null>;
  arm_omega_dps?: Array<number | null>;
  wrist_whip_dps?: Array<number | null>;
  com_vx_mps?: Array<number | null>;
}

/** ISB anatomy summary (schema 3.0.0; error propagation on marker differences, N11). */
export interface IsbAnatomySummary {
  scalars: Record<string, number>;
  metrics?: Record<string, MetricEstimate>;
  error_model?: string;
  front_foot_strike_mode: string;
}

export interface CameraPoseFrame {
  R: number[][];
  t: number[];
}

export interface TelemetryV2 {
  schema_version: string;
  joint_names: string[];
  num_frames: number;
  analysis_fps: number;
  proxy_fps: number;
  source_frame_indices: number[];
  frame_pts_ms: number[];
  time_rel_ffc_ms: number[];
  width: number;
  height: number;
  y_ground_offset_m: number;
  joints3d_world_m: number[][][];
  joints2d_px: number[][][];
  joint_uncertainties_m: number[][];
  joint_in_frame: boolean[][];
  kin_series: Record<string, number[]>;
  mcc_wireframe_2d: Record<string, [number, number]>;
  camera_position_world_m: [number, number, number];
  all_tracks: Array<{
    track_id: number;
    is_selected: boolean;
    n_frames: number;
    mid_frame: number;
    box_xyxy: [number, number, number, number];
    anchor_xy_norm: [number, number];
  }>;
  isb_anatomy: IsbAnatomySummary | null;
  /** K x T x 4 person boxes per processed frame (row k matches all_tracks[k]); null where that person is not visible. */
  all_track_boxes?: Array<Array<[number, number, number, number] | null>> | null;
  needs_gpu_refit_for_K: boolean;
  telemetry_minor_version?: string;
  /** (T, 3) ground-zeroed 3D centre-of-mass path, metres. */
  com_world_m?: number[][] | null;
  /** (T, 2) projected centre-of-mass pixels. */
  com_2d_px?: number[][] | null;
  trails?: TelemetryTrails | null;
  sequence_series?: SequenceSeries | null;
  camera_poses_per_frame?: CameraPoseFrame[] | null;
  is_crease_calibrated?: boolean;
  pitch_display_mode?: "calibrated_mcc" | "bowler_centered";
}

// ─────────────────────────────────────────────────────────────────────────────
// Bowlers, sessions, notes, drawings
// ─────────────────────────────────────────────────────────────────────────────

export type AgeBand = string;

/** `GET /api/bowlers` list entry (stats included). */
export interface BowlerSummary {
  id: string;
  name: string;
  bowling_arm: BowlingArm;
  age_band: AgeBand;
  created_at: string;
  delivery_count?: number;
  last_delivery_at?: string | null;
  // v6 profile fields, present once the server is on schema 3
  height_m?: number | null;
  growth_spurt?: boolean;
  pitch_length_m?: number;
  hide_name_on_share?: boolean;
  is_sample?: boolean;
}

/** `GET /api/bowlers/{id}` (spec 10.3). */
export interface BowlerProfile {
  id: string;
  name: string;
  bowling_arm: BowlingArm;
  age_band: AgeBand;
  height_m: number | null;
  growth_spurt: boolean;
  pitch_length_m: number;
  hide_name_on_share: boolean;
  created_at: string;
  delivery_count?: number;
  last_delivery_at?: string | null;
}

export interface BowlerCreateRequest {
  name: string;
  bowling_arm: BowlingArm;
  age_band: AgeBand;
  height_m?: number | null;
}

export type BowlerPatchRequest = Partial<
  Pick<BowlerProfile, "name" | "bowling_arm" | "age_band" | "height_m" | "growth_spurt" | "pitch_length_m" | "hide_name_on_share">
>;

export interface SessionSummary {
  id: string;
  bowler_id: string;
  bowler_name: string;
  bowling_arm: BowlingArm;
  age_band: AgeBand;
  title: string;
  notes: string;
  created_at?: string;
  deleted_at?: string | null;
  delivery_count?: number;
  deliveries?: Array<{
    id: string;
    session_id: string;
    label: string;
    pipeline_mode: string;
    status: string;
    start_frame: number;
    end_frame: number | null;
  }>;
}

export interface SessionCreateRequest {
  bowler_id?: string;
  bowler_name?: string;
  bowling_arm?: BowlingArm;
  age_band?: AgeBand;
  title: string;
  notes?: string;
}

export interface CoachNote {
  id: string;
  delivery_id: string;
  frame_idx: number | null;
  timestamp_s: number | null;
  tag: string;
  body: string;
  created_at: string;
  /** Voice-over lesson media (spec 10.3): present on the voiceover response; the detail sends `note_media`. */
  media_url?: string | null;
  mime?: string | null;
  size_bytes?: number | null;
  duration_s?: number | null;
}

export interface NoteCreateRequest {
  frame_idx?: number | null;
  timestamp_s?: number | null;
  tag: string;
  body: string;
}

export type TelestratorTool =
  | "cursor"
  | "line"
  | "plumb"
  | "angle"
  | "circle"
  | "arrow"
  | "freehand"
  | "ruler"
  | "text"
  | "spotlight"
  | "magnifier";

export interface TelestratorShape {
  id: string;
  frame: number;
  type: Exclude<TelestratorTool, "cursor">;
  /** Points in source-video pixel space (telemetry.width x telemetry.height). */
  points: Array<[number, number]>;
  label?: string;
  pinned_all_frames?: boolean;
  /** SMPL-24 joint indices the points are snapped to; anchored drawings follow the joints. */
  snap_joints?: number[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Health and engine
// ─────────────────────────────────────────────────────────────────────────────

export type GpuWorkerStatus = "cold" | "loading" | "ready" | "busy" | "error";
export type PoseEngine = "remote_gpu_worker" | "local_nlf_model" | "cpu_recompute_only";

export interface HealthResponse {
  status: string;
  version: string;
  mode: string;
  pose_engine: PoseEngine;
  local_nlf_configured: boolean;
  gpu_worker: {
    configured: boolean;
    reachable: boolean;
    status?: GpuWorkerStatus | string;
    jit_warmed?: boolean;
    gpu?: { device_name?: string };
    error?: string;
    queue_depth?: number;
  };
  mcc_landmark_keys: string[];
  storage?: { free_mb: number; min_free_mb: number; max_upload_mb: number };
}

export interface BootstrapResponse {
  token: string;
  api_version?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Ball detail (GET /api/deliveries/{id})
// ─────────────────────────────────────────────────────────────────────────────

export interface PanSummary {
  is_verified: boolean;
  median_residual_px: number;
  p90_residual_px: number;
  max_pan_deg: number;
  sigma_pan_deg: number;
  verification_reason: string;
}

export interface ShareInfo {
  token: string;
  delivery_id: string;
  /** In-app link, "#/share/<token>". */
  url: string;
  created_at: string;
  expires_at: string;
  include_notes: boolean;
}

/** One entry of the event edit log (who, when, old, new). */
export interface EventEdit {
  id: string;
  who: string;
  when: string;
  event: EventKey | string;
  old: number | null;
  new: number | null;
  reset: boolean;
}

/** Recompute overrides the server echoes back (fps, arm, landmarks, retrack anchor and so on). */
export type DeliveryOverrides = Record<
  string,
  string | number | boolean | null | number[] | Record<string, number[] | number | null> | Record<string, number | null>
>;

export interface DeliveryRecord {
  id: string;
  session_id: string;
  label: string;
  pipeline_mode: string;
  status: string;
  overrides: DeliveryOverrides;
  isb_summary: IsbAnatomySummary | null;
  pan_summary: PanSummary | null;
  video_proxy_url: string;
  created_at?: string;
  updated_at?: string;
  bowler_id?: string;
  is_sample?: boolean;
}

export interface NoteMedia {
  url: string;
  mime: string;
  duration_s: number | null;
  size_bytes: number;
}

/** GET /api/deliveries/{id}. v6 extras sit at the top level next to `delivery`. */
export interface DeliveryDetail {
  delivery: DeliveryRecord;
  card: DeliveryCard | null;
  story: CoachingStory | null;
  /** Null while analysis is pending or failed. */
  fact_sheet: BiomechanicalFactSheet | null;
  telemetry: TelemetryV2 | null;
  report_markdown: string;
  notes: CoachNote[];
  annotations: TelestratorShape[];
  mcc_landmarks_3d: Record<string, [number, number, number]>;
  // v6 (spec 10.2)
  tags?: BallTags;
  deleted_at?: string | null;
  share?: ShareInfo | null;
  event_edits?: EventEdit[];
  /** The user's own radar reading for this ball (field log). */
  radar?: (RadarReading & { updated_at?: string }) | null;
  /** Voice-over media per note id. */
  note_media?: Record<string, NoteMedia>;
}

/** The analysis parts of a ball, shared by the full detail and the public share payload. */
export type BallPayload = Pick<DeliveryDetail, "fact_sheet" | "story" | "telemetry">;

export interface DeliveryPatchRequest {
  label?: string;
  tags?: Partial<BallTags>;
}

export interface DeliveryPatchResponse {
  delivery: DeliveryCard | null;
  card: DeliveryCard | null;
  story: CoachingStory | null;
  tags: BallTags;
}

export type RecomputeResetKey =
  | "mcc_landmarks_px"
  | "two_wickets_px"
  | "capture_fps_override"
  | "bowling_arm"
  | "event_overrides"
  | "workload"
  | "enable_pan_tracking"
  | "pan_anchor_frame"
  | "pitch_length_m";

/**
 * POST /api/deliveries/{id}/recompute. Keys in `reset` are removed first; a field present replaces the stored
 * value and `null` removes it. Replace the client copy of overrides with the `overrides` echoed back.
 */
export interface RecomputeRequest {
  mcc_landmarks_px?: Record<string, [number, number]> | null;
  two_wickets_px?: { h_near_px: number; base_near_y_px: number; h_far_px: number; base_far_y_px: number } | null;
  capture_fps_override?: number | null;
  bowling_arm?: BowlingArm | null;
  event_overrides?: Partial<Record<"bfc_frame" | "ffc_frame" | "uah_frame" | "br_frame" | "ft_frame", number | null>> | null;
  workload?: Record<string, number | string | boolean | null> | null;
  enable_pan_tracking?: boolean | null;
  pan_anchor_frame?: number | null;
  /** Pitch length the marked crease corners and stump bases belong to (junior pitches, 14 to 20.12 m). */
  pitch_length_m?: number | null;
  reset?: RecomputeResetKey[];
}

export interface RecomputeResponse {
  recompute_ms: number;
  needs_gpu_refit_for_K: boolean;
  fact_sheet: BiomechanicalFactSheet;
  telemetry: TelemetryV2;
  report_markdown: string;
  isb_summary: IsbAnatomySummary | null;
  pan_summary: PanSummary | null;
  overrides: DeliveryOverrides;
  story: CoachingStory | null;
  fps_prompt?: FpsPrompt | null;
  refusal?: RefusalInfo | null;
}

export interface CalibrationPreviewResponse {
  calibration: PitchCalibrationSummary;
  mcc_wireframe_2d: Record<string, [number, number]>;
  reprojection_error_px: number | null;
}

export type EventKey = "bfc" | "ffc" | "uah" | "br" | "ft";

/** POST /api/deliveries/{id}/events: analysis frames, `null` resets that event. */
export type EventEditRequest = Partial<Record<EventKey, number | null>>;

export interface BaselineMetric {
  key: string;
  label: string;
  unit: string;
  /** `bound` and `bound_value` mark a one-sided reading ("at least 168°"). */
  this: { value: number | null; ci_low: number | null; ci_high: number | null; bound?: "lower" | "upper" | null; bound_value?: number | null };
  baseline: { mean: number | null; se: number | null; n: number };
  change: ChangeResult;
}

export interface BaselineResponse {
  n_used: number;
  view: BallView;
  metrics: BaselineMetric[];
  /** Plain words when there are not enough earlier balls from the same view. */
  note?: string | null;
}

export interface BallCandidate {
  frame: number;
  x: number;
  y: number;
  score: number;
}

export interface BallSuggestResponse {
  candidates: BallCandidate[];
  suggested_bounce: BallCandidate | null;
  note: string;
}

export interface BallMarkRequest {
  bounce_frame: number;
  bounce_px: [number, number];
  release_frame?: number;
  /** "user" for a tap, "suggested_confirmed" when the user confirmed the suggestion. */
  bounce_source?: "user" | "suggested_confirmed";
}

export interface CoachAnswer {
  answer_markdown: string;
  cited_metric_keys: string[];
  verification_passed: boolean;
  blocked_violations: string[];
  generator_mode: string;
}

export interface ReelResponse {
  reel_url: string;
  size_bytes: number;
}

export type ExportFormat = "csv" | "json";

/** PUT /api/deliveries/{id}/radar body; `radar_kmh: null` clears the reading. */
export interface RadarReading {
  /** 20 to 200 km/h, or null to clear. */
  radar_kmh: number | null;
  device?: string;
}

/** GET /api/field-log: our speed against the user's radar readings, over balls that have both. */
export interface FieldLogResponse {
  n: number;
  bias_kmh: number | null;
  mae_kmh: number | null;
  sd_kmh: number | null;
  min_kmh: number | null;
  max_kmh: number | null;
  rows: Array<{
    delivery_id: string;
    label: string;
    created_at: string;
    ours: { value: number; ci_low: number; ci_high: number };
    radar_kmh: number;
    device: string;
    within_interval: boolean;
  }>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Library and sessions (spec 10.3)
// ─────────────────────────────────────────────────────────────────────────────

export interface LibrarySession {
  id: string;
  title: string;
  date: string;
  bowler_id: string;
  balls: number;
  view: BallView;
  fps: number;
}

export interface LibraryResponse {
  items: BallCard[];
  sessions: LibrarySession[];
  total: number;
  next_cursor: string | null;
}

export type LibrarySort = "newest" | "oldest" | "grade";

export interface LibraryQuery {
  bowler_id?: string | null;
  session_id?: string | null;
  view?: BallView | null;
  grade?: CaptureCheckGrade | null;
  tag?: DeliveryTypeTag | ContextTag | null;
  has_speed?: boolean | null;
  q?: string | null;
  sort?: LibrarySort | null;
  cursor?: string | null;
  limit?: number | null;
  include_samples?: boolean | null;
}

export interface Ellipse95 {
  semi_major_m: number;
  semi_minor_m: number;
  angle_deg: number;
}

export interface SpreadInterval {
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  /** True when the spread is at or below the noise floor: show "at most ci_high". */
  one_sided: boolean;
  note?: string;
}

export type DriftVerdict = "real_drift" | "no_detectable_drift" | "insufficient";

export interface SessionDrift {
  metric_key: string;
  label: string;
  unit: string;
  points: Array<{ delivery_id: string; order: number; value: number | null; ci_low: number | null; ci_high: number | null }>;
  trend: {
    slope_per_ball: number | null;
    ci_low: number | null;
    ci_high: number | null;
    verdict: DriftVerdict;
    /** Plain sentence for the verdict. */
    plain?: string;
    p_holm?: number | null;
    tau?: number;
    df?: number;
  };
}

export interface ReleaseCloud {
  points: Array<{ delivery_id: string; side_m: number; height_m: number; ellipse95: Ellipse95 | null }>;
  session_ellipse95: Ellipse95 | null;
  centroid?: { side_m: number; height_m: number } | null;
  /** Null until enough balls have a measured release point. */
  spread_cm: SpreadInterval | null;
  stump_dims_m?: { height: number; outer_width: number; center_half_spacing: number };
}

export interface ExcludedBall {
  delivery_id: string;
  label: string;
  reason_plain: string;
}

export interface SessionHeader {
  id: string;
  title: string;
  notes: string;
  date: string;
  created_at: string;
  bowler_id: string;
  bowler_name: string | null;
  bowling_arm: BowlingArm | null;
  balls: number;
}

export interface SessionSummaryResponse {
  session: SessionHeader;
  balls: BallCard[];
  release_cloud: ReleaseCloud;
  pitch_map: Array<{ delivery_id: string; x_m: number; z_m: number; length_zone: LengthZone | null }>;
  speeds: Array<{ delivery_id: string; value: number; ci_low: number; ci_high: number }>;
  crease: Array<{ delivery_id: string; margin_cm: number; ci_low: number; ci_high: number }>;
  drift: SessionDrift[];
  view: BallView | string | null;
  fps: number | null;
  /** Plain notes such as why a metric is missing. */
  notes: string[];
  excluded: ExcludedBall[];
}

export interface SessionPatchRequest {
  title?: string;
  notes?: string;
}

export interface DeletedResponse {
  deliveries: Array<{
    id: string;
    label: string;
    session_id: string;
    session_title: string;
    bowler_id: string;
    bowler_name: string;
    created_at: string;
    deleted_at: string;
    purge_at: string;
    /** Deleted together with its session (restore the session instead). */
    with_session: boolean;
    thumbnail_url: string | null;
  }>;
  sessions: Array<{
    id: string;
    title: string;
    bowler_id: string;
    bowler_name: string;
    created_at: string;
    deleted_at: string;
    purge_at: string;
    balls: number;
  }>;
  purge_after_days: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Jobs (202 + polling)
// ─────────────────────────────────────────────────────────────────────────────

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

export interface Job {
  id: string;
  kind?: string;
  status: JobState;
  stage: string;
  progress: number;
  message: string;
  delivery_ids: string[];
  error: ServerErrorDetail | null;
  /** Shape depends on the job kind: UploadJobResult, ScanJobResult, BatchJobResult or FuseJobResult. */
  result?: UploadJobResult | ScanJobResult | BatchJobResult | FuseJobResult | null;
  session_id?: string | null;
  bowler_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

/** Every 202 answer (upload, scan, from-scan, fuse-dual, live session, retrack). */
export interface JobAccepted {
  job_id: string;
  status_url: string;
  session_id?: string | null;
  scan_id?: string | null;
  delivery_id?: string | null;
}

export interface ScanCandidate {
  candidate_id: number;
  start_frame: number;
  end_frame: number;
  peak_frame: number;
  start_s: number;
  end_s: number;
  motion_score: number;
  thumbnail_b64?: string | null;
}

export type VideoMeta = Record<string, number | string | boolean | null>;

/** `job.result` per job kind (docs/studio_server.md). */
export interface UploadJobResult {
  delivery_id: string;
  warnings: string[];
  probed_meta: VideoMeta;
}

export interface ScanJobResult {
  scan_id: string;
  video_meta: VideoMeta;
  candidates: ScanCandidate[];
  expires_in_hours: number;
}

export interface BatchJobResult {
  deliveries: Array<{ delivery_id: string; label: string; warnings: string[] }>;
  /** The server sends a `{code, message, hint}` object; older jobs may hold a plain string. */
  failures: Array<{ label: string; error: string | ServerErrorDetail }>;
}

export interface FuseJobResult {
  delivery_id: string;
  baseline_sin: number;
  sync: Record<string, number | string | boolean | null>;
}

export interface FromScanRequest {
  scan_id: string;
  clips: Array<{ start_frame: number; end_frame?: number | null; label: string }>;
  bowling_arm?: BowlingArm | null;
  capture_fps_override?: number | null;
  pitch_length_m?: number | null;
}

export interface FuseDualRequest {
  delivery_id_a: string;
  delivery_id_b: string;
  label: string;
}

export interface LiveSessionMark {
  t_s: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Metric dictionary and drills (spec 10.3)
// ─────────────────────────────────────────────────────────────────────────────

export interface MetricDictionaryEntry {
  key: string;
  label: string;
  plain_label: string;
  unit: string;
  phase: MetricPhase;
  definition: string;
  convention: string;
  views: BallView[];
  min_fps: number | null;
  interval_method: string;
  accuracy_floor: string | null;
  suppression_rules: string[];
  reference: ReferenceBand | null;
  citations: string[];
  phone_note: string | null;
  /** Set on the older of two keys that measure the same thing under one plain label: the key lists should show. */
  superseded_by?: string | null;
}

export type DrillBodyArea = string;

export interface Drill {
  id: string;
  title: string;
  body_area: DrillBodyArea;
  level: 1 | 2 | 3 | 4;
  focus_metric_keys: string[];
  steps: string[];
  constraints: string[];
  cues: string[];
  exit_criterion: string;
  /** Schematic id or inline SVG description used by the animated drill card. */
  schematic: string;
  evidence: string;
  /** The safety line shown with the drill (pain means stop). */
  caution: string;
  /** True for general warm-ups, which sit in their own labelled group. */
  general: boolean;
}

export interface PlanFocus {
  metric_key: string;
  delivery_id: string | null;
  frame: number | null;
  set_at: string;
  retest_due: string | null;
  /** Where the focus came from: a measurement, the user's own eye, or a coach (v7). */
  source: FocusSource;
  /** The action guide checkpoint this focus belongs to, when chosen from the guide or a review (v7). */
  checkpoint_id: string | null;
}

export interface PlanLogEntry {
  id: string;
  date: string;
  drill_id: string;
  reps: number;
  good_reps: number;
}

export interface PlanResponse {
  focus: PlanFocus | null;
  drills: Array<{ drill_id: string; assigned_by: string; assigned_at: string }>;
  logs: PlanLogEntry[];
  retest: { delivery_id: string; change: ChangeResult } | null;
}

/** POST /api/bowlers/{id}/plan: send only the parts to change; `focus: null` clears it. */
export interface PlanUpdateRequest {
  /** `metric_key` may be left out when `checkpoint_id` is sent: the checkpoint's main measurement is used.
   *  `source` defaults to "measured" with a ball and "coach" without. */
  focus?: {
    metric_key?: string;
    checkpoint_id?: string | null;
    source?: FocusSource;
    delivery_id?: string | null;
    frame?: number | null;
    retest_due?: string | null;
    /** Restoring a cleared focus (Undo): send the focus's original `set_at` so balls filmed since still count
     *  as retests. Must not be in the future. Left out, the focus starts now. */
    set_at?: string | null;
  } | null;
  /** Replaces the assigned drills (at most 12). */
  drill_ids?: string[];
  assigned_by?: "coach" | "bowler";
  retest_delivery_id?: string | null;
}

export interface PlanLogRequest {
  date: string;
  drill_id: string;
  reps: number;
  good_reps: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Squad and sharing (spec 10.3)
// ─────────────────────────────────────────────────────────────────────────────

export type WeekStatus = "under" | "within" | "over" | "unknown";

export interface SquadEntry {
  bowler: BowlerProfile;
  /** `date` is the UTC day; show the local day from `created_at`. */
  last_session: { id: string; date: string; created_at: string; balls: number } | null;
  week: { balls: number; bowling_days: number; status: WeekStatus; note: string };
  focus: PlanFocus | null;
  trends: Array<{ metric_key: string; verdict: ChangeVerdict }>;
  pain_flag: boolean;
}

export interface ShareCreateRequest {
  /** 1 to 30, default 7. */
  days?: number;
  include_notes?: boolean;
}

/** Public subset returned by GET /api/share/{token}: no notes unless the share includes them. */
export interface SharedBall {
  share: { token: string; expires_at: string; include_notes: boolean };
  /** Name is null when the bowler hides names on shares. */
  bowler: { name: string | null; bowling_arm: BowlingArm; age_band: AgeBand };
  delivery: { id: string; label: string; created_at: string; is_sample: boolean; video_proxy_url: string };
  card: DeliveryCard | null;
  story: CoachingStory | null;
  fact_sheet: BiomechanicalFactSheet | null;
  telemetry: TelemetryV2 | null;
  tags: BallTags;
  notes: CoachNote[];
  annotations: TelestratorShape[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Progress (spec 7.6, 10.2)
// ─────────────────────────────────────────────────────────────────────────────

export interface ProgressPoint {
  delivery_id: string;
  session_id: string;
  created_at: string;
  view: BallView;
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  verdict: MetricVerdict | null;
}

export interface ProgressSeries {
  metric_key: string;
  label: string;
  unit: string;
  phase?: MetricPhase | null;
  eligible: boolean;
  /** "needs 3 measured balls from side-on" */
  eligibility_note: string;
  /** Newest first. */
  points: ProgressPoint[];
}

/** GET /api/bowlers/{id}/progress?limit&cursor: newest first, every metric, with eligibility. */
export interface ProgressResponse {
  bowler: BowlerSummary;
  /** Newest first. */
  deliveries: Array<{ id: string; session_id: string; label: string; created_at: string; thumbnail_url: string | null; view: BallView; is_sample: boolean }>;
  series: ProgressSeries[];
  total: number;
  next_cursor: string | null;
  workload: WorkloadGuidance | null;
  summary_plain: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Compare (spec 7.5, 10.2)
// ─────────────────────────────────────────────────────────────────────────────

export type CheckpointId = "front_leg_brace" | "trunk_whip" | "side_bend" | "shoulder_alignment" | "runup_stride";
export type CheckpointStatus = VerdictStatus;
export type CompareDifference = "clearly_higher" | "clearly_lower" | "within_noise" | "not_comparable";

export interface CompareSide {
  status: CheckpointStatus;
  status_label?: string;
  value_text: string | null;
  range_text: string | null;
  value?: number | null;
  ci_low?: number | null;
  ci_high?: number | null;
}

export interface CompareRow {
  metric_key: string;
  group: string;
  title: string;
  unit: string;
  a: CompareSide;
  b: CompareSide;
  delta_value?: number | null;
  delta_ci_half?: number | null;
  delta_text?: string | null;
  difference: CompareDifference;
  difference_plain: string;
  /** v6: the section 9 real-change test, computed server-side. */
  change?: ChangeResult;
}

export interface CompareResponse {
  a: DeliveryCard;
  b: DeliveryCard;
  sync_moment: string;
  sync_frames: Record<string, number | null>;
  comparable: boolean;
  summary: string;
  caveat_plain: string | null;
  rows: Array<{
    checkpoint_id: CheckpointId;
    title: string;
    a: CompareSide;
    b: CompareSide;
    difference: CompareDifference;
    difference_plain: string;
    change?: ChangeResult;
  }>;
  extended_rows?: CompareRow[];
}

export interface Archetype {
  id: string;
  title: string;
  action_class: string;
  literature_source: string;
  /** Must be shown wherever the reference model is drawn. */
  disclaimer: string;
  stature_m: number;
  fps?: number;
  bowling_arm?: BowlingArm;
  time_rel_ffc_ms: number[];
  joints3d_world_m: number[][][];
  com_world_m?: number[][];
  kin_series?: Record<string, number[]>;
  sequence_series?: SequenceSeries;
}

export interface ArchetypesResponse {
  archetypes: Archetype[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Workload (spec 7.8, 11.4)
// ─────────────────────────────────────────────────────────────────────────────

/** ACWR bands by value (Gabbett 2016 attribution), shown only after 28 days of logs. */
export type AcwrZone =
  | "insufficient_history"
  | "no_data"
  | "no_chronic_load"
  | "below_0_8"
  | "0_8_to_1_3"
  | "1_3_to_1_5"
  | "above_1_5";

export interface WorkloadLog {
  id: string;
  bowler_id: string;
  /** YYYY-MM-DD, local date. */
  log_date: string;
  deliveries_count: number;
  session_type: string;
  notes: string;
  created_at: string;
  /** Null when the bowler did not give one (U10). */
  rpe: number | null;
  spells?: number | null;
  intensity?: "light" | "medium" | "hard" | null;
  max_spell_balls?: number | null;
  soreness_lumbar?: number | null;
  fatigue_level?: number | null;
  pain_when_bowling?: boolean | null;
}

export interface WorkloadLogRequest {
  log_date: string;
  deliveries_count: number;
  session_type: string;
  notes?: string;
  rpe?: number | null;
  spells?: number | null;
  intensity?: "light" | "medium" | "hard" | null;
  max_spell_balls?: number | null;
  soreness_lumbar?: number | null;
  fatigue_level?: number | null;
  pain_when_bowling?: boolean;
}

export interface AcwrSummary {
  /** False until 28 days of logs exist; then the ratios are filled. */
  available: boolean;
  days_of_history: number;
  acute_7d: number | null;
  chronic_coupled_wk: number | null;
  chronic_uncoupled_wk: number | null;
  acwr_coupled: number | null;
  acwr_uncoupled: number | null;
  acwr_ewma: number | null;
  zone: AcwrZone;
  zone_label_plain: string;
  attribution?: string;
  caveat_plain?: string;
  sources?: string[];
}

export interface WorkloadDailyPoint {
  date: string;
  balls: number;
  overs?: number;
  rpe?: number | null;
  soreness_lumbar?: number | null;
  pain_when_bowling?: boolean | null;
  session_types?: string[];
}

export interface WorkloadAlert {
  kind: string;
  severity: "info" | "caution" | "alert";
  title: string;
  body_plain: string;
  source?: string | null;
}

export interface WorkloadSource {
  body: string;
  document: string;
  url: string;
  mirror_url: string;
  date: string;
}

/** One governing-body rule checked against the logs (spec 11.4), with its source and date. */
export interface WorkloadRuleRow {
  id: string;
  source: WorkloadSource;
  label_plain: string;
  limit_text: string;
  current_text: string;
  /** "within", "over", "below", "above" or "unknown". */
  status: string;
  note: string;
}

export interface WorkloadCounts {
  balls_7d: number;
  overs_7d: number;
  bowling_days_7d: number;
  rest_days_7d: number;
  consecutive_day_pairs_7d: number;
  longest_consecutive_days_7d: number;
  max_day_balls_7d: number;
  max_day_overs_7d: number;
  longest_spell_balls_7d: number | null;
  longest_spell_overs_7d: number | null;
  balls_28d: number;
  overs_28d: number;
  days_since_last_bowled: number | null;
  days_of_history: number;
  max_lumbar_soreness_7d: number | null;
}

export interface WorkloadResponse {
  bowler: BowlerSummary;
  logs: WorkloadLog[];
  as_of: string;
  deliveries_last_7d: number;
  days_bowled_7d: number;
  deliveries_last_28d: number;
  counts: WorkloadCounts;
  age_band: string;
  age_band_label: string;
  effective_age_band: string;
  effective_age_band_label: string;
  growth_spurt: boolean;
  growth_spurt_note: string | null;
  max_days_per_week: number | null;
  weekly_band: {
    target_overs: [number, number];
    max_overs: number;
    overs_7d: number;
    status: "below" | "within" | "above_target" | "over_max";
    label_plain: string;
    note: string;
  } | null;
  week_status: WeekStatus;
  week_note: string;
  rules: WorkloadRuleRow[];
  rest_plan: {
    last_bowled: string;
    last_day_overs: number;
    rest_days_needed: number;
    next_bowling_day: string;
    table_overs: { none_below: number; one_up_to: number; two_above: number };
  } | null;
  return_template: {
    source: WorkloadSource;
    how_to_use: string;
    rows: Array<{ break: string; overs: number[] }>;
    current: { break_weeks: number; returned_on: string; week_of_return: number; suggested_overs: [number, number]; overs_7d: number } | null;
  } | null;
  ca_notes: string[];
  adult_note: string | null;
  research_anchors: Array<{ id: string; text: string; source: string; url: string }>;
  guidance: WorkloadGuidance;
  /** A recent pain report: every performance nudge is suppressed and the referral text shows. */
  pain_reported: boolean;
  nudges_suppressed: boolean;
  referral_text: string | null;
  alerts: WorkloadAlert[];
  daily_loop_summary: string;
  daily_series_28d: WorkloadDailyPoint[];
  acwr_summary: AcwrSummary;
  medical_disclaimer: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Spell analytics (one session, one camera; the session summary plus a spread table)
// ─────────────────────────────────────────────────────────────────────────────

export interface SpreadRow {
  metric_key: string;
  label: string;
  unit: string;
  n_balls: number;
  mean: number;
  raw_sd: number;
  measurement_sd: number;
  /** Null when the spread is below measurement noise (`one_sided`). */
  ball_to_ball_sd: number | null;
  one_sided: boolean;
  plain: string;
}

export interface SpellAnalyticsResponse {
  bowler_id: string;
  session_id: string;
  completed_count: number;
  view: string | null;
  release_cloud: ReleaseCloud;
  crease: SessionSummaryResponse["crease"];
  drift: SessionDrift[];
  notes: string[];
  excluded: ExcludedBall[];
  spread_table: SpreadRow[];
  method_note: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Overview (Home) and the v5 coaching story still sent with the detail
// ─────────────────────────────────────────────────────────────────────────────

export type CaptureGrade = "great" | "partial" | "limited" | "unusable";
export type ViewClarity = "clear" | "fair" | "rough" | null;
export type MomentId = "back_foot_land" | "front_foot_plant" | "arm_horizontal" | "ball_release";
export type UnlockReason = "angle" | "frame_rate" | "out_of_frame" | "incomplete_delivery" | "timing_unreliable" | "calibration";

export interface DeliveryCard {
  id: string;
  session_id: string;
  bowler_id: string;
  bowler_name: string;
  label: string;
  created_at: string;
  thumbnail_url: string | null;
  kind: "upload" | "sample_real" | "sample_demo" | "fused_3d";
  headline: string;
  top_takeaway_title: string;
  capture_grade: CaptureGrade;
  view_label: string;
  checkpoint_statuses: Partial<Record<CheckpointId, CheckpointStatus>>;
}

export interface OverviewSample {
  delivery_id: string;
  title: string;
  subtitle: string;
  kind: "real" | "synthetic";
  thumbnail_url: string | null;
  capture_grade: CaptureGrade;
}

export interface WorkloadSnapshot {
  bowler_id: string;
  balls_7d: number;
  days_bowled_7d: number;
  max_days_per_week?: number | null;
  week_status?: WeekStatus;
  week_note?: string | null;
  acwr_available?: boolean;
  acwr_zone: AcwrZone | null;
  acwr_zone_label_plain: string | null;
  acwr_value?: number | null;
  daily_loop_sentence: string | null;
}

export interface SpellSnapshot {
  bowler_id?: string;
  latest_session_id: string | null;
  completed_count: number;
  view?: string | null;
  /** Release spread with its interval (one-sided "at most" when at the noise floor), or null. */
  release_spread_cm: SpreadInterval | null;
}

export interface OverviewResponse {
  is_first_run: boolean;
  health: {
    pose_engine: PoseEngine | string;
    engine_status?: GpuWorkerStatus | string | null;
    engine_label: string;
    can_analyse_new_video: boolean;
    reason_plain: string | null;
    samples_status?: "running" | "ready" | "error" | string;
  };
  bowlers: BowlerSummary[];
  samples: OverviewSample[];
  recent_deliveries: DeliveryCard[];
  total_deliveries?: number;
  workload_snapshot?: WorkloadSnapshot | null;
  spell_snapshot?: SpellSnapshot | null;
}

export interface CaptureQuality {
  grade: CaptureGrade;
  label: string;
  summary: string;
  view: "side_on" | "rear_on" | "front_on" | "oblique" | "dual_fused" | "unknown";
  view_label: string;
  camera_azimuth_deg: number | null;
  fps: number;
  fps_label: string;
  measured_count: number;
  total_count: number;
  can_see: CheckpointId[];
  cannot_see: Array<{ checkpoint_id: CheckpointId; reason: UnlockReason; reason_plain: string }>;
  next_clip_tip: string | null;
}

export interface Takeaway {
  kind: "focus" | "watch" | "strength" | "capture" | "all_clear" | "uncertain";
  title: string;
  plain_explanation: string;
  what_to_try: string;
  checkpoint_id: CheckpointId | null;
  moment_id: MomentId | null;
  frame_idx: number | null;
  linked_drill_id: string | null;
}

export interface StorySupportingMetric {
  metric_key: string;
  label_plain: string;
  value_text: string | null;
  range_text: string | null;
  suppressed: boolean;
}

export interface BodyCheckpoint {
  id: CheckpointId;
  body_zone: "knee" | "trunk" | "spine" | "shoulders" | "approach";
  title: string;
  moment_id: MomentId | null;
  moment_label: string;
  frame_idx: number | null;
  status: CheckpointStatus;
  status_label: string;
  unlock_reason: UnlockReason | null;
  metric_key: string;
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  unit: string;
  view_clarity: ViewClarity;
  value_text: string | null;
  range_text: string | null;
  reference: { text: string; source: string; definition_match: string } | null;
  plain_meaning: string;
  why_it_matters: string;
  how_to_unlock: string | null;
  highlight_joints: string[];
  angle_joints: [string, string, string] | null;
  supporting: StorySupportingMetric[];
}

export interface KeyMoment {
  id: MomentId;
  label: string;
  frame_idx: number;
  source_frame_idx: number;
  time_s: number;
  timing_uncertainty_ms: number;
  plain_tip: string;
  what_to_look_for: string;
  checkpoint_ids: CheckpointId[];
  thumbnail_url: string | null;
}

export interface HeadlineStat {
  metric_key: string;
  label: string;
  value_text: string;
  range_text: string;
  view_clarity: string | null;
}

export interface DrillCard {
  id: string;
  title: string;
  for_checkpoint_id: CheckpointId | null;
  why_plain: string;
  cue: string;
  steps: string[];
  caution: string;
  source: string;
  moment_id: MomentId | null;
  frame_idx: number | null;
}

export interface StoryNotice {
  id: string;
  title: string;
  body: string;
}

export interface StoryMetricRow {
  metric_key: string;
  group: CheckpointId | "other";
  label_plain: string;
  value_text: string | null;
  range_text: string | null;
  view_clarity: ViewClarity;
  status: CheckpointStatus;
  status_label: string;
  suppressed: boolean;
  suppression_plain?: string | null;
  plain_note: string;
  definition_note: string;
  literature_source: string;
}

export interface CoachingStory {
  schema_version: string;
  delivery_id: string;
  headline: string;
  subhead: string;
  is_complete_delivery: boolean;
  is_sample: boolean;
  sample_kind: "real" | "synthetic" | null;
  capture: CaptureQuality;
  top_takeaway: Takeaway;
  checkpoints: BodyCheckpoint[];
  key_moments: KeyMoment[];
  headline_stats: HeadlineStat[];
  drills: DrillCard[];
  notices: { icc: StoryNotice; medical: StoryNotice; extra: StoryNotice[] };
  detail_rows: StoryMetricRow[];
  action_style: { code: string; label: string; plain_summary: string } | null;
  v5_detail_rows?: StoryMetricRow[];
  stroboscopic_url?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Studio v7: action guide, ball review, Your eye, next step (v7 spec 6)
// ─────────────────────────────────────────────────────────────────────────────

export type FocusSource = "measured" | "self" | "coach";
export type GuidePhaseId = "runup" | "back_foot" | "front_foot" | "release" | "follow_through" | "rhythm";
/** The moment a phase or checkpoint is seen at. "runup" is a frame shortly before back-foot landing. */
export type GuideEvent = "runup" | "bfc" | "ffc" | "br" | "ft";
export type EvidenceStrength = "strong" | "mixed" | "limited" | "convention";
export type SelfCheckAnswer = "looks_right" | "needs_work" | "unsure";
/** Film guide sections an unlock can point to (a subset of the router's FilmGuideSection). */
export type GuideFilmSection = "side_on" | "behind" | "front_on" | "dual" | "fps" | "calibration" | "framing";
/** [x0, y0, x1, y1] as fractions of the video frame. */
export type FocusBox = [number, number, number, number];

/** A 2D line figure of the side-on reference model: joints in a 0..1 box with y down (SMPL-24 order). */
export interface GuideFigure {
  joints2d: Array<[number, number]>;
  bones: Array<[number, number]>;
  ground_y: number;
}

export interface GuidePhase {
  id: GuidePhaseId;
  order: number;
  title: string;
  summary: string;
  event: GuideEvent;
  figure: GuideFigure;
  checkpoint_ids: string[];
}

export interface GuideCheckpoint {
  id: string;
  phase_id: GuidePhaseId;
  event: GuideEvent;
  title: string;
  one_liner: string;
  look_for: string[];
  common_faults: Array<{ title: string; looks_like: string }>;
  self_check_question: string;
  why: string;
  /** `convention` is coaching practice with no study behind it (then `sources` may be empty). */
  evidence: { strength: EvidenceStrength; summary: string; sources: string[] };
  metric_keys: string[];
  best_views: BallView[];
  /** Indices into the figure's joint list, resolved for the bowling arm. */
  highlight_joints: number[];
  drill_ids: string[];
}

export interface GuideUnlock {
  text: string;
  film_guide_section: GuideFilmSection;
}

/** Your eye: the user's own observation, never a measurement and never used for a verdict. */
export interface SelfCheck {
  answer: SelfCheckAnswer;
  updated_at: string;
}

export interface GuideLatest {
  /** `no_balls` only when there is no ball at all to show (own or sample). */
  state: "measured" | "not_visible" | "no_balls";
  delivery_id: string | null;
  delivery_label: string | null;
  created_at: string | null;
  /** True when the bowler has no balls of their own and a sample is shown instead. */
  is_sample: boolean;
  frame_idx: number | null;
  frame_url: string | null;
  focus_box: FocusBox | null;
  metric: MetricEstimate | null;
  /** The backend verdict of the shown metric; null for `no_balls`. */
  status: VerdictStatus | null;
  sentence: string | null;
  unlock: GuideUnlock | null;
  /** The newest Your eye answer for this checkpoint, on whichever ball it was given. */
  self_check: (SelfCheck & { delivery_id: string }) | null;
}

/** GET /api/learn/guide?bowler_id=&arm= */
export interface ActionGuide {
  schema_version: "action_guide/1";
  arm: BowlingArm;
  phases: GuidePhase[];
  checkpoints: GuideCheckpoint[];
  /** Keyed by checkpoint id; empty without `bowler_id`. */
  latest: Record<string, GuideLatest>;
  /** The ICC sentence and the not-medical sentence. */
  notices: string[];
}

export interface ReviewSupportingItem {
  key: string;
  label: string;
  state: "measured" | "not_visible";
  status: VerdictStatus;
  value_text: string | null;
  range_text: string | null;
  sentence: string | null;
}

export interface ReviewStep {
  checkpoint: GuideCheckpoint;
  phase: { id: GuidePhaseId; title: string };
  moment: { event: GuideEvent; label: string; frame_idx: number | null };
  state: "measured" | "not_visible";
  status: VerdictStatus;
  /** The checkpoint's first measured metric; null when nothing was measured. */
  metric: MetricEstimate | null;
  supporting: ReviewSupportingItem[];
  /** Short and plain: the value, the range and what the verdict means (or why it was not measured). */
  sentence: string;
  /** The long reason with the cohort and citation, for the "Evidence" disclosure. */
  detail: string;
  unlock: GuideUnlock | null;
  frame_url: string | null;
  focus_box: FocusBox | null;
  drills: Array<{ id: string; title: string; level: number; body_area: string }>;
  self_check: SelfCheck | null;
}

/** `set_fps`: the clip only waits for its frame rate, answered on the ball page. */
export type ReviewNextKind = "set_focus" | "practise" | "retest" | "refilm" | "set_fps";

export interface ReviewNext {
  kind: ReviewNextKind;
  title: string;
  body: string;
  checkpoint_id: string | null;
  drill_id: string | null;
}

/** GET /api/deliveries/{id}/review */
export interface BallReview {
  delivery_id: string;
  usable: boolean;
  refusal: RefusalInfo | null;
  reviewed_at: string | null;
  summary: {
    headline: string;
    /** How the ball was filmed, in plain words, plus one clause when timing is edited or the frame rate unconfirmed. */
    capture_line: string;
    counts: Record<VerdictStatus, number>;
    counts_line: string;
    /** One plain opening sentence built only from the counts (no digits). */
    lead: string;
  };
  /** In time order; empty for an unusable ball. */
  steps: ReviewStep[];
  next: ReviewNext;
}

export interface ReviewDoneResponse {
  delivery_id: string;
  reviewed_at: string;
}

export interface SelfCheckResponse {
  delivery_id: string;
  checkpoint_id: string;
  self_check: SelfCheck;
}

export interface SelfCheckClearResponse {
  delivery_id: string;
  checkpoint_id: string;
  cleared: boolean;
}

export type NextStepStage = "film" | "review" | "practise" | "retest";
/**
 * `refilm`: the latest own ball could not be analysed, so it is filmed again before anything else.
 * `set_fps`: the latest own ball only waits for its frame rate.
 */
export type NextStepKind = "rest" | "film_first" | "refilm" | "set_fps" | "review_latest" | "pick_focus" | "practise" | "see_change";

/** A link to an app route (names from the router) with its params. */
export interface NextStepAction {
  label: string;
  route: "capture" | "ball" | "improve" | "learn" | "compare" | "workload";
  params: Record<string, string>;
}

/** GET /api/bowlers/{id}/next-step */
export interface NextStep {
  stage: NextStepStage;
  stages: Array<{ id: NextStepStage; label: string; done: boolean }>;
  kind: NextStepKind;
  title: string;
  body: string;
  cta: NextStepAction;
  secondary: NextStepAction | null;
  /** The checkpoint the step names (a suggested or current focus), if any. */
  checkpoint_id: string | null;
  /** This week's drill, if the step suggests one. Never set while pain is reported. */
  drill_id: string | null;
}
