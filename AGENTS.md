# AGENTS.md — Global Agent Instructions & Experiment Ledger (`SportsPostureAnalysis`)

> **Scope:** Repository-wide global engineering instructions, scientific guardrails, and living Experiment & Modification Ledger for **SportsPostureAnalysis** (`https://github.com/raghav-rathi/SportsPostureAnalysis`). All AI agents and contributors working anywhere in this repository must follow these rules and update this ledger after every experiment, finding, or modification.

---

## 1. Mandatory Standing Rules for All Agents

### 1.1 Living Experiment & Git Progress Protocol
1. **Update `AGENTS.md` after every cycle:** After every experiment run, model evaluation, bug discovery, architectural change, or parameter modification, append a new chronological entry (`EXP-XXX`) in **Section 4** documenting:
   - Hypothesis / goal and exact files modified
   - Exact quantitative results (metrics, test counts, RMSE, CI coverage, real-video outcomes)
   - Key findings, failure modes uncovered, and next actions
   - Update **Section 3 (Current Verified Baseline)** whenever baseline numbers change.
2. **Continuous Git Progress:** Commit logical milestones cleanly with descriptive messages and push progress to `origin main` (`https://github.com/raghav-rathi/SportsPostureAnalysis`) once verification passes.
3. **Single Global Ledger:** Keep **this root `AGENTS.md`** as the single repository-wide source of truth—do not fragment experiment history across scattered subfolder `AGENTS.md` files.

### 1.2 Non-Negotiable Scientific & Biomechanical Guardrails
1. **Permanent ICC 15° Elbow Legality Refusal:** `icc_elbow_legality_verdict` MUST remain permanently `ObservabilityGrade.REFUSED` on monocular or casual multi-view video. Accredited $\ge 250\text{ Hz}$ optical 3D laboratory testing is required; this caveat must never be truncated in reports or visuals.
2. **Medical Non-Diagnosis Disclaimer:** Mechanical load & durability screening estimates single-delivery mechanical stress only—never present it as a clinical injury diagnosis. Preserve workload, skeletal maturity, and physical capacity caveats.
3. **Zero Uncalibrated Hallucinations (Neuro-Symbolic Contract):** Every reported metric must carry `(value, ci_low, ci_high, observability)` or explicit `suppressed=True` with a clear `suppression_reason`. Stage 6 coaching narratives may only cite non-suppressed keys from `BiomechanicalFactSheet`.
4. **Physical Bounds & Non-Circular Verification:** Clamp confidence intervals to physical limits (`[0°, 180°]` for internal joint angles, `>= 0` for non-negative magnitudes). Never validate sign conventions solely against a simulator written with the same formula—maintain non-circular analytical vector tests in `tests/test_core_biomechanics.py` covering both right- and left-arm bowlers.

### 1.3 Compute, Storage, Licensing & Security Hygiene
1. **Zero Secrets in Git:** Never commit passwords, SSH keys, `.env`, internal LAN IPs, or personal machine paths (`/Users/...`) into this public repository. Configure remote GPU hosts strictly through environment variables or a gitignored local `.env` (`scripts/sync_to_server.sh`).
2. **No Heavy Binaries in Git:** Keep raw videos (`*.mp4`, `*.mov`), neural weights (`*.torchscript`, `*.pt`, `*.pth`, `*.ckpt`), virtual environments (`.venv/`), caches (`cache/`), and raw run directories (`outputs/`) excluded via `.gitignore`. Track only lightweight documentation figures (`docs/figures/`) and structured JSON summaries (`docs/results/`).
3. **Remote GPU Disk Isolation:** On remote compute servers, pin virtual environments, `HF_HOME`, `TORCH_HOME`, `PIP_CACHE_DIR`, `UV_CACHE_DIR`, `TMPDIR`, datasets, models, and outputs strictly inside the dedicated experiment disk (`$REMOTE_DIR`) via `env.sh`—never write experiment data to root `/` or `$HOME`.
4. **NLF Runtime & Licensing:** When loading `isarandi/nlf` (`nlf_l_multi.torchscript`), always `import torchvision` *before* `torch.jit.load` to register `torchvision::nms`. Note that NLF pretrained weights are non-commercial (`CC-BY-NC-4.0`)—acceptable for this open research project; swap weights before any commercial deployment.

### 1.4 Pre-Commit Verification Gate
- Run `pytest -v` (`tests/test_core_biomechanics.py`) — 100% pass required.
- When changing calibration, event spotting, kinematics, or uncertainty propagation, re-run `validation/run_synthetic_benchmark.py` and verify 95% CI empirical coverage and uncalibrated self-calibration RMSE.
- When changing Stage 6 overlays or plots, visually inspect generated keyframes/dashboards before committing.

---

## 2. Repository Architecture (`SportsPostureAnalysis`)

Current flagship module: **Seam**, the cricket fast-bowling analysis studio (Studio v7 "Paper" interface; `src/bowling_biomech/` + `web/`, fast and fast-medium pace bowlers, left and right arm; spin bowling deferred). Build contracts: `docs/studio_v7_design.md` for the interface and the Improve section, `docs/studio_v6_product_spec.md` for everything v7 did not change, `docs/brand/README.md` for the name and the mark. Research: `docs/research_landscape_v6.md`. The repository, the Python package and internal identifiers (`~/.sportsposture`, `X-SPA-Token`, `spa.v6.*` storage keys) keep their old names.

| Component | Path | Responsibility |
|---|---|---|
| Shared constants | `src/bowling_biomech/constants.py` | SMPL-24 joint tables, MCC Laws 6/7/8 geometry, sourced workload rule tables (ECB Fast Bowling Regulations 2025, ECB Recreational Cricket Safety Guidelines, CA Junior Pace Bowling Guidelines 2026), Felton et al. 2018/2019 phase references, event priors labelled as our own choice |
| Data contracts | `src/bowling_biomech/schemas.py` | Pydantic v2 contracts, fact sheet schema `3.0.0` (additive): `MetricEstimate` with `verdict`, `phase`, `plain_label`, `moment_frame`, `joints`, `interval_basis`, `sigma_floor`, `sigma_random`, `bound`/`bound_value`; `ReferenceBand`, `MetricVerdict`, `CaptureCheck`, `BallAnalysis`; validator that a reported metric has a finite interval containing its value |
| Stage 0 | `stage0_audit.py`, `stage0_net_clipper.py` | Per-frame timestamps and variable-frame-rate detection, irregular repeated-frame removal, slow motion inferred from content (`infer_capture_fps`) with `fps_status`, rotation metadata, bowler-ROI sharpness, camera motion, net-session clipping |
| Stage 1 | `stage1_pitch_calibration.py`, `stage1_pan_tracker.py` | Two-wicket and MCC-landmark calibration with focal-length sigma and refined FOV search, junior pitch lengths, any-colour stump-triplet and crease-line detection, stride-axis sign fix; rotation-only pan check over all tracked points plus a parallax test, streamed frames |
| Stage 2 | `stage2_nlf_3d.py`, `stage2_event_spotting.py`, `stage2_ball_flight.py`, `stage2_ball_release.py`, `stage2_isb_anatomy.py`, `stage2_dual_sync_fusion.py` | NLF 3D pose; box-overlap plus appearance tracker with fragment stitching, image-space bowler selection, coverage and size gates, hard anchor, left/right swap fix; event timing with 2D foot contact and tempo-adaptive windows, release timing sigma from the release-angle spread; ball analytics by the anchor method (release from pose, bounce from the user's tap, drag-corrected speed, no trajectory fit through the projection) plus a classical candidate suggester; ISB anatomy with marker-difference error propagation; two-phone sync gate and pessimistic flag merging |
| Stage 3 | `stage3_kinematics.py`, `stage3_v5_metrics.py`, `stage3_release_profile.py`, `robustness_gates.py` | Ground-plane feet, pelvis-relative trunk side bend, 3D segment angular velocities, stature estimate with its sigma, v5 modules, v6 metrics (arm angle at release, hand height, release side and extension, knee change, run-up speed, phase durations); plausibility, fps, stature and physical-bound gates, cause-specific refusals, capture check |
| Stage 4 | `stage4_uncertainty.py` | Analytical propagation plus literature accuracy floors for 73 metrics (no benchmark-fitted constants), `sigma_floor` and `sigma_random`, `change_interval(a, b, same_setup)`, focal-length consistency gate, grades that follow sigma, physical clamps, permanent ICC `REFUSED` |
| Stage 5 | `stage5_evaluator.py`, `workload_acwr.py`, `spell_analytics.py`, `metrics_dictionary.py`, `drills_library.py`, `archetypes.py`, `action_guide.py` | One verdict function (`no_reference`, `uncertain`, band status), sourced and definition-matched references, interval-aware action type and sequence order, workload rules per age band with under-bowling, rest days, growth spurt and pain stop, within-session random-effects drift, 78-entry metric dictionary, 25-drill library, illustrative reference models; the v7 action guide (six phases, fourteen checkpoints, line figures, short plain sentences per verdict, the guided ball review and the next-step rules) |
| Stage 6 | `stage6_coach_copilot.py`, `stage6_stroboscopic.py`, `stage6_visualizer.py`, `stage6_coach_llm.py` | Grounded copilot (one answer per clause, numbers only through placeholders, medical and ICC refusals), strobe images, reels, reports |
| Studio server | `src/bowling_biomech/server/` (`app.py`, `db.py`, `recompute.py`, `video_proxy.py`, `jobs.py`, `uploads.py`, `security.py`, `errors.py`, `routes_v6.py`, `store_v6.py`, `thumbnails.py`) | Local-first FastAPI plus SQLite: per-install token, host and origin checks, persisted 202 jobs, staged uploads with early size checks, safe upserts so notes survive recompute, read-only idempotent sample seeding, gzip and immutable asset caching, the v6 API (library, sessions, baseline, events, ball, thumbnails, dictionary, drills, plan, profile, squad, share links, exports, live sessions, voice-overs, recently deleted, radar field log, confirm-fps), and the v7 additions (`/api/learn/guide`, `/api/deliveries/{id}/review`, self-checks under `/api/deliveries/{id}/checks/`, `/api/bowlers/{id}/next-step`) |
| GPU worker | `src/bowling_biomech/gpu_worker/worker.py` | Background model load (503 until warm), inference in a thread behind one lock, JSON errors, code-versioned bounded cache, frame-list contract with the studio, anchor frame |
| Frontend | `web/src/` (`app/`, `ui/`, `lib/`, `features/{home,library,session,workbench,three,compare,progress,improve,workload,squad,capture,report,share,settings,help,shared}`) | Studio v7 "Paper" design system (one Vercel-style monochrome theme on semantic tokens, Geist Sans and Geist Mono, a `stage` scope for controls and drawing over video), the Seam mark and name (`ui/Logo.tsx` with `drawLogo` for share images, `app/Wordmark.tsx`), honesty primitives (`MetricValue`, `IntervalBar`, `StatusBadge`, `Refusal`, `ChangeBadge`), page primitives (`PageHeader`, `PageTabs`, `Disclosure`, `Steps`, `Terminal`), hash router with real links, a top bar with four places (Home, Balls, Improve, Progress), TanStack Query data layer, scoped keymap, one-clock playback, the ball page (video with overlays and joint-anchored drawings, 3D view, guided review, numbers, ball flight, notes and voice-over, charts), Improve (plan, Learn the action, drills), compare with time-warp, progress and bowling load, squad, Analyse a ball (upload, live camera with MediaPipe framing, net session, two phones, delay mirror, film guide), reports, share links, settings, help |
| Orchestration | `src/bowling_biomech/pipeline.py`, `cli.py` | One shared analysis path for the CLI and the studio (`finalize_pose_cache`, `recompute_delivery_cpu`); Typer CLI (`analyze`, `studio`, `serve-studio`, `serve-gpu-worker`, `fuse`) |
| Metrology and tests | `validation/`, `tests/`, `src/bowling_biomech/synthetic_ground_truth.py`, `src/bowling_biomech/sample_ball_flight.py` | Synthetic and v5 benchmarks, an independent benchmark that shares no formulas with the extractor (`run_independent_benchmark.py`, `independent_bowling_generator.py`), a real-clip regression harness with ground truth for 20 public clips (`real_clip_regression.py`, `real_clips_gt.json`), pytest suite with `tests/test_v6_*.py` and `tests/test_v7_learn.py`, real-clip fixtures in `tests/fixtures/*.npz` |
| Demo film | `scripts/demo_video/` | The demo film made from the running app: the clip list and fetcher (`clips.json`, `fetch_clips.py`), scratch-studio seeding through the upload API (`seed_demo.py`), Puppeteer shots of real app states (`capture.mjs`, `make_film.mjs`), the film as a page that draws any frame from its number (`compose/`), the frame renderer (`render.mjs`) and a music bed built from sines (`music.py`). Output goes to `outputs/demo/` and is never committed |
| Research and reports | `docs/studio_v7_design.md`, `docs/research_landscape_v6.md`, `docs/studio_v6_product_spec.md`, `docs/studio_server.md`, `docs/brand/README.md`, `docs/research_report.md`, `docs/independent_audit_and_improvements.md`, `docs/figures/`, `docs/results/` | The v7 design and build spec, consolidated research and feature matrix, the v6 spec (still the contract for what v7 did not change), server guide, the brand sheet, earlier reports, figures and JSON results (`docs/results/v6/`) |
| Audit diagnostics (EXP-007) | `validation/audit_*.py`, `docs/independent_audit_and_improvements.md` | Earlier audit scripts and report |

---

## 3. Current Verified Baseline Snapshot (`v10.1`, Seam, Studio v7 "Paper", EXP-016)

EXP-016 renamed the product to Seam, fixed two bugs and added the tooling for a demo film. EXP-015 changed the interface, the teaching content and the server's read endpoints. The analysis pipeline (Stages 0 to 4) is unchanged since EXP-014, so the benchmark and real-clip numbers below are from that cycle and were not re-run.

- **Backend tests (`pytest -q`):** 313 passed in 157 s.
  - Covers the non-circular right- and left-arm kinematics tests, the v5 modules, and every `tests/test_v6_*.py` file: uncertainty, geometry, evaluator, server, API, ball, samples, tracking, robustness, calibration fixes, front- and back-foot landing timing, server review.
  - `tests/test_v7_learn.py` (18 tests) covers the action guide, the guided ball review, self-checks, the next step, the plan focus source, and wording: every guide and review sentence passes the copilot verifier, reasons fit the clip's own view, and the ICC elbow verdict can never be a checkpoint or a focus (self-checks are keyed by checkpoint, so it cannot be one of those either). A slow-motion ball held only for its frame rate gets `set_fps`, never a refilm (EXP-016).
  - Samples are seeded once per test session.
- **Frontend (`cd web && npm run build`):**
  - 0 TypeScript errors. Initial JS 292.3 kB raw, 93.3 kB gzip. CSS 13.1 kB gzip.
  - Lazy route chunks; the ball page is 45.7 kB gzip.
  - The 3D viewer is 242.5 kB gzip and lazy. That is over the 220 kB target, because React Three Fiber registers all of three.js.
  - MediaPipe Tasks Vision is 43.4 kB gzip, loaded only in Live camera.
  - Geist Sans and Geist Mono are bundled (no network request for fonts).
- **Browser QA** on the production build served by the studio, at 1440x900 and 390x844:
  - EXP-016, after the rename, on the demo studio: 25 routes (50 loads) with 0 console errors, 0 failed API calls, no error screen and no horizontal overflow. Every tab title ends in "· Seam" and no page shows "SportsPosture". The share card, the story image and a sample card were downloaded and checked by eye.
  - EXP-015, 53 routes: 0 console errors, no error screens, no horizontal overflow. The checks below are from that pass and were not repeated in EXP-016.
  - A computed-style audit of every visible element outside the video stage: no font weight over 500, no corner over 6 px on a rectangle, no drop shadow, no font other than Geist, no colour outside the neutral scale and the one green.
  - One filled button per screen on every route except the component gallery.
  - A scripted first-run flow: Home, one click to a sample review, six steps with N, a "Needs work" mark, "Make this my focus", then Home and the plan showing that focus. 0 errors.
  - A real upload through the v7 pages, on a scratch data folder with the GPU engine: add a bowler from the sample notice, upload a real 25 fps clip filmed from behind, analysis done in 14 s with the six-line log, open the review, six steps, then Home with the next step for that bowler. 0 errors.
  - Figures: `docs/figures/seam_{review,home,learn,lesson,plan,3d,compare,mobile}` (EXP-016, the new brand on the demo data), `seam_logo.png` and `seam_demo_scenes.jpg`. The EXP-015 set `studio_v7_*.png` still shows the old triangle wordmark.
- **Seam (Studio v7) in one paragraph:** one "Paper" theme; four places (Home, Balls, Improve, Progress) plus "Analyse a ball"; a guided review of every ball in six steps; Improve with six lessons, 25 drills, one focus and a retest; "Your eye" self-checks stored apart from measurements; every v6 tool still reachable and every v6 URL still resolving.
- **Honest intervals:**
  - Literature accuracy floors cover 73 metrics, and no constant is fitted to a benchmark.
  - Same-setup comparisons use `sigma_random`. Verdicts come only from `verdict()`.
  - The kinematic-sequence lags are always withheld. Only the order is called, and only when the peak intervals separate.
- **Benchmarks** (`docs/results/v6/`). Synthetic coverage is not real-video accuracy.
  - **Canonical synthetic:** 99.9% pooled over 3,051 evaluations; per-metric 98.5 to 100%; rmse/sigma 0.22 to 0.88 (over-covered by design once floors are added). Noise mismatch at 0.5x, 1x and 2x gives 100%, 100% and 98.1%. Event MAE at 240 fps: BFC 6.0 ms, FFC 9.0 ms, BR 2.7 ms.
  - **v5 modules:** 99.6% pooled over 2,461 evaluations (the lag metrics are withheld).
  - **Independent benchmark** (shares no formulas with the extractor; 480 trials):
    - per-metric coverage 93.2 to 100%: stride 95.4%, release height 98.5%, front knee at FFC 93.2%;
    - median event errors about 10 ms;
    - 9 releases locked on a second raised arm, 7 incomplete deliveries.
- **Real clips** (`validation/real_clips_gt.json`, 20 public clips, labels re-measured at full resolution; GPU harness with cached detections; `docs/results/v6/real_clip_regression.json`):
  - Correct person tracked on 16 of 16 delivery clips, against 13 of 16 before EXP-014.
  - Default run (no frame rate given; 16 delivery clips, 1 refused for unconfirmed slow motion). Events within tolerance on the 15 analysed clips:
    - back-foot landing 9, front-foot landing 14, release 13;
    - all three on 7.
  - Of the 147 reported metrics, 25 (17%) rest on a refused, borderline or wrong event.
  - With the true capture rate given (11 clips, 1 refused for repeated frames), on the 10 analysed clips:
    - back-foot landing 6, front-foot landing 7, release 10;
    - 31 of 141 metrics (22%) rest on a bad event.
  - Most wrong back-foot landings are 3x slow motion in 25 or 30 fps files that the frame-rate model does not flag. The app now lets the user set the rate on any clip analysed at 60 fps or less.
- **Real end-to-end** through the redeployed GPU worker:
  - Side-on 240 fps clip in a 30 fps container: upload (202), then done in 58 s, with slow motion detected from content (240 fps, confidence 0.97). After `confirm-fps`, 22 of 67 metrics were reported with intervals, and notes survived an event edit.
  - Steyn behind the bowler: two-wicket calibration (camera 1.42 m high). The ball speed was honestly refused because the camera pans.
- **Synthetic simulated-ball sample:** 131 km/h, likely 121 to 141 (true 132), and length 7.61 m, likely 6.51 to 8.70 (true 7.0).
- **Demo film** (`outputs/demo/seam_demo.mp4`, not in git; made by `scripts/demo_video/`): 124.45 s at 1920x1080 and 30 fps, 16 scenes. Every screen is a capture of the running app and every number is the pipeline's. `seed_demo.py` rebuilds the demo studio with identical numbers from the same clip files.
- **GPU engine (lab server): a systemd user service on GPU1 since 2026-12-01 (EXP-017).** `seam-gpu-worker.service` starts at boot, restarts the worker if it crashes, and pins it to GPU1, the card `env.sh` assigns to this project. GPU1 has fallen off the PCI bus three times (Xid 79 on Nov 24 at 23:52, and on Nov 30 at 01:22 during an inference and at 15:21 with the worker idle); each time the driver asked for a reboot of the whole node. The service brings the worker back after that reboot, but only the admin can reboot. The worker still reports `warm` when CUDA has failed, so a dropped card shows up only as failed uploads. A clip the worker has never seen takes about 55 s for the first inference after a start and 14 to 16 s after that. The card, its slot and its power need checking by the admin; the platform does not pass PCIe error reports (AER) to Linux, so the logs cannot narrow it down.

---

## 4. Chronological Experiment, Audit & Modification Ledger

### EXP-001 — Reference Reel Forensic Deconstruction & First-Principles Literature Synthesis
- **Date:** 2026-11-23
- **Goal:** Reverse-engineer reference Instagram Reel (`@athleteworld.in` / Satyam Patkar) and synthesize peer-reviewed cricket fast-bowling biomechanics + 2024–2026 3D CV pose literature.
- **Key Findings:**
  - Reference creator does **not** run AI biomechanical measurement: zero numeric angles, 25 fps archival clips, manual 2D overlays, and generative-AI upscaled infographics introducing anatomical distortions (wrong arm inset on Wasim, 2D parallel bars misrepresenting 3D transverse separation on McGrath/Donald, unrealistic `0°` vertical spine on Ambrose).
  - Grounded evaluation pillars in peer-reviewed norms: `Worthington et al. (2013)` ($R^2 = 0.74$ pace predictors), `Alway et al. (2021)` (88% in-sample LBSI model vs 78% base rate), `Bayne et al. (2016)` ($50^\circ \pm 6^\circ$ injured vs. $40^\circ \pm 8^\circ$ uninjured adolescent thorax lateral flexion), `Portus et al. (2004)` ($\ge 30^\circ$ SCR mixed action), `Abraham, Feros, & Fox (2025)` (three-iPad OpenCap cricket RMSE benchmarks, *IJSSC*), and `Dobos et al. (2022/2025)` (`pitchAI`).
- **Artifacts:** `docs/research_report.md`, `docs/figures/forensic_*.jpg`.

### EXP-002 — Phase 0–1 Engine Build, RTX 4090 Provisioning & Initial 240-Delivery Synthetic Benchmark (`v1`)
- **Date:** 2026-11-23
- **Goal:** Build end-to-end 7-stage pipeline on isolated RTX 4090 environment using official NLF (`isarandi/nlf` NeurIPS 2024, `nlf_l_multi.torchscript`) and validate metrology synthetically.
- **Modifications:** Implemented Stages 0–6, Pydantic schemas, CLI, synthetic ground-truth generator, `validation/run_synthetic_benchmark.py`, and initial 8-test pytest suite. Resolved `torchvision::nms` JIT op registration by importing `torchvision` prior to `torch.jit.load`.
- **Results:**
  - `pytest`: **8 / 8 passed** (`0.77 s`).
  - Synthetic benchmark (240 deliveries / 1,060 evals, i.i.d. Gaussian noise): **94.4%** empirical 95% CI coverage; 240 fps Front-Knee RMSE `1.92°` (side), Lat-Flex RMSE `0.99°` (rear), BR MAE `0.3–1.3 ms`.

### EXP-003 — Initial Real-Video RTX 4090 Smoke Runs & First Real-World Fixes (`v1 -> v2`)
- **Date:** 2026-11-23
- **Goal:** Stress-test pipeline on diverse real footage (Dale Steyn net 30 fps, Indoor slow-mo 120 fps, McGrath 25 fps side Reel, Ambrose 25 fps rear Reel).
- **Failures Uncovered & Fixes:**
  1. Broadcast panning canceled pelvis translation on McGrath, misclassifying side-on as rear (`-15°`) -> added 3D anatomical stride-axis fallback (`front_ankle - rear_ankle`), recovering `side_on_left (-99.8°)`.
  2. Flexed-elbow gather near head falsely triggered Ball Release on Ambrose -> added arm-extension & overhead gating.
  3. Slow-motion container playback (`30 fps` container storing `120 fps` capture) required explicit `--capture-fps` override.

### EXP-004 — Independent Gemini 4 Carbon (High) End-to-End Audit & Architectural Hardening (`v2 -> v3`)
- **Date:** 2026-11-23
- **Goal:** Commission a fresh-perspective deep audit of all 14 modules, synthetic benchmarks, GPU outputs, and research report; debate mathematical trade-offs; fix every confirmed P0, P1, and P2 bug.
- **Critical P0/P1/P2 Fixes Implemented:**
  - **P0-1 (Transverse Sign & Wrapping):** Fixed inverted sign in `_transverse_alignment_deg` (`arctan2(sign_arm * lr[:, 0], lr[:, 2])`) + BFC-anchored `np.unwrap`; fixed matching inverse bug in `synthetic_ground_truth.py`; added non-circular vector unit tests for BOTH right and left arms.
  - **P0-2 (Gravity, Panning & Metric Gating):** Added standing-upright background gravity filter (`knee > 155°` & `hip > 155°`, rejecting squatting keepers/batters) + underground tilt clamp (`el >= -1°`); masked Farneback pan detector + geometric pan override when pelvis depth drift is orthogonal to in-frame stride; set `is_metric_calibrated=False` on self-cal and hard-suppressed panning/uncalibrated `runup_speed_mps` and `stride_length_pct_stature`.
  - **P0-3 (Frame-Bounds Crop Gating & Uncertainty):** Added `(T, 24)` `joint_in_frame` bounds checking, event-specific per-metric visibility/uncertainty gating, and principled 3-joint error propagation (removed arbitrary `* 0.45` discount) + physical CI clamping (`[0°, 180°]`).
  - **P0-4 (Event Causality):** Enforced strict `bfc < ffc <= uah < br < ft`, `wrist_rel_y > 0.10` + `is_complete_delivery`, slow-mo duration consistency, and ankle-visibility warnings.
  - **P1 (Kinematics, Evaluator, PnP & Correlated Benchmark):** Exact Z–X Cardan `thorax_lat_flex_deg`; fixed `_estimate_stature_m` (`pelv->mid_hip` + sole/crown -> Steyn `1.80 m` vs. actual `1.79 m`); two-sided durability knots + interior-extremum CI scan + observability-weighted pillars + gated `action_class -> UNKNOWN`; coplanar `SOLVEPNP_IPPE` with cheirality & above-ground checks; dual-view arm-mismatch guard; upgraded benchmark to temporally correlated AR(1) depth drift (`tau = 80 ms`, right + left arms) + uncalibrated self-cal arm; tightened `velocity_high` gating to `fps < 90`.
  - **P2 (Visuals, Reports & Licensing):** Resize-before-draw readable portrait 9:16 keyframe strip, dimmed suppressed waveforms, staggered event labels, `UAH=None` placeholder, non-truncating `REFUSED` ICC caveat, explicit NLF `CC-BY-NC-4.0` weight licensing note.
- **Results:**
  - `pytest`: **12 / 12 passed** (`1.22 s`).
  - AR(1) Benchmark: **97.0%** 95% CI empirical coverage across 912 observable evaluations; 60 fps `DelayArm` properly suppressed.
  - Real RTX 4090 `v3` runs: Eliminated Steyn's `-14.4°` underground tilt (`11` umpire gravity frames, `stature = 1.80 m`, true SCR `212° -> 270° -> 325°`), eliminated Indoor's `94.9°` cropped-knee hallucination & `372°` yaw wrap spike, fixed McGrath side-on pan (`-98.9°`), and dropped Ambrose's false `84.8` durability pass to `54.2`.

### EXP-005 — Auditor Round-2 Verification Catch & Final Sign-Off (`v3` Final)
- **Date:** 2026-11-23
- **Goal:** Resolve 3 surgical edge cases flagged during the auditor's post-fix verification of `v3` JSONs and visuals, plus tighten bowling-arm auto-detection.
- **Modifications:**
  1. `stage0_audit.py`: Replaced `std_img > 1.8` (which dropped static backgrounds on truly static cameras!) with per-frame Sobel texture mask (`grad_mag > 8.0`), bright static caption exclusion, adaptive frozen-overlay masking *only* when `scene_med_std > 6.0`, and dominant-direction `coherent_steps`. Added synthetic static-with-moving-TV vs. panning-with-letterbox/watermark regression test.
  2. `stage5_evaluator.py`: Gated coronal/sagittal camera-angle upgrade prompts on actual camera azimuth (`abs(cos(az)) < 0.65`, `abs(sin(az)) < 0.65`) so rear-on blurry clips no longer prompt for a rear camera.
  3. `stage6_visualizer.py`: Fixed swapped BGR amber warning tuples `(255, 196, 100) -> (100, 196, 255)` and `(255, 190, 90) -> (90, 190, 255)`.
  4. `synthetic_ground_truth.py`: Ramped pre-BFC lateral roll via `_smoothstep(t, bfc - 0.12, bfc)` so synthetic run-up stays upright.
  5. `stage2_nlf_3d.py`: Replaced 97th-percentile arm inference with top-2 straight-arm overhead reach + shoulder-relative wrist speed + vertical circumduction range.
- **Empirical Findings & Results:**
  - Raw Farneback optical flow across all textured pixels proved Steyn (`scene_med_std = 25.85`, `+25.6 px` monotonic rightward drift = `8.0%` width) and Indoor (`scene_med_std = 42.28`, `+53.5 px = 16.7%` width) were genuinely handheld panning clips, while Ambrose (`scene_med_std = 1.54`, `bg_pan = 0.0001`) was genuinely static.
  - `uncalibrated_self_cal_arm` `rear_0` `LatFlex RMSE` dropped from `7.56°` -> **`2.99°`**.
  - Ambrose upgrades cleaned to `['Switch Smartphone to 120–240 fps Slow-Motion', 'Add a Side-On (90 deg) Camera Angle']`.
  - `pytest -v`: **13 / 13 PASSED** (`1.26 s`).
  - Auditor Verdict: **FINAL SIGN-OFF APPROVED** (zero remaining P0, P1, or P2 issues).
- **Artifacts:** `docs/figures/*_v3_*`, `docs/results/v3/*`, `docs/walkthrough.md`.

### EXP-006 — Public Repository Hygiene, GitHub Initialization (`SportsPostureAnalysis`) & Global `AGENTS.md`
- **Date:** 2026-11-23
- **Goal:** Establish `https://github.com/raghav-rathi/SportsPostureAnalysis` as the canonical public repository with global `AGENTS.md`, sanitized scripts/docs, and tracked visual/JSON evidence.
- **Modifications:**
  - Removed hardcoded remote host/server paths from `scripts/sync_to_server.sh` and `src/bowling_biomech/cli.py` (parameterized via `.env` / `NLF_MODEL_PATH`).
  - Converted local absolute image paths in `docs/research_report.md` to repo-relative `figures/*.jpg` and staged verified forensic & `v3` figures (`docs/figures/`) + JSON summaries (`docs/results/v3/`).
  - Created global `AGENTS.md`, `docs/walkthrough.md`, and upgraded `README.md`.
  - Verified zero leaked credentials, IPs, or personal machine paths across the entire repository and git history prior to pushing to `origin main`.

### EXP-007 — Independent first-principles audit, real-clip forensics and diagnostic scripts
- **Date:** 2026-11-23
- **Goal / Hypothesis:** Audit the repository from scratch. Test whether the v3 baseline claims (97.0% CI coverage, four verified real-video runs, literature-grounded scoring) survive checks that do not share the pipeline's assumptions.
- **Modifications:** No change under `src/`. Added `docs/independent_audit_and_improvements.md`, three diagnostic scripts (`validation/audit_synthetic_diagnostics.py`, `validation/audit_real_clip_diagnostics.py`, `validation/audit_nlf_self_consistency.py`), result JSONs in `docs/results/exp007/`, and five figures `docs/figures/exp007_*`. README links the audit. Section 3 gained an audit-status block.
- **Results:**
  - `pytest -v`: **13 / 13 passed**. Stock benchmark reproduced exactly (97.0%, 912 evaluations).
  - Timebase: all four v3 clips contain repeated frames. Steyn every 6th (25 fps footage in a 29.97 fps container), Indoor every 5th, McGrath 64% of frame pairs, Ambrose 82%.
  - Events: McGrath BR at 56.5 is a freeze frame, arm 46° behind vertical, wrist at 68% of arm length. Ambrose BR at 36.9 is in the back-foot phase, about 40 frames before release. Steyn BFC, FFC and BR agree with the frames to about one frame.
  - Camera: two-wicket geometry on Steyn gives focal length 11,400 px (9.6° FOV) against the assumed 1,844 px (55°), camera 27.6 m behind the wicket, 1.52 m high. Run-up depth speed is 0.79 m/s as processed and 4.9 m/s after focal scaling. Body-based gravity is 4.7° from the wicket-derived vertical.
  - NLF consistency on GPU (checkpoint v0.3.2, SHA-256 prefix `52bee28e`): Steyn `thorax_lat_flex_br` moves at most 2.1° across mirror, TTA, half resolution, v0.2.2 and v0.3.2 patch 6, against a stated ±10.6°. `follow_through_drift_deg` moves 24.8°, and 53.9° under an FOV change, against a stated ±8.5°. NLF's uncertainty output is 1.2 to 8 times the measured spread by RMS and has rank correlation 0.5 to 0.7 with it.
  - Synthetic diagnostics: per-metric coverage 82.5% to 100% behind the pooled 97.0%. 15 of 22 metrics were never scored by the stock benchmark. BFC and FFC timing error is 9.8 ms and 5.5 ms at 240 fps against a stated 2.1 ms. Self-calibration gravity error is 6° to 11° with a sprint lean, and release-height coverage is 0% to 6%. The kinetic pillar label agrees with its true-value version in 52.5% of trials.
  - Literature: action-class thresholds are unsourced. Timing priors are about 2.5 SD above Felton 2019. The Alway 2021 figure of 88% is in-sample against a 78% base rate, and that paper reports no link between SCR and LBSI and less side flexion at release in injured bowlers.
- **Findings & Decisions:** 27 numbered bugs, 7 of them P0 (`docs/independent_audit_and_improvements.md` section 5). The EXP-005 sign-off does not stand. Nothing was fixed in this cycle, so the baseline numbers above are unchanged and now carry the audit status. Next actions in order: repeated-frame check in Stage 0, release sanity gates, gating of translation-dependent metrics, per-metric benchmark scoring, pitch-based calibration with `K` passed to NLF, and a first real reference capture (trunk IMU, radar, tape).
- **Artifacts / Commit:** `docs/independent_audit_and_improvements.md`, `docs/results/exp007/`, `docs/figures/exp007_*`, `validation/audit_*.py`. Commit `0115c48`.

### EXP-008 — Phase 1.5 Foundation Hardening, Full EXP-007 Bug Resolution (`B1–B27`), Pre-NLF Two-Wicket Calibration & Honest Metrology (`v4`)
- **Date:** 2026-11-23
- **Goal / Hypothesis:** Resolve all 27 numbered bugs (`B1–B27`) and foundational metrology flaws uncovered in `EXP-007` before starting Phase II: eliminate false releases on edited/truncated clips, enforce timebase integrity & zero-drift pulldown deduplication, calibrate telephoto camera intrinsics `K` & gravity *before* NLF, replace ad-hoc uncertainty constants with 4-source analytical Jacobians + empirical GPU repeatability intervals, retire unvalidated 0–100 composite scores in favor of interval-aware cues & definition-matched primary-source norms, score all 22 metrics non-circularly, and lock regression fixtures on real footage.
- **Modifications:**
  - Added `src/bowling_biomech/constants.py` (decoupling production from `synthetic_ground_truth.py`, exact MCC Law 8 `0.0960 m` stump half-spacing, Felton 2019 `192/108 ms` priors) and `tests/fixtures/{steyn,indoor,mcgrath,ambrose}_nlf_fixture.npz` (with `!tests/fixtures/*.npz` in `.gitignore`).
  - Refactored `schemas.py` (`v2.0.0`), `stage0_audit.py` (`analyze_frame_cadence`, regular pulldown dedup, `measure_bowler_roi_blur`, 4-DOF KLT+RANSAC pan/tilt/zoom), `stage1_pitch_calibration.py` (larger-side `K`, `solve_two_wicket_calibration`, multi-frame Law 8 `auto_detect_two_wickets`, `world_up_from_calibration`, `is_panning_camera` preservation, strict `cam_pos == -R.T @ t`, sagittal sprint-lean de-leaning on uncalibrated torso gravity), `stage2_nlf_3d.py` (streaming decoding, passing `intrinsic_matrix` & `world_up_vector` directly into `detect_smpl_batched`, GPU repeatability ensemble `base/flip/aug3`, gap-inflated uncertainty, pinned `model_sha256`), `stage2_event_spotting.py` (Winter `C=1.2465`, `<100 fps` peak preservation, noise-robust median segment arm length, coronal reach `r_cor` & arc-restored 25–30 fps bracketing BR sanity gates, continuous-landing FFC/BFC touchdown refinement, `_boundary_clamped` confidence drops).
  - Refactored `stage3_kinematics.py` (local front-foot `[FFC, BR]` ground reference, Rician/Jensen near-180° debiasing, Savitzky-Golay `~50 ms` arm omega, `[60°, 420°)` joint-anchored Portus 2001/2004 AIS alignment/SCR, removed dead `crunch_factor_proxy`), `stage4_uncertainty.py` (4-source analytical Jacobians with orthogonal `sigma_epistemic`/`sigma_projective` split, joint `follow_through_drift_deg` Jacobian, contact-kink RMS temporal sensitivity, GPU repeatability floor, fixed `>0.82` before `>0.65` branch order, strict incomplete/timebase/translation gating, permanent ICC `REFUSED`), `stage5_evaluator.py` (retired 0–100 composites, definition-matched Cohort Comparisons, ECB 2024 / CA 2026 Workload Guidance, strict non-straddling printed-interval cues routing straddlers to `inconclusive_observations`, tailored tripod/pan upgrades), `stage6_coach_llm.py`, `stage6_visualizer.py` (`[lo, hi]` overlays, `[UNVERIFIED TIMEBASE]` labels, ground-zeroed/ankle-anchored 3D virtual views, Cohort Z-Score Forest Plot, browser-safe H.264 `ffmpeg` freeze-video transcode), `pipeline.py`, `cli.py`, `pyproject.toml`, `synthetic_ground_truth.py` (continuous non-teleporting legs & pelvis clearance, non-looping follow-through), `validation/run_synthetic_benchmark.py` (all 22 metrics, `false_incomplete_trials`, noise-mismatch & noisy 12° lean self-cal arms), `tests/test_core_biomechanics.py`, `docs/research_report.md`, `docs/walkthrough.md`, and `README.md`.
  - Collaborated with **Gemini 4 Carbon (High)** (`p15-partner`) across design and post-implementation audit rounds, catching and fixing 6 P1 items (`follow_through_drift_deg` joint Jacobian, 25–60 fps false-incomplete elimination from `18/144 -> 0/240`, refreshed `bowler_roi` blur warnings & `[UNVERIFIED TIMEBASE]` labels, orthogonal `epistemic/projective` split & repeatability floor, front-ankle-anchored 3D side view, and primary-source documentation updates) plus 4 P2 refinements.
- **Results:**
  - `pytest -v`: **18 / 18 PASSED** (`2.57 s`), including 4 cached real-clip fixtures.
  - Per-metric synthetic benchmark (`docs/results/v4/synthetic_benchmark_results.json`): **96.4%** pooled coverage across **all 22 / 22 metrics** (3,003 evals, per-metric **91.1%–100.0%**, `rmse/sigma` in `[0.71, 1.21]`, **`0 / 240` false incomplete trials**); `25–240 fps` BR MAE `2.7–3.5 ms`; noisy 12° lean self-cal signed Az MAE `0.9°–1.2°`, RH bias `+0.002–0.010 m`.
  - Unmodified `EXP-007` `S1–S9` (`docs/results/v4/synthetic_diagnostics.json`): `S1` min/max **91.7%–100.0%** (pooled 97.1%), `S2` 240 fps `0%` > 40 ms, `S3` non-teleporting `0.030 m`, `S6` release-height coverage **`100.0%`** across all 15 lean/angle combos (was `0–6%`), `S7` `0` failures down to `6°` FOV, `S8a` `+6.0°` (was `-354.0°`), `S8b` `4 / 4` detected (`3.743` vs `3.74`), `S9` **`34 / 34 = 100.0%`** cue precision & recall (was `3.8%`).
  - RTX 4090 GPU 1 real clips (`docs/results/v4/`): Steyn auto-deduplicated 1-in-6 pulldown (`25.18 unique fps`), auto-calibrated `two_wicket_geometry` (`f = 10,208 px`, cam `24.7 m` back) into NLF (pelvis depth `24.03 m`, depth travel `10.85 m`), crisp `bowler_roi` (`433.7`), `thorax_lat_flex_br_deg = 30.26° [26.8, 36.5]` (`high`, `repeatability_interval`), `SCR = 46.17° [36.9, 55.0]`, panning/drift suppressed; Indoor flagged `[UNVERIFIED TIMEBASE]` with 0 contradictory cues; McGrath & Ambrose cleanly returned `is_complete_delivery=False` with **0 / 23 metrics** and **0 false cues/scores**.
- **Findings & Decisions:** Every one of `EXP-007`'s 27 bugs (`B1–B27`) is closed and verified against both synthetic diagnostics and real RTX 4090 footage. Phase 0–1.5 is now a solid, honest metrology foundation ready for **Phase II** (Web UI, multi-view sync, and first real IMU/radar/tape reference capture).
- **Artifacts / Commit:** `docs/results/v4/`, `docs/figures/*_v4_*`, `tests/fixtures/*.npz`, `README.md`, `docs/walkthrough.md`, `docs/research_report.md`. Commit `bd898a9`.

### EXP-009 — Phase II Interactive Coaching Studio, Unsynchronized Dual-Phone 3D Fusion, `bml_movi_87` ISB Anatomy, 3-DOF Pan Tracker, Optical Ball Speed, Verifier-Gated Coach Copilot & 2-Round Gemini 4 Carbon (High) Audit (`v5`)
- **Date:** 2026-11-23
- **Goal / Hypothesis:** Deliver full Phase II (`M2A`–`M2D`) for fast/fast-medium pace bowlers without regressing any `v4` (`EXP-008`) metrology invariants: local-first Coaching Studio with `<35 ms` CPU HITL recompute + Warm Remote RTX 4090 GPU Worker, zero-extra-weight `bml_movi_87` ISB rigid-body anatomy with correlated-depth `N_eff` guardrail, 3-DOF SO(3) rotational pan tracking, unsynchronized dual-phone `+Y_world` sync + anisotropic ray-precision 3D fusion, calibrated side-on asymmetric wrist-ROI optical ball speed, 1-click `1080×1920` Truthful Breakdown Reel, and deterministic numeric-verifier Coach Copilot — then harden end-to-end via an independent 2-round **Gemini 4 Carbon (High)** audit.
- **Modifications:**
  - **CV & Biomechanics (`src/bowling_biomech/`):** Added `stage1_pan_tracker.py` (1-frame MCC PnP + bowler-masked KLT/RANSAC SO(3) rotation, fixed `C_0 = -R_t^T t_t`, `median_residual_px <= 2.5 px` gate), `stage2_isb_anatomy.py` (`bml_movi_87` Wu et al. 2002/2005 frames, 3D coordinate-invariant `R_pelvis^T @ R_thorax` lumbopelvic flexion, unclamped external/internal front-foot angle, `N_eff = N/(1+(N-1)*rho)` MetricEstimate intervals + completeness/plane gates), `stage2_dual_sync_fusion.py` (`+Y_world` 1000 Hz spline FFT NCC sync, `dual_mcc_pnp` / `skeleton_se3_relative` alignment, `(Lambda_1 + Lambda_2)^-1` ray fusion, PSD matrix-sqrt cross-covariance `S1 @ S2`, `baseline_sin >= 0.45` collinearity gate), `stage0_net_clipper.py` (~6 fps motion-burst auto-clipper with base64 thumbnails), `stage2_ball_release.py` (asymmetric `+3.2 m` down-pitch flight-corridor ROI, forearm/hand capsule masking, depth+azimuth uncertainty propagation, strict hard gates), `stage6_coach_copilot.py` (deterministic + optional Gemini Q&A wrapped in clause-level `verify_coach_response` blocking ICC verdicts, `/100` composites, suppressed leaks, and ungrounded numbers), `stage2_nlf_3d.py` (`all_tracks_snapshot`, `extract_bml_movi_87_for_boxes` with mm/m unit guards), and `stage6_visualizer.py` (`render_truthful_breakdown_reel_9x16` with audit-to-proxy resolution scaling and permanent ICC refusal banner).
  - **Studio Backend & Warm GPU Worker (`server/`, `gpu_worker/`, `cli.py`, `pyproject.toml`):** Added WAL SQLite `db.py`, 3-tier QuickTime/ffprobe + All-Intra proxy `video_proxy.py`, Telemetry v2.0 + `<35 ms` HITL recompute + Pillar 3 repeatability/spaghetti/fatigue + demo seeder `recompute.py`, FastAPI app factory `app.py` (bounded 512 MB streaming uploads, suffix whitelist, calendar-day workload windows, dual-fusion covariance persistence), and Warm GPU Worker `worker.py` (lifespan JIT warmup, SHA-256 disk cache, `auto_cal_json` preservation).
  - **Interactive Studio Frontend (`web/`):** Built Vite 6 + React 18 + TypeScript + Tailwind + Zustand (`subscribeWithSelector`) + Three.js (`@react-three/fiber`/`drei`) + `uPlot` Coaching Studio (`VideoCanvasPlayer`, `PitchViewport3D`, `WaveformPanel`, `StudioInspector`, `App.tsx`) with 0-frame-synced aspect-preserving canvas scrubber & 4× pixel loupe, real-time `ms`-interpolated FFC-aligned Ghost Skeleton, `OrbitControls` rig reset, `Upload / Net Scan` drawer, Multi-Ball Spaghetti SVG & Workload logging, Dual-Phone 3D Fusion, and Verifier-Gated Coach AI.
  - **Independent 2-Round Gemini 4 Carbon (High) Audit (`p2-auditor`) & Patches:** Caught and fixed 5 P0s (6/6 adversarial verifier bypasses including compound-sentence exemption poisoning & unicode `15°`; ISB Guardrail #3 + 30° side-on lumbopelvic frame mismatch + 90° foot clamp + pan de-rotation; 173-frame initial video desync + `object-contain` click drift + 1.5× 1080p Reel skeleton scaling; `fuse-dual -> /recompute` covariance/handedness preservation + PSD `S1 @ S2` cross-covariance; calendar-date workload filtering & TS schema sync), 4 P1s (asymmetric down-pitch ball-speed ROI + forearm mask + wiring; 3-DOF pan `pan_anchor_frame` + `D * sigma_pan_rad` drift + `needs_gpu_refit_for_K` metric gate; `auto_cal_json` preservation + startup JIT warmup + upload caps; Ghost `ms` sync + `CameraRig` + Upload/Spaghetti/Workload UI), 3 P2s (`.gitignore`/`sync_to_server.sh` hygiene, uPlot clipped x-axis + `ResizeObserver`, expanded non-circular test suite), and 2 Round-2 catches (`R2-1` verbatim suppression/workload prose stripping + slash/range FPS regex; `R2-2` `candidate_id` vs `candidate_idx` in Net Auto-Scan drawer). Received **`FINAL SIGN-OFF APPROVED`**.
- **Results:**
  - `pytest -v`: **27 / 27 PASSED** (`24.71 s` macOS, `31.35 s` Linux RTX 4090); `cd web && npm run build`: **0 TypeScript errors** (`3.89 s`).
  - Zero regression on Phase 1.5 synthetic benchmark (`96.4%` pooled across all 22 metrics, `3,003` evals, `91.1%–100.0%` per-metric, `0 / 240` false incomplete trials).
  - RTX 4090 GPU 1 live verification on Dale Steyn (`docs/results/v5/phase2_gpu_verification.json`): Warm Worker lifespan JIT warmup `26.62 s` (`jit_warmed=true`), steady-state SMPL-24 + `bml_movi_87` inference **`6.83 s`**, SHA-256 cache hit **`7.84 ms`**, `auto_cal_json` preserved `two_wicket_geometry` (`fx=10,207.6 px`), 3-DOF pan track verified at **`0.188 px`** median residual (`max_pan=0.91°`, `227` min inliers), and `bml_movi_87` `N_eff` gating honestly suppressed sagittal/foot angles on telephoto rear view while reporting transverse Pelvis/Thorax/SCR with wide `low`-grade CIs.
  - Coach Copilot Verifier: **9 / 9** adversarial bypasses blocked (100%) and **30 / 30** grounded prompts across all 5 seeded deliveries + adolescent `U17` workload passed (`0` false blocks).
  - Live Browser UI Audit (`docs/figures/studio_v2_preview.png`): 0 console errors, 0 failed network requests, exact `Frame 173/279` sync, unclipped uPlot axes, live Dual-Phone 3D Fusion, Ghost overlay, and Coach AI verified.
- **Findings & Decisions:** Phase II (`M2A`–`M2D`) is complete, audit-hardened, and verified across local CPU, browser UI, and RTX 4090 GPU 1. Next frontier (Phase III): first real physical reference validation dataset (wearable trunk IMU + speed radar + measured tape/stump markers) to validate absolute real-world 3D accuracy beyond repeatability.
- **Artifacts / Commit:** `docs/results/v5/phase2_gpu_verification.json`, `docs/figures/studio_v2_preview.png`, `src/bowling_biomech/{stage0_net_clipper,stage1_pan_tracker,stage2_isb_anatomy,stage2_dual_sync_fusion,stage2_ball_release,stage6_coach_copilot}.py`, `src/bowling_biomech/server/*`, `src/bowling_biomech/gpu_worker/*`, `web/src/*`, `tests/test_phase2_studio.py`.

### EXP-010 — Coaching Studio v3.0: 12 Analysis Pipeline Fixes, Vercel Monochrome Light-Mode UX Overhaul, Sports-App Features & 2-Round Gemini 4 Carbon (High) Audit (`v6`)
- **Date:** 2026-11-26
- **Goal / Hypothesis:** Resolve all 12 root-cause backend analysis/workflow bugs that caused misleading Studio results (2.86× uncertainty inflation suppressing Steyn SCR, Rician knee over-debiasing to 180.0° on noiseless demos, missing `pipeline.py` upload parity, dual-fusion covariance inflation & video overwrite, frozen timebase/FPS bugs, net-scan double uploads, bowler duplication) and revamp the Studio UI from scratch into an everyday-coach-friendly **Vercel Monochrome Light-Mode ("Typeset terminal on white paper")** product with modern sports-app workflows (Telestrator, 4-Phase Contact Sheet, FFC-Synced Split Compare + Noise-Gated Delta Table, Evidence-Grounded Corrective Drills, Coach Notes, Filming Guide, and Printable White-Paper Coach Dossier).
- **Modifications:**
  - **Backend Analysis & APIs (`src/bowling_biomech/`):**
    - `schemas.py` & `stage5_evaluator.py`: Added `CorrectiveDrill` schema and `build_corrective_drills(limiters)` mapped strictly from non-straddling verified limiters (straddlers stay on Watchlist).
    - `stage3_kinematics.py` & `server/recompute.py`: Applied calibrated `unc_scale_factor = 0.35` on real NLF & cached real-clip fixtures (`del_real_steyn` now unlocks SCR & `MIXED` action class), added `debias_near_straight=(not is_noiseless_synthetic) and (cov_world_fused is None)` (`del_demo_side_240` stays at `170.6°`, not `180.0°`), gated 3-DOF pan tracking on synthetic/fixture proxies, passed `interp_gap_frames`/`held_frame_mask` + Stage 3 kinematic pan cross-check, preserved `timebase_status = "edited_or_frozen"` and `held_frame_mask` on frozen clips across FPS overrides (`P1-1`), and persisted `cached_ball_speed_metric` on dual-fused clips (`P1-2`).
    - `stage2_dual_sync_fusion.py` & `server/app.py`: Added `unc_scale_a`/`unc_scale_b` scaling, real-video `t_grid_a`-aligned scrub proxy preservation + best side-on optical ball-speed evaluation in `api_fuse_dual`; full 3-tier pose engine (`GPU_WORKER_URL` -> local `NLF_MODEL_PATH` -> actionable 503) with full `pipeline.py` post-NLF parity (`measure_bowler_roi_blur`, bowler-masked `detect_camera_motion` even on `auto_cal_json`/MCC, full `calibrate_from_3d_motion_and_gravity` args); session-bound `scan_id` + `probed_capture_fps` + zero-reupload `POST /deliveries/from-scan` local slicing (`video_proxy.py:slice_video_segment`); `GET /api/bowlers` + `bowler_id` reuse; `POST /retrack-bowler`; `GET/PUT /annotations`, `GET/POST/DELETE /notes`, `DELETE /deliveries/{id}`, and `/api/health` v3.0.
    - `gpu_worker/worker.py`, `server/db.py`, `stage6_coach_copilot.py`: Persisted `background_upright_vectors` & `held_frame_mask` in `raw_nlf.npz`; added `coach_notes` (with safe `timestamp_s` migration) & `delivery_annotations` tables; added grounded drill Q&A branch + capture-before-drills keyword routing (`P1-4`) + Step-3 verbatim drill prose stripping in `verify_coach_response`.
  - **Vercel Monochrome Light-Mode Studio v3.0 Frontend (`web/`):**
    - Completely rebuilt `index.html`, `tailwind.config.js`, `src/index.css`, `src/types.ts`, `src/api.ts`, `src/store.ts`, `src/App.tsx`, and 10 modular light-paper components (`TopNav`, `UploadWizardModal`, `VideoCanvasPlayer`, `PitchViewport3D`, `WaveformPanel`, `CoachSummaryPanel`, `LabTelemetryPanel`, `CompareSpellView`, `FilmingGuideView`, `CoachReportView`; deleted dark `StudioInspector.tsx`).
    - Enforced strict Vercel design tokens (`#fafafa` canvas, `#ffffff` hairline-ring cards with 0 drop-shadows, `#171717` obsidian primary buttons, `Geist Sans` 400–500 + `Geist Mono` uppercase eyebrows, `▲` Triangle Protocol, `#297a3a` Terminal Green strictly for status text/cohort `±1 SD` tint/active bones — 0 filled green buttons, 0 off-palette hexes).
    - Added progressive disclosure (`Coach Summary` default vs `Lab Telemetry`), Guided 3-Step Upload + Multi-Ball Auto-Clipper, Aspect-Preserving Single-Canvas Video+Skeleton Compositing + Telestrator (saved per exact frame) + 4-Phase Contact Sheet Strip, FFC-Synced Side-by-Side Split-Screen Dual-Skeleton Player + Interval-Aware Noise-Gated Delta Table, Interactive 30-Sec Filming Guide, and Printable White-Paper Coach Dossier (`@media print` + HTML-escaped standalone download + 9:16 Reel).
  - **2-Round Independent Gemini 4 Carbon (High) Audit (`ux-architect`) & Live Browser Verification:** Caught & fixed 3 P0s (portrait `3.15×` overlay stretch + 1-frame async seek tear + `object-cover` thumbnail crop; empty bowler-less `Compare & Spell` videos; unescaped `<title>` XSS in HTML export), 4 P1s (`timebase_status`/`held_frame_mask` freeze bypass on FPS override; dual-fusion Rician & ball-speed recompute parity; QuickTime slow-mo `probed_capture_fps` preservation on `from-scan`; Copilot capture-vs-drill keyword routing), 3 P2s (null `container_fps` guard, strict white-paper Step-3 CLI log + 0 filled green buttons + `strong { font-weight: 500 }`, `ghostDeliveryId` delete cleanup + disabled 3-DOF on demo proxies), plus 2 Round-2 catches (`joint_in_frame` crop gate in 4-phase thumbnails and HTML5 aborted-seek `seekingRef` reset on `videoUrl` change / `onEmptied` / `onError`). Received **`FINAL SIGN-OFF APPROVED`**.
- **Results:**
  - `pytest -v`: **28 / 28 PASSED** (`33.04 s` macOS, `42.66 s` Linux RTX 4090); `cd web && npm run build`: **0 TypeScript errors** (`3.69 s`).
  - Zero regression on 240-delivery synthetic benchmark: **96.4%** pooled coverage across all 22 metrics (`3,003` evals, `91.1%–100.0%` per-metric, `0 / 240` false incomplete trials).
  - Live Browser Audit (`1440×900`, `docs/figures/studio_v3_preview.png`, `docs/figures/studio_v3_compare.png`): **0 console errors**, **0 ResizeObserver warnings**, `Ball 1 Side-On 240 fps` = `170.6° [160.6, 180.0]` (19 verified / 3 withheld), `Dale Steyn Net` = `MIXED` action with `SCR = 46.2° [27.2, 65.1]` (9 verified / 13 withheld), rendered bold Copilot with `✓ VERIFIER PASSED`, and synchronized dual-skeleton split-screen comparison verified live.
- **Findings & Decisions:** Studio v3.0 closes the gap between laboratory-grade metrology and everyday usability for club coaches and fast bowlers while preserving every scientific guardrail (`ICC 15°: REFUSED`, medical non-diagnosis, retired 0–100 composites, interval-gated drills).
- **Artifacts / Commit:** `docs/figures/studio_v3_preview.png`, `docs/figures/studio_v3_compare.png`, `src/bowling_biomech/{schemas,stage3_kinematics,stage5_evaluator,stage2_dual_sync_fusion,stage6_coach_copilot}.py`, `src/bowling_biomech/server/*`, `src/bowling_biomech/gpu_worker/worker.py`, `web/src/*`, `tests/test_phase2_studio.py`. Commit `b75ecea`.

### EXP-011 — Coaching Studio v4: Consumer-First User Journey, Deterministic `CoachingStory` Intelligence, Real-Video Seeding & Multi-Model Swarm Revamp (`v7`)
- **Date:** 2026-11-26
- **Goal / Hypothesis:** Eliminate remaining user-journey complexity reported after v3 ("still too complex to understand where to go") by studying top consumer sports biomechanics apps (`Mustard`, `Ochy`, `SwingVision`, `OnForm`, `Ludimos`, `GolfFix`, `Sportsbox 3D`) and orchestrating a multi-model autonomous swarm (**Claude Opus 5.5 High** for UX/frontend + **Gemini 4 Carbon High** for backend coaching intelligence) to deliver a calm 3-second consumer journey backed by 100% deterministic neuro-symbolic prose — while keeping all v3 biomechanist lab tools intact behind an opt-in **Pro Lab** switch.
- **Modifications:**
  - **UX Blueprint & Contract (`docs/studio_v4_ux_blueprint.md`):** Designed 3-item top navigation (`Home · Deliveries · Progress` + `How to film` + `+ New analysis`), hash router (`#/`, `#/deliveries`, `#/d/:id[/practice|/details|/lab|/card]`, `#/compare`, `#/progress`, `#/new`), zero acronyms/frame numbers outside Pro Lab, and 1:1 `CoachingStory` (`coaching_story/1`) contract.
  - **Backend Coaching Intelligence & Real-Video Pipeline (`src/bowling_biomech/`):**
    - `schemas.py` & `stage5_evaluator.py`: Implemented `CoachingStory`, `CaptureQuality`, `StoryTakeaway`, `BodyCheckpoint` (5 everyday zones), `KeyMoment`, `HeadlineStat`, `DrillCard`, `StoryMetricRow` (all 22 metrics pre-translated for `Details`), `ActionStyleSummary`, `StoryNotices`, `DeliveryCardSummary`, `CompareStory`, and deterministic `build_coaching_story`, `hydrate_coaching_story`, `build_compare_story` using interval-only status hierarchy (`focus > watch > strong > on_track > not_visible`) with zero 0–100 composites.
    - `stage6_coach_copilot.py`: Fixed regex `\b` boundary after unicode `°` inside explicit ICC refusal sentences and registered display-rounded non-suppressed metric values so every `CoachingStory` narrative passes `verify_coach_response` while preserving 9/9 adversarial blocks.
    - `server/video_proxy.py`, `recompute.py`, `db.py`, `app.py`: Added disk-cached `GET /api/deliveries/{id}/frame/{frame_idx}.jpg`, upgraded `render_synthetic_proxy_video` with a full-scale shaded anatomical athlete silhouette & perspective pitch (zero baked frame counters), wired real Dale Steyn video seeding (`data/public_clips/uiZN5FHWjJk.mp4` when present locally, gitignored, idempotent `.demo_seed_version = "4.0"` migration), and added `GET /api/overview`, `PATCH /api/deliveries/{id}`, `GET /api/compare?a=&b=`, `GET /api/bowlers/{id}/progress`, `POST /api/bowlers`, bowler-first `/scan-video` + `/deliveries/upload` + `/deliveries/from-scan` + `GET /api/jobs/{id}` staged progress, and Warm RTX 4090 GPU Worker readiness (`GPU_WORKER_URL`).
  - **Consumer-First Vercel Light-Mode Frontend (`web/src/`):**
    - Built `router.ts`, `views/{HomeView,DeliveriesView,DeliveryView,CompareView,ProgressView,CoachCardView,UploadFlowView}.tsx`, `components/story/{StoryPlayer,MomentsScrubber,BodyMap,StoryCards,DualComparePlayer,HowToFilmSheet,ui}.tsx`, and lazy-loaded `components/LabTab.tsx` wrapped in an `ErrorBoundary` (cutting initial JS bundle `4.2×` from `1.30 MB` to `308 kB`).
    - Added interactive clickable **Body Map** synced to video moments with Terminal Green `#297a3a` joint highlight + dashed angle arc, 2-column sticky Story layout above the fold, Camera Angle Coach with top-down pitch SVG, 4-step bowler-first `+ New analysis` flow, Compare 2 Balls (Side-by-Side + Overlay synced to Front foot plants with interval-overlap verdicts), Progress dot-matrix, and printable Coach Card with non-truncating ICC 15° & medical notices.
  - **Live Browser Audit & Polish (`1440×900` + `375×812` mobile):** Caught and fixed 6 visual/UX details (widened BodyMap `viewBox` eliminating label clipping at both desktop and 375px mobile, `lg:grid-cols-12` above-the-fold Story split, lazy chunk `ErrorBoundary`, staggered timeline dots + `whitespace-nowrap` mobile pills, symmetric 4-card Home sample grid, short Progress column labels, and inline SVG favicon).
- **Results:**
  - `pytest -v`: **30 / 30 PASSED** (`72.77 s` local macOS, `70.65 s` Linux RTX 4090); `cd web && npm run build`: **0 TypeScript errors** (`308 kB` initial bundle, `4.0 s`).
  - Zero metrology regression on 240-delivery synthetic benchmark: **96.4%** pooled 95% CI coverage across all 22 metrics (`3,003` evaluations, `rmse/sig` in `[0.71, 1.21]`, `0 / 240` false incomplete trials).
  - Live Browser + Warm RTX 4090 GPU Worker Verification (`docs/figures/studio_v4_{home,steyn_story,ball1_story}.png`): **0 console errors**, **0 failed network requests**, `"Fast GPU analysis ready"` live on Home & Upload, real Dale Steyn video playing in 1 click with unclipped Body Map and green joint overlays, and `Ball 1` vs `Ball 2` fixed-height synced Compare verified.
- **Findings & Decisions:** Separating the calm consumer coaching journey (`Home → Story → Practice → Compare → Progress`) from the opt-in `Pro Lab` workbench solves everyday usability completely while keeping 100% of the scientific rigor, uncertainty propagation, and biomechanist tooling intact.
- **Artifacts / Commit:** `docs/studio_v4_ux_blueprint.md`, `docs/figures/studio_v4_{home,steyn_story,ball1_story}.png`, `src/bowling_biomech/{schemas,stage5_evaluator,stage6_coach_copilot}.py`, `src/bowling_biomech/server/*`, `web/src/*`, `tests/test_phase2_studio.py`. Commit `f4e0b9a`.

### EXP-012 — Coaching Studio v5 "Paper Instrument": 30-App Competitive Teardown, 11 New Biomechanics/ACWR/Strobe/Archetype Modules & Ground-Up Rebuild (`v8`)
- **Date:** 2026-11-27
- **Goal / Hypothesis:** Studio v4 was clean but felt sparse and underpowered because it hid the 3D mannequin, kinematic time-series, and drawing tools behind a `Pro Lab` toggle and led with gray stick figures. Conduct an exhaustive beyond-horizons teardown of 30 sports analysis products across Cricket, Baseball, Golf, Tennis, Running, and Labs (`Ludimos`, `FullTrack AI`, `PitchVision`, `CricViz`, `Hawk-Eye`, `PaceLab`, `Mustard`, `Driveline TRAQ`, `PitchAI`, `Rapsodo`, `TrackMan`, `KinaTrax`, `Sportsbox 3D`, `V1`, `GolfFix`, `K-Vest`, `SwingVision`, `OnForm`, `Dartfish`, `Kinovea`, `OpenCap`, `Whoop`), design a complete 11-module biomechanics expansion, and rebuild the entire platform from scratch using a 5-agent multi-model swarm (`Claude Opus 5.5 High`, `Gemini 4 Carbon High`, `Gemini 4 Neon High`) while preserving 0% metrology regression and every guardrail in §1.2.
- **Modifications:**
  - **Exhaustive Research & Blueprints:**
    - `docs/research_app_landscape_v5.md` (785 lines): 30-product feature teardown, v4 critique, "Paper Instrument" design system (Vercel light-paper chrome + segment-colored data visualizations inside canvases/3D/charts: Pelvis emerald `#059669`, Thorax cobalt `#2451D6`, Arm amber `#D97706`, Wrist crimson `#DC2626`, Lead arm `#7C9BEA`, Ghost slate `#64748B`, User Telestration magenta `#C026D3`), and 6-screen architecture.
    - `docs/research_biomechanics_v5.md` (547 lines): Peer-reviewed mathematical, Jacobian uncertainty, and observability-gating specs for all 11 backend modules with a strict zero-regression modular seam.
  - **Backend v5 Expansion (`src/bowling_biomech/`):**
    - `stage3_v5_metrics.py`: Implemented Modules 1–6 producing 35 uncertainty-quantified, observability-gated `MetricEstimate`s + typed sub-models on `BiomechanicalFactSheet`: **Proximal-to-Distal Kinematic Sequence** (Savitzky-Golay pelvis/thorax/arm/translation-invariant wrist whip ω, parabolic sub-frame peaks ± timing CI, inter-segment lags, whip gain, pelvis braking decel %), **14-Segment de Leva (1996) COM & Braking Impulse** (correlated-depth `rho_body=0.75` covariance, King 2016 front-leg plant angle, COM vertical sink, braking Δvx), **Head Stability & Coronal Fall-Away**, **Lead-Arm Pull-Down & Ribcage Flare**, **Crease Alignment Corridor (`train_tracks_open` vs `crossed_over`), MCC Law 7 Heel Margin & 3D Release-Point Tunnel**, and **Delivery Tempo & Rhythm Fingerprint** (vs Felton 2019).
    - `stage6_stroboscopic.py`: View-adaptive server-side Stroboscopic Chronophotography (`GET /api/deliveries/{id}/stroboscopic.jpg`: pan-stabilized panoramic multi-exposure on side-on; 4-column coronal chronophotographic strip on rear/front) + `telemetry.json` v2.1 (`com_world_m`, `com_2d_px`, `trails`, `sequence_series`).
    - `archetypes.py`: 4 peer-reviewed literature 3D reference models (`GET /api/archetypes?arm=right|left`: `side_on_express`, `semi_open_all_round`, `front_on_power`, `high_arm_bounce`) with explicit Glazier (2010) non-template disclaimer.
    - `workload_acwr.py` & `server/db.py`: SQLite `rpe`, `max_spell_balls`, `soreness_lumbar`, `fatigue_level`, `pain_when_bowling` + `GET/POST/DELETE /api/bowlers/{id}/workload` computing ECB (2024) / Cricket Australia (2026) directives FIRST, plus Coupled, Uncoupled (Lolli 2019), and EWMA (Williams 2017) ACWR with `<30 balls/wk` `low_chronic_base` guardrail, Lolli/Impellizzeri heuristic caveat, and non-diagnostic lumbar pain referral.
    - `spell_analytics.py`: `GET /api/bowlers/{id}/spell-analytics` computing TrackMan-style release-point bullseye (`world_stump_m` & `body_corridor_m`), measurement-debiased spatial SD & `Ellipse95`, repeatability CV%, and inverse-variance weighted fatigue drift (`verified_drift` only when `|slope|/SE >= 1.96`).
    - `server/recompute.py`, `app.py`, `stage5_evaluator.py`, `stage6_coach_copilot.py`: Dual real-video seeding (`uiZN5FHWjJk.mp4` Dale Steyn + exact 264-frame `ZpBNq8cIRoY.mp4` Indoor 120 fps), **Dual-Phone Fused 240 fps showcase (`del_demo_dual_240`, `.demo_v5_version = "5.1"`)** unlocking all 4 kinematic sequence lanes + `22/22` checks, realistic 4-ball spell (`Ball 1` `171°` → `Ball 4` `143°`), 28-day seeded workload (`108 balls/7d`, EWMA `1.06`), `GET /api/deliveries/{id}/export?format=csv|json` (with NLF `CC-BY-NC-4.0` header), fixed v4 strength capture-tip bug & `>=120 fps` borderline wording, and extended `verify_coach_response` synonym stems across all v5 metrics.
  - **Ground-Up "Paper Instrument" Frontend (`web/src/`):**
    - `theme.ts`, `types.ts`, `api.ts`, `router.ts`, `index.css`, `components/ui/PaperPrimitives.tsx` (`RangeRail`, `ObsBadge`, `StatusPill`, `MetricTile`, tactile TE `JogWheel`, `SpeedDetent`, staggered `PhaseTimeline`, `UnlockStrip`, always-untruncated `GuardrailStrip`).
    - `workbench/{PlayheadProvider,ToolRail,TimelineDock,InspectorPanel}.tsx` & `workbench/Stage/{PitchStage3D,VideoStage,StrobeStage}.tsx`: Single-clock **Split Video + Sculpted 3D Mannequin** (6 virtual cameras incl. `Match camera`, 3D MCC Law 8 stumps/bails, contact shadows, σ uncertainty spheres, 3D/2D trails, 3D Literature Ghost, 3D Strobe), **10-Tool Magenta Telestration Bar** (joint-snapping 2D+3D angle, calibrated-gravity plumb, calibrated metre ruler, spotlight, zoom/minimap), **4-Lane Kinematic Sequence Waterfall** (per-lane observability + ghosted `<90 fps` gate), 7 Deep Cards, Coach Copilot, Audio/Text Notes, and 1080×1350 PNG Breakdown Card (`CoachCardView.tsx`).
    - `views/{HomeView,DeliveriesView,DeliveryView,CompareView,SpellWorkloadView,PracticeView,UploadFlowView}.tsx`: Live dual real-video + 3D Command Center Home; sortable Ball Library; Compare & Ghost Studio (Side/Blend/Dual 3D Ghost/Mirror B/Archetypes/Overlaid Sequence/Noise-Gated Delta Matrix); Release Bullseye + Spell Drift + Daily Loop + ECB/CA + Calendar + ACWR Hub; Constraint-Led Drill Lab (animated SVG schematics, L1–L4 ladder); and 4-mode New Analysis (`Live Camera` with spirit level & zero live metrics, `Upload`, `Net Session`, `Two Phones`).
  - **Live Browser Audit & Polish Round (`v5.0 → v5.1`):** Caught and resolved all 6 real-browser findings: WebGL unmount `TypeError` in `PitchStage3D` (`CanvasErrorBoundary` + per-mount texture/disposal guards), 220 px desktop stage whitespace (compact single-row horizontal `ToolRail`), mobile `375px` dynamic resize reactivity (`useViewportWidth`) & video aspect-ratio top gap, `FFC`/`UAH` & Hero timeline label alignment, `Compare` selector height & `DeltaMatrix` pill border wrapping, duplicate `"at At"` Practice copy & `>=120 fps` borderline wording, plus seeded `del_demo_dual_240` for a live 4-lane sequence showcase.
- **Results:**
  - `pytest -v`: **36 / 36 PASSED** (`161.95 s`: 18 core + 12 Studio v2–v4 + 6 comprehensive Studio v5 tests).
  - Canonical 22-Metric AR(1) Benchmark (`validation/run_synthetic_benchmark.py`): **Exact `96.4%`** pooled coverage (`3,003` evals, `0.00%` regression).
  - Studio v5 Deep Modules AR(1) Benchmark (`validation/validate_v5_modules.py` -> `docs/results/v5/v5_modules_benchmark.json`): **`96.9%`** pooled 95% CI coverage across **`2,596` observable evals** (96 deliveries, right & left arm).
  - Frontend Build (`cd web && npm run build`): **0 TypeScript errors**, **`237.61 kB` initial JS** (`74.73 kB` gzip).
  - Live Browser Verification (`1440×900` & dynamic `375×812` mobile): **0 console errors**, **0 HTTP/network errors**, live Warm RTX 4090 GPU Worker connected (`Fast GPU analysis ready`), all 6 views + live 4-lane `Clean Proximal-to-Distal Whip` sequence verified visually.
- **Findings & Decisions:** Elevating the sculpted 3D mannequin, segment-colored overlays, 10-tool telestration, kinematic sequence waterfall, stroboscopic views, release bullseye, and governing-body workload hub into the default "Paper Instrument" experience resolves the v4 "too thin" critique while keeping initial bundle size even smaller (`237.6 kB`) and scientific rigor uncompromised.
- **Artifacts / Commit:** `docs/research_app_landscape_v5.md`, `docs/research_biomechanics_v5.md`, `docs/results/v5/v5_modules_benchmark.json`, `docs/figures/studio_v5_{home,steyn_workbench,dual_sequence,compare,spell_workload,mobile_workbench}.png`, `src/bowling_biomech/{stage3_v5_metrics,stage6_stroboscopic,archetypes,workload_acwr,spell_analytics,schemas,stage5_evaluator,stage6_coach_copilot,stage2_dual_sync_fusion}.py`, `src/bowling_biomech/server/*`, `web/src/*`, `tests/test_v5_biomechanics.py`, `validation/validate_v5_modules.py`. Commit `51444e7`.

### EXP-013 — Carbon AI (`Gemini 4 Carbon High`) Forensic Audit & 12-Bug Crease, Grounding, Playback Sync & UI Hardening (`v8.2`)
- **Date:** 2026-11-28
- **Goal / Hypothesis:** User reported visible glitches on the live Studio v5 UI (*"bowler is going out of the crease, it's not proper, and it's looking glitchy"*). Commission a fresh-perspective forensic audit using **Gemini 4 Carbon (High)** (`carbon-auditor`) across all 9 seeded `telemetry.json` payloads, calibration geometry, synthetic ground-truth simulator, and frontend video/3D/UI renderers, then resolve every confirmed bug end-to-end with zero console or HTTP errors.
- **Confirmed Root Causes & Fixes (12 Bugs Resolved + SPA Cache-Control Fix):**
  - **BUG-01 (`synthetic_ground_truth.py`):** Pelvis (not planted front foot) was placed at `x_ffc = 1.15 m`, putting the front ankle at `+1.467 m` (`-21.2 cm` no-ball!) and skating the planted foot `+54.2 cm` forward across `[FFC, BR]` to `+2.009 m`. **Fix:** Anchored front ankle stationary at `X = 1.12 m` (`front_heel_crease_margin_cm ≈ +14.5 cm` legal, `< 2 mm` stance slide across `[FFC, BR]`) while pelvis/hips vault over `f_ank_fixed` on exact knee-angle chords; pinned rear foot across `[BFC, BFC+75 ms]`; updated `front_leg_plant_angle_ffc_deg` contact-kink temporal rate in `stage3_v5_metrics.py`.
  - **BUG-02 (`stage1_pitch_calibration.py`):** `solve_two_wicket_calibration` hardcoded `cam_pos_world[2] = 0.0` under non-zero yaw (`+6.45°`), shifting Dale Steyn `-2.77 m` off the turf outside the return crease. **Fix:** Computed lateral `t_x = (near_x_px - cx) * z_near / focal` when `near_x_px` is supplied and recovered `cam_pos_world = (-R.T @ t).reshape(3)` preserving `B15`.
  - **BUG-03 & BUG-04 (`server/recompute.py`, `archetypes.py`, `PitchStage3D.tsx`, `types.ts`):** Uncalibrated/panning real clips (`del_real_steyn`, `del_real_indoor`, `del_real_mcgrath`) rendered hardcoded Law 7 creases & Law 8 wooden stumps at `(0,0,0)` (impaling Indoor/McGrath), floated `+23..+61 cm` in mid-air from global 8th-percentile ground-zeroing, and rubber-banded `+1.48 m / -1.20 m` across 4 frames from 24.7 m telephoto NLF depth noise. **Fix:** Added `is_crease_calibrated` & `pitch_display_mode` (`"calibrated_mcc"` vs `"bowler_centered"`), gated `mcc_wireframe_2d` & 3D stumps/creases strictly on `is_crease_calibrated` (rendering a clean bowler-centered studio turf + 1 m grid + `"Crease & stumps hidden"` pill when uncalibrated), applied display-only angle-preserving morphological-opening floor grounding + Gaussian-stabilized root `(X, Z)` centered at FFC `(0, 0)` (Stage 3/4/5 metrics 100% untouched), upgraded calibrated Law 8 stumps/bails to warm ash-wood `#c79a52`, and bumped `.demo_v5_version = "5.2"`.
  - **BUG-05, BUG-06, BUG-07 (`HeroVideo.tsx`, `VideoStage.tsx`, `CompareCanvas.tsx`):** Fixed 1-frame-early `Math.round` skeleton lead (`Math.floor` + `+0.25/fps` mid-frame seeks + `lastDecodedFrameRef` hold during seeks), eliminated `VideoStage`'s `±1.5 frame` dual-clock drift deadband, and added `useCoalescedSeek` in `CompareCanvas` to prevent 60 Hz H.264 decoder starvation.
  - **BUG-08, BUG-09, BUG-10, BUG-11, BUG-12 (`HomeView.tsx`, `PitchStage3D.tsx`, `ToolRail.tsx`, `HeroVideo.tsx`, `video_proxy.py`, `server/app.py`):** Auto-picked `"behind"` 3D preset for coronal hero clips and disabled competing `idleOrbit` once user picks a camera/orbits; hid internal SMPL torso rig cylinders/spheres poking through sculpted ellipsoids, stabilized `headRef` up-axis, and switched `IndexCurve` to centripetal `CatmullRomCurve3(tension=0.2)` eliminating 25 fps ribbon overshoot; added `md:flex-wrap` to `ToolRail` fixing right-edge `Clear`/`Zoom` clipping at `1440×900`; switched `HeroVideo` from `cover` to `contain` (`Math.min`); raised synthetic proxy horizon above all `mcc_wireframe_2d` wickets; and added `Cache-Control: no-store` on `/` and `/index.html` in `server/app.py` so browser tabs never serve stale bundles after rebuilds.
- **Results:**
  - `pytest -v`: **37 / 37 PASSED** (`172.61 s`, including new `test_v5_stationary_crease_plant_and_uncalibrated_display_grounding`).
  - Canonical 22-Metric AR(1) Benchmark: **`97.1%`** pooled 95% CI coverage (`3,062` evals, all 22 metrics `90.0%–100.0%`, `rmse/sigma` in `[0.57, 1.16]`).
  - Studio v5.2 Deep-Module AR(1) Benchmark: **`97.6%`** pooled 95% CI coverage (`2,598` evals; `front_heel_crease_margin_cm` `98.4%`, `front_leg_plant_angle_ffc_deg` `96.9%`, `com_braking_delta_vx_mps` `99.0%`).
  - Frontend Build (`cd web && npm run build`): **0 TypeScript errors**, `238.37 kB` initial JS (`74.97 kB` gzip).
  - Live Browser Verification (`1440×900`, `index-CAOnFUQg.js` confirmed): **0 console errors**, **0 HTTP errors**, grounded Steyn (`Behind` view, zero fake stumps), grounded Indoor (zero impaled stumps), legal stationary front-foot plant + ash-wood 3D stumps on `Dual-Phone 240 fps`, and 100% unclipped `ToolRail`.
- **Findings & Decisions:** Separating calibrated MCC Pitch World display from honest bowler-centered display on uncalibrated clips + pinning stance feet physically in synthetic ground-truth + frame-locking `<video>` decode to canvas overlays eliminates every crease/levitation/desync artifact while improving benchmark CI calibration (`96.4% → 97.1%` canonical, `96.9% → 97.6%` v5).
- **Artifacts / Commit:** `docs/figures/studio_v5_{home,steyn_workbench,dual_workbench}.png`, `docs/results/v5/v5_modules_benchmark.json`, `src/bowling_biomech/{synthetic_ground_truth,stage1_pitch_calibration,stage3_v5_metrics,archetypes}.py`, `src/bowling_biomech/server/{recompute,video_proxy,app}.py`, `web/src/{types.ts,views/HomeView.tsx,components/home/HeroVideo.tsx,components/compare/CompareCanvas.tsx,workbench/ToolRail.tsx,workbench/Stage/PitchStage3D.tsx,workbench/Stage/VideoStage.tsx}`, `tests/test_v5_biomechanics.py`.

### EXP-014 — Studio v6: multi-agent re-audit, landscape research and ground-up rebuild (`v9`)
- **Date:** 2026-11-28 to 2026-11-29
- **Goal / Hypothesis:**
  - The user reported that Studio v5 was "still not good".
  - We re-audited everything with parallel agents, researched analysis products across cricket and other sports plus the fast-bowling literature again, then rebuilt the app from scratch: honest numbers, real-world robustness, more features, better UX and looks.
- **Audits (four agents):**
  - **ScienceAudit** (`local` report, summarised in `docs/research_landscape_v6.md`):
    - EXP-007 B1–B27 re-verified: 13 fixed, 13 partial, 1 not fixed.
    - 32 new bugs, 4 of them P0: a recalibration unlocking metrics computed with the wrong K, misquoted ECB/CA limits, spell drift pooling different cameras, and uncertainty constants fitted to the benchmark (0.604, 1.450, a 0.35 real-video scale).
  - **ServerAudit:** 31 findings, 4 P0. Recompute wiped coach notes, re-seeding destroyed edits, self-fusion was accepted, and CORS `*` had no auth.
  - **UXAudit:** 46 issues, including a wrong kinogram label, "0 cm" spread with no interval, the inspector clipping, the transport below the fold and mobile failures. It also found 6,899 lines of dead code.
  - **RealVideoAudit:** 16 real clips plus 3 controls on the GPU. With defaults, events were correct on 6 of 16. Failure modes: slow-motion fps, wrong person tracked, foot timing, duplicate frames, calibration only with yellow stumps, view flips, implausible values, and wrong failure messages.
- **Research (six agents, consolidated in `docs/research_landscape_v6.md`):**
  - Products: cricket (43), throwing sports (40), coaching platforms (38).
  - Computer vision: ball tracking, calibration, live pose, 3D bodies, and patent US 11,615,540 B2.
  - Bowling science 2010 to 2026: a 57-metric catalogue and the ECB 2025 and CA 2026 workload tables.
  - User needs: about 12,500 reviews and comments.
  - The spec is `docs/studio_v6_product_spec.md`.
- **Modifications:**
  - **Science:**
    - Uncertainty:
      - Literature accuracy floors (73 metrics) replace the benchmark-fitted constants.
      - `sigma_floor` and `sigma_random` with a same-setup change rule.
      - A focal-length consistency gate.
      - Grades follow sigma, physical clamps on every interval, and a schema validator for finite intervals.
    - Evaluation:
      - One verdict function (`no_reference`, `uncertain`).
      - Norms corrected against primary sources.
      - Workload rules rewritten from ECB 2025, the ECB safety guidelines and CA 2026: under-bowling, rest days, growth spurt, pain stop.
      - Spell drift limited to one session and camera, with random effects.
    - Geometry:
      - Ground-plane feet, true 3D angular velocities, pelvis-relative trunk side bend.
      - Calibration focal sigma and junior pitch lengths.
      - VFR timestamps, and release timing sigma from the release-angle spread.
      - Kinematic-sequence lags are now withheld; only the order is called, when the intervals separate.
      - A stature-estimate sigma is carried into stride and wrist height.
    - New v6 metrics: arm angle at release, hand height, release side and extension, knee change, run-up speed, phase durations.
    - New modules: a 78-entry metric dictionary, a 25-drill library, and a copilot with clause handling and placeholders.
    - Ball analytics by the anchor method (release from pose, bounce from a tap, drag-corrected speed with an interval), plus a radar field log.
    - An independent non-circular benchmark.
  - **Server:**
    - Safe upserts, read-only idempotent seeding, token plus host and origin checks.
    - Persisted 202 jobs, staged uploads, a worker contract, request validation, gzip and caching.
    - A one-command launcher and a backward-compatible data folder.
    - About 25 v6 endpoints.
    - The GPU worker was rewritten and redeployed: background warmup, a thread lock, a code-versioned cache.
  - **Pipeline robustness:**
    - Tracking: box overlap plus appearance with stitching, image-space bowler selection, coverage and size gates, a hard anchor, and a left/right swap fix.
    - Slow motion inferred from content, with `confirm-fps`.
    - Irregular-duplicate removal.
    - 2D foot contact, and a front-foot landing lag fix.
    - Any-colour stump and crease detection.
    - Plausibility and physical-bound gates.
    - Cause-specific refusals.
    - CLI parity with the studio.
    - A real-clip regression harness with ground truth for 20 clips. G1 and G2 front-foot landing were re-labelled from full-resolution pixel evidence; the old values are kept in the JSON.
  - **Samples:**
    - Two real side-on 240 fps public clips, as fixtures plus `scripts/fetch_public_samples.sh`.
    - Synthetic renders restyled.
    - A synthetic behind-the-bowler sample with a simulated ball, measured through the API path.
    - Honest sample names.
  - **Frontend:**
    - Rebuilt on the "Floodlight" design system (dark, Daylight, Outdoor).
    - The new shell with 15 routes, plus the dev UI gallery.
    - Workbench, 3D studio mannequin, inspector, charts, kinogram, ball tab, notes and voice-over.
    - Compare with time-warp, progress, train, workload, squad, capture (MediaPipe framing, delay mode, hands-free capture, upload with calibration and fps confirmation, net session, two phones), reports, settings, help.
    - The v5 frontend was deleted (about 26,000 lines), along with `uplot`, `zustand` and `@react-three/drei`.
  - **Process:**
    - About 30 agents in waves, with file ownership per agent.
    - A wave-1 code review (local `ReviewWave1`, 8 P1 and 29 P2 items, all fixed).
    - A wave-2 frontend code review (local `ReviewWave2`): 1 P0, 26 P1 and about 33 P2 items. The P0 was that the refused ICC elbow verdict could be assigned as a bowler's focus. The plan route now rejects refused keys with 422 and every picker filters them out. All P0 and P1 items and most P2 items were fixed, and the share page, which had been a stub, was built.
    - A blind full-resolution re-measurement of every real-clip BFC and FFC label (`BFCCheck`). It corrected 10 labels on 6 clips; most old labels, marked by eye on 230 px tiles, were late.
    - A final visual pass fixed the Switch knob, which sat outside its track in every switch, the overlay chips on the dark stage in Daylight, and number steppers spilling out of their fields.
    - `BFCFix`: back-foot touchdowns are grouped into landings, and BFC is the first touchdown of the landing the stride prior picks. It also found that most remaining wrong BFCs come from unflagged 3x slow motion in 25 or 30 fps files. In response, the capture card lets the user set the frame rate on any clip analysed at 60 fps or less.
    - Browser Back, links and typed URLs now ask before an unsent recording is lost (router leave guard).
    - An API outage stopped every agent. Replacements recovered state from the transcripts and finished the work.
- **Results:**
  - `pytest -q`: 295 passed in 111 s (was 37 at the start of EXP-014).
  - Canonical synthetic benchmark (`docs/results/v6/synthetic_benchmark_results.json`):
    - 99.9% pooled coverage over 3,051 evaluations; per-metric 98.5 to 100%; rmse/sigma 0.22 to 0.88. Over-coverage is expected now that the floors are in.
    - Noise mismatch at 0.5x, 1x and 2x: 100%, 100% and 98.1%.
    - Event MAE at 240 fps: BFC 6.0, FFC 9.0, BR 2.7 ms.
  - v5 modules: 99.6% pooled over 2,461 evaluations (the two lag metrics are now withheld).
  - Independent benchmark (`docs/results/v6/independent_benchmark.json`), 480 trials:
    - Coverage per metric: stride 95.4% (was 86.6%), release height 98.5% (was 93.2%), front knee at FFC 93.2%, the rest 94.7 to 100%.
    - Median event errors are about 10 ms.
    - 9 releases locked on the second raised arm (was 24).
  - Real clips (`docs/results/v6/real_clip_regression.json`, labels re-measured at full resolution, GPU harness with cached detections):
    - Correct person tracked on 16 of 16 delivery clips (was 13 of 16).
    - **Default run** (no frame rate given; 15 analysed, 1 refused for unconfirmed slow motion):
      - Events within tolerance: back-foot landing 9, front-foot landing 14, release 13; all three on 7.
      - 25 of 147 reported metrics (17%) rest on a refused, borderline or wrong event.
    - **Run with the true capture rate given** (10 analysed, 1 refused for repeated frames):
      - Back-foot landing 6, front-foot landing 7, release 10.
      - 31 of 141 metrics (22%) rest on a bad event.
    - Clean on all three events in the default run: G1, G2, FIDEL, SAMAMA, AMIR, RPSINGH, STEYN_behind. Clean with the true rate: G1, G2, FIDEL, BUMRAH, STEYN_front.
  - Real end-to-end through the redeployed GPU worker:
    - A side-on 240 fps clip in a 30 fps file went upload (202), then job done in 58 s. Slow motion was detected from content (240 fps, confidence 0.97) and the fps prompt was shown. `confirm-fps` set it to confirmed. 22 of 67 metrics were reported with intervals. A note survived an event edit and recompute.
    - Steyn: two-wicket calibration with the camera 1.42 m high, the bounce suggested at frame 51, and the ball speed honestly refused (camera pans).
  - Frontend:
    - `npm run build` with 0 TypeScript errors.
    - Initial JS 94.9 kB gzip. The 3D chunk is 242.8 kB gzip, over the 220 kB target because three.js plus React Three Fiber registers the full library; it is lazy-loaded.
    - Browser QA on 20 routes at 1440x900 and 390x844: 0 console errors, 0 failed requests, no page or field overflow.
- **Findings & Decisions:**
  - With literature accuracy floors, most real-clip angle intervals are wide, for example a trunk lean of 10° reads "likely -37 to 57°". That is the honest state of single-phone markerless measurement. Verdicts therefore often read "Too uncertain to call", and the product's value shifts to:
    - timing, events, video tools and compare;
    - comparisons within one setup (the shared error cancels);
    - ball analytics on calibrated static clips;
    - workload.
  - Synthetic coverage is not real-video accuracy. No single-phone fast-bowling validation exists. Next step: a reference capture with IMU, radar, tape and ideally markers.
  - The earlier finding that back-foot landing was over 100 ms wrong on broadcast clips was partly a labelling error: the old labels were late. Against the re-measured labels, release and front-foot landing are reliable on most clips. Back-foot landing is the weakest event:
    - the 3D ankle descends slowly on some clips (IP5S, RABADA);
    - handheld pans tilt the world frame (STREET);
    - broadcast replays have very short back-foot phases (BHUVI);
    - 3x slow motion in a 25 or 30 fps file is analysed at playback rate unless the user sets the rate.
  - Metrics are still reported on wrong events on about a fifth of real clips. The pipeline can't see a wrong event without ground truth; the borderline-event gate catches only low-confidence ones.
  - Not done:
    - localisation (Hindi, Hinglish, Urdu);
    - voice-over transcripts (they would send audio to a third party);
    - any validated speed field log (needs radar sessions).
- **Artifacts / Commit:** `docs/studio_v6_product_spec.md`, `docs/research_landscape_v6.md`, `docs/studio_server.md`, `docs/walkthrough.md`, `docs/results/v6/`, `docs/figures/studio_v6_*.png`, `src/bowling_biomech/**`, `web/src/**`, `tests/test_v6_*.py`, `validation/{run_independent_benchmark,independent_bowling_generator,real_clip_regression}.py`, `validation/real_clips_gt.json`, `scripts/fetch_public_samples.sh`. Commits:
  - backend: `47539ba`;
  - frontend: `7e62bcc`;
  - docs: `e6896f8`;
  - review round 2 and share page: `986d43c`;
  - labels: `80c6c6a`;
  - stage chips: `8650e6f`;
  - leave guard: `a41e726`;
  - steppers: `07f50f3`;
  - BFC landings: `5566520`;
  - manual frame rate: `a17d97d`;
  - plus the ledger commit.

### EXP-015 — Studio v7 "Paper": Vercel monochrome theme, four-place navigation, guided ball review and the Improve section (`v10`)
- **Date:** 2026-11-29
- **Goal / Hypothesis:** The owner reported that Studio v6 still felt cluttered and hard to find a way around, asked for the Vercel monochrome paper theme used in earlier versions, and asked that the app teach bowlers how to improve. Test whether one theme, four places in the navigation, a guided review of each ball and a section that explains the action make the app easier for a newcomer, without removing any tool or relaxing any guardrail in section 1.2.
- **Inspection (before any change):** walked v6 as a first-time user at 1440 px and 390 px.
  - Nine destinations in the navigation, and none says what to do first.
  - About 40 controls on the ball page at once, with five angle labels on top of the bowler and a capture audit at the top of the inspector.
  - Sentences led with cohort names and citations.
  - With no measured focus (the common case, because ranges are wide), Train said "Nothing clearly needs work" and stopped.
  - Six capture modes with equal weight. Help was a list of 78 metrics.
- **Modifications:**
  - **Spec:** `docs/studio_v7_design.md` (principles, the Paper design system, navigation, screens, backend contract, wording, acceptance, and what changed during the build).
  - **Design system ("Paper", one theme; `web/src/index.css`, `tailwind.config.js`, `ui/tokens.ts`, `ui/*`):**
    - Geist Sans and Geist Mono, bundled; weights 400, 450 and 500 only. Mono is for stamps, never sentences.
    - Neutral scale `#fafafa` to `#171717`, and Terminal green `#297a3a` for a good verdict and the bowling arm. Warning, negative and info use ink, with the meaning carried by icon, word and weight.
    - 6 px radius, hairline rings, no drop shadows, one filled black button per screen.
    - A `stage` token scope for controls and drawing over video: white, its alpha steps and one green.
    - The theme picker and the Floodlight, Daylight and Outdoor themes are removed.
    - New primitives: `Eyebrow`, `PageHeader`, `PageTabs`, `Disclosure`, `Steps`, `Terminal`, `Triangle`. Status pills use short words ("Too uncertain", "No reference") with the meaning in a tooltip. Unused v6 primitives were deleted.
  - **Shell and navigation (`web/src/app/`):**
    - A top bar with four places (Home, Balls, Improve, Progress) and an outlined "Analyse a ball" pill. Help and Settings are icons. Squad shows only with two or more bowlers. The left rail is gone.
    - Phone: a header and a bottom tab bar.
    - The shell renders one page header and the section tabs for every page. Compare sits under Balls, Bowling load under Progress.
    - Back uses the browser history when the previous entry belongs to this tab, and the page's parent on a cold link.
    - A line under the top bar says when the active bowler is the sample bowler.
    - Every v6 and v5 URL still resolves (`#/train`, `#/deliveries`, `#/d/:id/...`, `#/card/:id`, `#/spell`, `#/new`), and `#/balls` is an alias of `#/library`.
  - **Backend (`action_guide.py`, `server/routes_v6.py`, `server/store_v6.py`, `metrics_dictionary.py`, `workload_acwr.py`):**
    - The action guide: six phases and fourteen checkpoints written from the repo's own sources. Each checkpoint has what to look for, common faults, a self-check question, why it matters (the action first, then what the research shows), evidence strength and sources, metric keys and drills. One line figure per phase comes from the side-on reference model.
    - `GET /api/learn/guide`, `GET /api/deliveries/{id}/review`, `POST /api/deliveries/{id}/review/done`, `GET /api/bowlers/{id}/next-step`.
    - "Your eye": `PUT` and `DELETE /api/deliveries/{id}/checks/{checkpoint}`. It stores the user's own observation apart from measurements. It is never used for a verdict, and a mark on a sample ball never feeds another bowler's guide.
    - The review summary has a plain opening with no digits (`summary.lead`), a capture sentence, and the counts by status. A check that was not measured gives a reason that fits the clip's own view and frame rate.
    - Plan focus gains `source` and `checkpoint_id`. Library cards carry `top_takeaway_title`.
    - The dictionary marks four older metric keys with `superseded_by` (`front_knee_change_ffc_br_deg`, `release_hand_height_m`, `tempo_stride_duration_ms`, `tempo_braking_to_br_ms`). All are still computed; lists show one row per quantity.
    - Workload text spells out "the England and Wales Cricket Board (ECB)" on first mention.
    - No change to Stages 0 to 4, the verdict function or any threshold.
  - **Screens (`web/src/features/`):**
    - **Home:** a first-run page (headline, the six moments, how it works, sample balls) and a returning page with the next step (film, review, practise, retest), the latest ball, the focus and this week's bowling.
    - **Ball page:** the video on an inverted card, a view switch (Video, 3D, Both, Moments), Overlays and Draw buttons with the tools hidden until asked for, a transport with four moment buttons, the timeline, and charts behind a disclosure. The inspector has four tabs: Review, Numbers, Ball flight, Notes.
    - **Guided review:** "At a glance" (the plain opening, a key to the status pills with counts, the capture sentence), six steps (one per moment), then "What next". Each step seeks the video and lists its checkpoints. The open checkpoint shows its label on the video, one sentence, what to look for, "Your eye", a drill and an "Evidence" disclosure. The URL carries the step and the checkpoint; N and P step through.
    - **Stage:** a white skeleton with the bowling arm in green, one focus label at a time on a leader line, two-line drawing labels that keep clear of tapped points, a paper-coloured 3D view, and white against green in compare.
    - **Improve:** the plan (one focus with where it came from, your latest number, why it matters, a drill ladder, a retest date), "Learn the action" (six lessons, each with the reference figure, your own frame, what to look for, common faults, your eye, drills and evidence), and the drill library with a page per drill.
    - **Balls and Progress:** sessions and all balls with a one-line takeaway per card, the session page, compare, one number at a time on Progress, and Bowling load with a same-day warning and the age band named.
    - **Analyse a ball:** two choices (upload a clip, record now) and "More ways" (delay mirror, net session, two phones, film guide). With no analysis engine connected, upload and record are shown but not offered, and the filled button opens a sample ball.
    - **Help, Settings, Squad, report, share:** restyled. The fixed ICC sentence is followed by a plain explanation of why video cannot rule on the elbow.
  - **Process:** one spec, then three waves of agents. Wave 1: the design system and shell, and the backend. Wave 2: six agents, one per screen group. Wave 3: a code review (0 P0, 5 P1, 27 P2), two first-time-user tests (desktop at 1440 px, phone at 390 px; no P0), three fix rounds, and the integrator's own browser sweeps and flow test.
- **Results:**
  - `pytest -q`: 313 passed in 136 s (was 295). The 18 new tests are in `tests/test_v7_learn.py`.
  - `npm run build`: 0 TypeScript errors. Initial JS 93.0 kB gzip (was 94.9), CSS 13.1 kB gzip, ball page 45.5 kB gzip, 3D chunk 242.5 kB gzip (lazy, unchanged).
  - Browser QA on the production build, 53 routes at 1440x900 and 390x844: 0 console errors, no error screens, no horizontal overflow.
  - Computed-style audit of every visible element outside the video stage, on all 53 routes at both sizes: no font weight over 500, no corner over 6 px on a rectangle, no drop shadow, no font other than Geist, no colour outside the neutral scale and the green. One filled button per screen everywhere except the component gallery.
  - First-run flow, scripted: Home, one click to a sample review, six steps, a "Needs work" mark, "Make this my focus", then Home and the plan showing that focus. 0 errors.
  - Real upload through the v7 pages (scratch data folder, GPU engine connected): added a bowler from the sample notice, uploaded a real 25 fps clip filmed from behind, analysis done in 14 s, review opened and stepped through, Home showed film and review ticked with "Pick one thing to work on" next. 0 console errors. Progress, Bowling load ("Guidance for: Adult (20 and over)", with a Change link), Squad, Compare and the lessons were opened for that bowler with no errors.
  - That run found two wording faults, both fixed: the next step said "Nothing on this ball clearly needs work" for a clip that had settled no check at all (it now says the clip could not settle any check, and says "look fine" only when at least one check was settled), and the upload card said trimming needs an MP4 for an MP4 whose timing table could not be read.
  - 23 legacy v5 and v6 URLs resolve to their v7 pages.
  - Ball page controls before any group is opened: 25 tab stops on the page plus 10 in the top bar (v6 showed about 40 controls on the page).
  - The user's studio on port 8000 runs the new build with the GPU engine connected.
  - Benchmarks and the real-clip regression were not re-run: no calibration, event, kinematics or uncertainty code changed.
- **Findings & Decisions:**
  - The largest usability problem was not the theme. On a single phone clip most checks read "Too uncertain", and v6 gave the user nothing to do with that. v7 says it on the first screen of a review, explains each pill, and then teaches: what to look for at each moment, the user's own eye, one focus and a drill. No verdict rule was loosened to make the app feel more decisive.
  - "Your eye" is the user's observation and is labelled as such everywhere. It is stored apart and never becomes a measurement, a verdict or a change badge.
  - One step per moment works better than one per checkpoint: fourteen steps was too long a walk for testers.
  - The rule of one filled button per screen forced the top-bar pill to be outlined and made each page name its main action.
  - The sample bowler confused both testers until it was labelled on every page and its balls were tagged wherever a number from them appears.
  - Known limits:
    - A "Needs work" mark made on a sample ball does not carry into the plan's source tag, which reads "Your choice".
    - Share cards and the public share page pick key numbers without the dictionary, so a superseded key can still appear there.
    - Native checkboxes and radios are 16 px and rely on their labels for the touch target; the week cells on the plan are 42 px wide at 390 px.
    - The guide has one figure per phase, not one per checkpoint.
    - The API version string stays `6.0.0`; v7 only adds endpoints.
  - Not done: "Move to session" (no endpoint), localisation, and any test with club bowlers. The two user tests were run by agents reading the screen as a newcomer would, which is no substitute for real users.
  - The scientific next step is unchanged from EXP-014: a reference capture with IMU, radar, tape and ideally markers.
- **Artifacts / Commit:** `docs/studio_v7_design.md`, `docs/walkthrough.md` section 11, `docs/figures/studio_v7_{review,home,learn,lesson,plan,3d,compare,mobile}.png`, `docs/studio_server.md`, `src/bowling_biomech/{action_guide,metrics_dictionary,workload_acwr}.py`, `src/bowling_biomech/server/{routes_v6,store_v6}.py`, `tests/test_v7_learn.py`, `web/**`. Commits:
  - backend, action guide and review endpoints: `1a4066d`;
  - backend, review and user-test fixes: `cdbc2ab`;
  - frontend: `9a0a2d4`;
  - docs, figures and ledger: `5eb4800`;
  - wording fixes from the real upload: `281a31b`;
  - plus the ledger update that records them.

### EXP-016 — Seam: new name and mark, a demo film made from the real app, and two fixes found on the way (`v10.1`)
- **Date:** 2026-11-30
- **Goal / Hypothesis:** The owner asked to drop the triangle logo and the "SportsPosture" name for a better name with its own logo, then for a one-to-two-minute demo film of every feature, using a good bowler's video analysed by the app.
- **Modifications:**
  - **Name and mark.** The product is now **Seam**: the seam of a cricket ball, the seam bowlers it is built for, and the seam where the camera's numbers meet the coach's eye. The mark is an ink disc with four round-capped stitches cut out of it (`docs/brand/`, `docs/figures/seam_logo.png`).
    - `web/src/ui/Logo.tsx` holds the geometry, the `Logo` component, `drawLogo` for canvas images and `APP_NAME`. The top bar, the phone header, tab titles ("<page> · Seam"), the favicon, share images, Settings, the API title, export headers and the CLI start lines use it.
    - The triangle stays as the terminal prompt, the playhead and the disclosure marker. It is no longer the logo.
    - Unchanged on purpose: the repository name, the `bowling_biomech` package, `~/.sportsposture`, `X-SPA-Token` and the `spa.v6.*` storage keys, so existing installs keep working.
    - The "Paper" theme is unchanged. The owner's "theme behind sports posture analysis" was read as the brand, not the design system.
  - **Fix: a slow-motion clip no longer dead-ends.** A clip refused only because its slow-motion frame rate was unconfirmed showed a refusal, and its review and Home both said "Film this ball again", although one answer unlocks it. Now the ball page asks "One question before the analysis" with the frame-rate choices (`UnusablePanel.tsx`, `FpsPrompt`), and the review's `next` and the bowler's next step are `set_fps`, linking to the ball (`routes_v6.py`). Test: `test_unusable_ball_review_refuses_with_no_steps`.
  - **Fix: compare timecode.** The compare page printed container time, 8 times too long for a 240 fps clip in a 30 fps file. It now prints time from front-foot landing, like the ball page (`ComparePage.tsx`).
  - **Demo film tooling (`scripts/demo_video/`).** `clips.json` and `fetch_clips.py` (the public clips and their cuts), `seed_demo.py` (a scratch studio filled through the upload API, with four weeks of bowling), `capture.mjs` and `make_film.mjs` (Puppeteer shots of the running app: 48 stills and four frame sequences), `compose/` (the film as a page that draws any frame from its number), `render.mjs` and `music.py` (a music bed built from sines, so it is free to use). The README gives the steps, what was staged and the rights note.
  - **Docs.** README (title, a demo film section, new screenshots `docs/figures/seam_*`), `docs/studio_v7_design.md` (logo and `set_fps`), `docs/studio_server.md` (`set_fps`), `web/src/ui/README.md` (Logo).
- **Results:**
  - `pytest -q`: 313 passed in 157 s.
  - `npm run build`: 0 TypeScript errors. Initial JS 292.3 kB raw, 93.3 kB gzip (was 93.0); CSS 13.1 kB gzip; ball page 45.7 kB gzip; 3D chunk 242.5 kB gzip.
  - Browser sweep on the demo studio: 25 routes at 1440x900 and 390x844, 50 loads, 0 console errors, 0 failed API calls, no error screen, no horizontal overflow, every tab title ends in "· Seam", no "SportsPosture" text. Share card, story image and sample card downloaded and checked by eye.
  - **The film:** `outputs/demo/seam_demo.mp4` (not in git), 124.45 s, 1920x1080 at 30 fps, H.264 CRF 17 with AAC 192 kb/s, 37.2 MB, 16 scenes.
    - Footage: Brett Lee's slow-motion net delivery (Kolkata Knight Riders, 2013) for the opening, the frame-rate question and 3D; ten public side-on 240 fps net balls of one bowler (YouTube channel "Gaurav", 2023) under a made-up name, plus an eleventh that the capture script uploaded through the page while it filmed.
    - Numbers on screen, all from the pipeline: Lee analysed in 20 s; Ball 11 in 9.5 s on its first run (the filmed run was a 5.5 s cache hit); its review 5 too uncertain, 3 with no reference, 6 not measured; front knee at landing 154°, likely 130 to 178°; Ball 4 against Ball 11, back-foot to front-foot landing 166 ms against 232 ms, flagged as changed; a drawn knee angle of 151° beside the 3D 152°, likely 102 to 180°; the synthetic sample ball 131 km/h, likely 121 to 141.
    - Staged, and said so in the film or its README: the bowler's name; the first net session moved back a week in the scratch database; Lee's 480 fps, which is the studio's own estimate accepted on screen; Lee's three moments nudged by hand by 15 to 50 ms.
    - Paper decodes to 250, 250, 250 in the MP4. Music: -15.9 LUFS integrated, true peak -5.8 dBFS. It was checked by level and spectrum only, not by ear.
  - Reproducibility: `seed_demo.py` rebuilt a fresh studio from the film's clip files with identical metrics (68 per ball) and moments on all ten net balls; `make_film.mjs capture --only shotNumbers` reproduced five stills pixel for pixel; `fetch_clips.py` cut the same frames (equal frame counts, mean difference under 1 of 255 levels from re-encoding).
- **Findings & Decisions:**
  - Making the film was a good newcomer test. Both fixes came from steps the film needed (a slow-motion clip from the internet, then Compare); the test suite had caught neither.
  - The film is a web page rendered frame by frame, so any frame can be rendered again and text stays sharp. Two faults were fixed on the way: CSS `will-change` layers made a frame differ by a pixel depending on how it was reached, and ffmpeg read the JPEG frames as BT.601 and tagged the video BT.709 without converting, which tinted the paper (249, 250, 246). The encode now converts the colour matrix.
  - No voice-over. The system voices sound synthetic and could not be checked by ear in this cycle, so captions carry the words.
  - At 01:22 EST on 2026-11-30 the lab server's GPU1 fell off the PCI bus (Xid 79) while the worker was running the first clip of a seed check; the driver marked the cards at PCI 41:00 and 42:00 "Node Reboot Required". The worker still reports `warm` but fails every uncached clip with a CUDA error, so its health check misses this state. The film was already finished, and the seed check ran on cached results. The admin rebooted the server at 11:02 EST; the worker was started again on GPU1, and two clips it had never seen were analysed through the studio (54 s for the first after the restart, then 14 s). On the first, front knee at front-foot landing read 155°, likely 131 to 180°, against 154°, likely 130 to 178°, for the same ball in the film. GPU1 fell off the bus again at 15:21 (Xid 79) while the worker was idle: it had run only those two clips since 11:02. After a second reboot at 16:14 the worker was started again on GPU1 and a fresh clip went through in 54 s (front knee at landing 154°, likely 130 to 177°). Two drops in a day, one at idle, point to the card, its slot or its power rather than the software.
  - Known limits:
    - The share card, the report and the public share page still say "Nothing clearly needs work in what this view can measure." for a ball that settled no check (Ball 11 settled none). EXP-015 fixed that wording on the next step only.
    - The footage belongs to its owners. It is fine for a local demo; ask before publishing. Figures in `docs/figures/` include single frames, as earlier figures did.
    - Internal names keep the old brand (listed above), and `docs/figures/studio_v7_*.png` still show the triangle wordmark.
- **Artifacts / Commit:** `docs/brand/`, `docs/figures/seam_{logo,review,home,learn,lesson,plan,3d,compare,mobile}.*`, `docs/figures/seam_demo_scenes.jpg`, `scripts/demo_video/`, `web/src/ui/Logo.tsx`, `src/bowling_biomech/server/routes_v6.py`, `tests/test_v7_learn.py`. Commits:
  - rename to Seam: `c0dbcf8`;
  - slow-motion and compare fixes: `95d49dd`;
  - demo film tooling: `ab99be5`;
  - plus the docs and ledger commit.

### EXP-017 — The GPU worker as a user service on the lab server
- **Date:** 2026-12-01
- **Goal / Hypothesis:** The lab server was rebooted twice on 2026-11-30 after GPU1 dropped, and both times the worker had to be started again by hand. Keep the engine up across reboots, and decide whether it should move off GPU1.
- **Modifications:** On the lab server only; the repository gains only this entry.
  - `~/.config/systemd/user/seam-gpu-worker.service`, written in the style of the account's other services (user lingering was already on). It sources `env.sh`, pins the worker to GPU1 by its UUID, listens on 127.0.0.1:8090, appends to `cache/gpu_worker.log` in the project folder, and restarts on failure. The hand-started worker was stopped and the service took over.
  - After a code sync: `systemctl --user restart seam-gpu-worker`. State: `systemctl --user status seam-gpu-worker`. The unit's header says how to move it to GPU0.
- **Results:**
  - Enabled and active; warm 30 s after start, on GPU1, with the same model (`52bee28e`) and code version.
  - Two clips the worker had never seen, through a scratch studio and the tunnel: 57 s for the first inference after the start, then 16 s. Front knee at front-foot landing read 153°, likely 130 to 177°, against 154°, likely 130 to 178°, for the same ball in the film.
- **Findings & Decisions:**
  - GPU1 had dropped before EXP-016 too: the journal of the boot that ran from Nov 24 to Nov 26 holds Xid 79 on GPU1 at Nov 24 23:52. That makes three drops, all on GPU1 (PCI 42:00), and each time the driver also marked GPU0 "Node Reboot Required".
  - The worker stays on GPU1. Moving it would not spare the reboot after a GPU1 drop, and GPU0 drives the desktop and runs other projects' jobs (an evaluation run was using it at 100% during this check). PCIe replay counters were 0 on both cards since the last boot, so nothing narrows the cause yet: the card, its slot or its power. The admin should check it.
  - The SSH tunnel and the studio run on the laptop and stop when it restarts, as happened on 2026-12-01; both were started again by hand.
- **Artifacts / Commit:** this entry.

---

## 5. Entry Template for Future Experiments

```markdown
### EXP-XXX — <Short Descriptive Title>
- **Date:** YYYY-MM-DD
- **Goal / Hypothesis:** <What problem or upgrade is being tested?>
- **Modifications:** <Files changed and algorithmic/config summary>
- **Results:** <Exact metrics, pytest count, benchmark RMSE/CI95, real-video outcomes>
- **Findings & Decisions:** <What worked, what failed, what was kept/reverted, next step>
- **Artifacts / Commit:** <Relative paths in docs/results or docs/figures + git SHA>
```
