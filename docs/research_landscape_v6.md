# Research landscape for Studio v6

Status: research synthesis for EXP-014, cited by `docs/studio_v6_product_spec.md`. Date of synthesis: 2026-11-28. Author: DocLandscape.

Inputs (all shared artifacts from the EXP-014 research wave, read in full for this synthesis):
- Research reports: ResearchCricketApps (43 products, 82 features, top 15), ResearchThrowingSports (40 products, 70 features, top 12), ResearchCoachingPlatforms (38 rows, 127 patterns, top 15), ResearchCVFeatures (10 capability areas, top 12), ResearchBowlingScience (57 metrics, workload tables, 18 repo discrepancies R1 to R18), ResearchUserNeeds (about 12,500 reviews and comments, 60 pain points, top 15 decisions).
- Audits: UXAudit (U1 to U46, top 20), ServerAudit (F-01 to F-31, top 10), ScienceAudit (B1 to B27 verdicts, N1 to N32, top 15 science fixes), and the integrator's ball-tracking prototype notes on the Steyn clip.
- RealVideoAudit (the v5 pipeline on 19 public real clips, 16 of them containing a delivery, run on the GPU server at commit `2caa0ed`). Its findings are in section 9.

How to read the labels:
- Research labels come from the reports: VERIFIED (primary source read), PARTIAL (abstract, snippet or secondary source), UNVERIFIED (search summary only). This file adds no new research. Every claim below is traceable to the named report.
- Code claims carry the auditors' labels: CONFIRMED (reproduced or seen), LIKELY (from reading code), OPEN.
- Short ids used throughout: ScienceAudit bugs N1 to N32 and B1 to B27; ServerAudit F-01 to F-31; UXAudit U1 to U46; ResearchBowlingScience discrepancy rows R1 to R18 (section 16 of that report, numbered in table order, as in spec section 11).
- Words this file avoids, per the project style rules, even when a source used them: the five banned terms listed in spec section 4. Quotes that contain them are paraphrased or cut with an ellipsis.

---

## 1. Summary

Ten findings shaped v6.

1. **People want their pace first, and they do not trust the numbers they get.** Speed apps such as BowloMeter (1M+ installs) dwarf action-analysis apps (ResearchUserNeeds). About 20% of 1 to 2 star reviews of Play speed apps say the speed is fake, wrong or inaccurate (keyword count, n=282). Only one phone ball tracker has peer-reviewed speed validation: Fulltrack AI reads 0.72 to 0.77 m/s high against a Stalker radar, with limits of agreement wider than ±3% (Shorter et al. 2025, VERIFIED). Clean Bowled's self-published radar log (n=21, mean absolute error 2.5 km/h) is the only other honest page in the market (ResearchCricketApps). v6 ships speed only with an interval and a method line, and refuses otherwise (spec 11.3).
2. **No phone biomechanics app publishes validation of its own numbers, and several sell what we refuse.** Pitchwolf, Yorker (Ferguson) and DineticQ PaceFlow sell injury-risk ratings or action-legality checks from phone video; WillowAI promises an elbow check (ResearchCricketApps, ResearchUserNeeds). Cric 360 and FastBowlingLab win trust with "every number names its view" and "missing means missing". Our observability model is a stronger version of that idea, but v5 hides it. v6 makes the view-aware capture card and the refusal-with-fix pattern the first thing users see (spec 8.4, 9).
3. **The view needed for the body is bad for the ball, and the reverse.** Side-on at 1080p the ball moves 58 to 116 px per frame; behind the bowler it is 4 to 6 px wide at the batter's end (ResearchCVFeatures). The honest best setup is a role split: one phone side-on at 120 to 240 fps for the body, one behind the stumps at 60 fps for the ball. For ball speed, position error dominates once fps is 120 or more. Maiden AI's patent US 11,615,540 B2 claims single-camera 3D tracks fitted through the projection. v6 uses an anchor method (pose release plus a user-confirmed bounce tap) instead (spec 11.3).
4. **Markerless accuracy is modest, and no single-phone system is validated for fast bowling.** OpenCap with three 240 Hz iPads on bowlers: mean RMSE 17.6°, knee 7.9°, elbow 22.7°, shoulder 17.6 to 28.9°, trunk flexion at release biased by -18°, and only 217 of 473 trials usable (Abraham, Feros and Fox 2025, VERIFIED). Single-camera pitching validation gives RMSE 4.4° to 20.8° (pitchAI, PMID 36409062). v6 replaces fitted constants with these literature floors (spec 11.1).
5. **Our own validation was circular and our real-video intervals were deflated.** Stage 4 constants 0.604 and 1.450 equal the benchmark's own noise ratios, the 0.35 real-video scale came from model precision, release is the same 8° arm crossing in the generator and the detector, and pelvis-to-thorax lag coverage is 57.1% behind a 97.1% pooled headline (ScienceAudit N4, N9, N19). v6 adds an independent benchmark and reports per-metric tables (spec 11.6).
6. **The best-supported speed determinants are run-up speed, a straighter front knee at release, and centre-of-mass deceleration over the delivery stride** (evidence A, Bhandurge 2024 review, VERIFIED). Stride length is unrelated to speed in 6 of 7 studies. Shoulder counter-rotation and mixed action show no prospective link to lumbar bone stress injury (Alway 2021, VERIFIED). Much of the "elite male" norm base is one n=20 cohort (ResearchBowlingScience).
7. **Workload limits in v5 misquoted ECB and CA, and ACWR is contested.** ECB 2025 regulations and CA 2026 guidelines use spell and day caps, rest days and weekly bands, not ACWR; under-bowling also carries risk (ResearchBowlingScience; ScienceAudit N2). Daily streaks would contradict "at most 4 bowling days in 7" (ResearchUserNeeds). v6 rewrites the rules from the primary tables and drops streaks (spec 11.4).
8. **Capture and setup failures cause more abandonment than analysis quality.** Users report "you need a pretty perfect set up", stumps "a few inches out", no stumps or tripods, junior pitch lengths and slow-motion files that fail to import (ResearchUserNeeds, ResearchCricketApps). The real-video audit confirms it on our own pipeline: events were correct on 6 of 16 public clips, slow-motion files were refused because the capture fps was unknown, the wrong person or only a fragment was tracked on 3, and two-wicket calibration worked on 1 of 19 (section 9). v6 adds a capture check, a calibration overlay the user confirms, junior pitch presets, PTS timebase handling, and tracking and fps-inference fixes (spec 7.10, 11.1; rows Q16 to Q22).
9. **The coaching platforms that pull ahead do four things: hands-free capture, comparison that lines itself up, a loop rather than a report, and honesty about capture** (ResearchCoachingPlatforms). Nobody time-warps two clips between detected events; OnForm documents the drift problem. Users punish uncorrectable AI, hidden history and dead apps (Coach's Eye). v6 builds event time-warp compare, delay mode, event review with recompute, full export and soft delete (spec 7.5, 7.10, 8.5, 7.12).
10. **The v5 audits found honesty and integrity defects that a rebuild must design out.** The UI shows a wrong kinogram label, "0 cm" release spread with no interval, and "On track" on a 4° to 37° range (U1, U2, U4); every recompute deletes coach notes; `fuse-dual` accepts the same clip twice and narrows intervals; CORS is open to any page (F-01, F-03, F-28). The app also "looks like a well-meaning internal research tool" (UXAudit section 6). v6 rebuilds the frontend on a new design system and hardens the server (spec 6, 10, 13).

---

## 2. Consolidated feature matrix

One table, deduplicated across the six research reports and the four audits. Row ids group features by area: BL ball, RP release profile, C capture, M body metrics, W workbench and review, K compare and progress, P coaching, WL workload, E engagement, S sharing, export and privacy, Q measurement quality and science infrastructure. The prefixes avoid the audit ids used inside cells (ScienceAudit B, N and L items; discrepancy rows R1 to R18; ServerAudit F-items; UXAudit U and A items). "RV F1" to "RV F14" are the RealVideoAudit failure modes in section 9.

Column key:
- **One phone:** yes, partial or no, followed by the view and fps needed.
- **Guardrail:** ok; ok with interval (must carry an interval or a suppression); refuse.
- **v5:** have, partial or missing, with the audit id when the audit found a defect.
- **v6 plan:** build, improve, refuse, or defer with the reason.
- **Spec:** section of `docs/studio_v6_product_spec.md`. A dash means the item is not in the v6 spec.

| # | Feature | What it does | Seen in | Evidence and accuracy | One phone (view, fps) | Guardrail | v5 | v6 plan | Spec |
|---|---|---|---|---|---|---|---|---|---|
| BL1 | Release speed and average speed with intervals | Release speed (drag-corrected) and plain average speed from release to bounce, each with a 95% interval and a one-line method | Fulltrack, YORKER AI, Matcha, Ludimos, Clean Bowled, CricMotion, Pitchwolf; TrackMan, Rapsodo | Fulltrack +0.72 to 0.77 m/s vs radar, ICC 0.87 to 0.90, LoA outside ±3% (Shorter 2025, VERIFIED). Clean Bowled MAE 2.5 km/h, n=21, self-reported. Monte Carlo σ 7.2 / 4.9 / 4.1 km/h at 60 / 120 / 240 fps with frame-quantised events; naive distance over time reads about 5% low (ResearchCVFeatures, CONFIRMED by simulation) | partial: behind or front-on, 60 fps or more, calibrated | ok with interval | partial: side-on wrist-ROI estimator, 115 fps or more, no drag term (N25) | build: anchor method, refuse when σ > 8 km/h | 10.1, 11.3, 8.4 |
| BL2 | Manual two-frame speed | User marks release and arrival frames | Bowling speed Meter, Speed Gun For Cricket, BowloMeter, Tennis Radar | No validation; reviews report 219 mph and 594 mph readings and non-repeatable results | yes, any view with a known distance | ok with interval (±1 frame) | missing | improve: the bounce tap in BL1 is the guarded version; uncalibrated timing is refused | 11.3 |
| BL3 | Radar entry and a published speed validation log | Log a radar reading against a ball; publish bias, MAE, SD, n and speed range against radar | FastBowlingLab Train tab, Pocket Radar, Stalker, OnForm Sport-Radar; Clean Bowled field log | Pocket Radar ±1 mph (vendor). Radar behind the stumps reads 1.7 ± 0.8 m/s high vs mocap (Smith and Burke 2024, as cited in Shorter 2025). "What is the known accuracy of the app?" is the most-asked question | yes (manual entry) | supports guardrails | missing | defer: needs a radar reference session; the Honesty page reserves the slot | 7.12 |
| BL4 | Pitch map, line and length zones | Bounce points on a to-scale pitch; zone per ball | Fulltrack, Ludimos, Matcha, YORKER AI, CricMotion, Clean Bowled, NV Play, PitchVision, Hawk-Eye | Fulltrack line SEM 0.05 m, length SEM 0.47 m, ICC > 0.96 vs 3D capture, 836 deliveries (PubMed 39081093). Along-pitch resolution 12.4 cm/px at good length, 1080p, camera 1.7 m high (ResearchCVFeatures) | yes: behind the stumps, 60 fps, calibrated | ok with interval (zone only when the whole interval sits in one zone; handedness respected) | missing (v5 doc called ball flight out of scope) | build: user-confirmed bounce tap cast onto the ground plane | 10.1, 11.3, 7.3, 6.4 |
| BL5 | Target-zone hits and zone consistency | Share of balls landing in a target zone; "six in the zone" challenges | Ludimos Legend Skills and "92% in zone", Fulltrack bowling games | Hit rates yorker 24.8%, stock 46.4%, bouncer 98.7% (Manawadu 2022, VERIFIED). Accuracy metrics have poor test-retest reliability (Feros 2018, PARTIAL) | yes, if BL4 exists | ok with interval (binomial) | missing | defer: needs many tapped bounces per session and a reliability caveat | - |
| BL6 | Beehive (arrival at the stumps) | Where the ball crosses the stumps plane | Hawk-Eye, NV Play, Matcha | No phone validation; far-end depth error and batter occlusion | partial | ok with interval | missing | defer: far-end depth is poorly determined from one phone | - |
| BL7 | 3D trajectory replay | Rotatable fitted ball path | YORKER AI, Fulltrack, myBall | No validation; "pretty, easy to overtrust" (ResearchCricketApps); method claimed in US 11,615,540 B2 | partial | refuse (as a measured path) | missing | refuse: never draw a fitted 3D flight as measured | 8.2, 11.3 |
| BL8 | Swing (degrees) | Lateral air movement before the bounce | Hawk-Eye, CricViz, Fulltrack, YORKER AI, Matcha | No phone validation; CricViz Test averages near 1°, which is about 30 cm over 18 m | partial | ok with interval, only after a validation gate | missing | defer: suppressed until validated | 11.3 |
| BL9 | Seam deviation, spin rate, seam orientation | Post-bounce direction change; revolutions; seam position | Hawk-Eye, CricViz; smart balls (SportCor, Kookaburra, Arc, myBall, Fuss); Rapsodo, TrackMan | Needs sub-degree 3D or a sensor; myBall speed 19/23 within ±6 km/h, rpm unvalidated | no | refuse from video | missing | refuse from phone video; smart-ball import not planned | - |
| BL10 | Ball release angle (vertical) | Angle of the ball path at release | TrackMan, Rapsodo; Manawadu 2022 | Yorker 1.9 ± 1.8°, stock 5.3 ± 1.4°, bouncer 13.0 ± 2.7° (n=21 county, VERIFIED) | partial: side-on, 240 fps, ball visible | ok with interval | missing | defer: needs ball detection in 3 to 6 post-release frames | - |
| BL11 | Outcome models and umpiring verdicts | Expected wickets and runs; Threat, Control, Variation 0 to 100; LBW, no-ball and height-wide calls | CricViz, YORKER AI, Fulltrack DRS, StanceBeam, Hawk-Eye | Model descriptions only; need outcome databases or multi-camera triangulation | no | refuse | missing | refuse: show positions with intervals only | 2, 11.3 |
| RP1 | Bowling-hand height at release | Wrist height above the ground plane, also as % of height | TrackMan RelHeight, Rapsodo, Savant, CricViz, YORKER AI, Cric 360 | Ball release height M 112.8 ± 4.1% of stature (Felton 2018, VERIFIED) is a ball norm, not a wrist norm (N14) | yes: side-on calibrated | ok with interval | partial: wrist compared with ball norms (N14) | improve: relabelled, no ball norm attached | 11.1, 11.2 |
| RP2 | Release side | Lateral offset of the release point from the middle-stump line | TrackMan RelSide, Rapsodo, Savant, CricViz, NV Play over/around | No phone validation | yes: behind, calibrated | ok with interval | partial: only implicit in the release tunnel x values | build `release_side_m` | 11.2 |
| RP3 | Release extension | Distance from the front heel to the wrist at release | TrackMan, Rapsodo, Savant, ProPlayAI; Uplift wrist vs lead toe; javelin distance to foul line | No phone validation | yes: side-on calibrated | ok with interval | partial: depends on pose-model depth (N15) | improve: ground-plane heel cast | 11.1, 11.2 |
| RP4 | Arm angle at release | Angle between horizontal and the shoulder-to-wrist line at release | Savant and Statcast `arm_angle`; Uplift arm slot (measured from vertical, the opposite convention) | About 75% of MLB pitchers stay within 3° year to year (MLB 2024, VERIFIED) | yes: behind or front-on only; not side-on | ok with interval; not an elbow angle | missing (no `arm_angle` in the repo, LIKELY) | build with the Statcast convention printed; slot classes deferred | 11.2 |
| RP5 | Release-point cloud | Per-ball release positions with per-point and session 95% ellipses | CricViz, TrackMan, Rapsodo, FlightScope, Baseball Prospectus | No study links release-point dispersion to accuracy; no norms (ResearchBowlingScience section 8, OPEN) | yes: behind or side-on, calibrated | ok with interval (2D factor 2.4477) | partial: release tunnel uses 1.96 (N30), pools sessions (N3), shows "0 cm" (U2) | improve: one session and one camera | 7.3, 10.3, 11.5 |
| RP6 | Release differential by delivery type | Release-point difference between stock and variation balls ("disguise") | Baseball Prospectus | Concept only | yes, with tags | ok with interval, needs N balls per type | missing | defer: v6 adds delivery-type tags, the metric is not in the spec | 8.4 |
| C1 | Capture check before analysis | Framing, fps, blur, light, level and calibration checks with a grade and a fix per failure | NV Play Setup Assistant, Advanced Impactor markers, OnForm framing tips and shutter controls, V1 capture guides, GolfFix guide | "Inaccurate data is often due to setup issues" (Fulltrack FAQ, secondary). Sportsbox: bad framing is the top cause of failed analysis. Users: "too dark to see anything" | yes | supports guardrails | partial: CameraAngleCoach and Stage 0 blur audit; level gauge shows green with no sensor (U19) | build `CaptureCheck` | 7.10, 10.1 |
| C2 | Calibration overlay with user correction | Show fitted stumps and creases; user confirms or taps 4 or more points | Fulltrack complaint "AI pitch a few inches out"; PocketDRS tap fallback (8 stump corners plus pitch length) | PocketDRS refuses physically impossible views (VERIFIED) | yes | supports guardrails | partial: 4-click MCC and auto two-wicket calibration; recalibration unlocks metrics with the wrong K (N1) | build the calibration step | 7.10 |
| C3 | Learned pitch and stump keypoint detector | 14 to 18 keypoints for PnP with focal length | tanzzy45 cricket branch; three CC BY 4.0 Roboflow sets | Median reprojection 0.3 to 0.6% of pitch height on broadcast (VERIFIED); no nets or phone data | yes | ok | partial: classical `auto_detect_two_wickets` | defer: needs 300 to 500 labelled nets frames and a repo licence decision (Ultralytics is AGPL) | - |
| C4 | Junior pitch lengths and calibration without stumps | Pitch length as an explicit input with presets; cones or tape at measured distances | User requests (17 yd for U10 and U11; 20 m and 14.9 m local pitches; "two chairs and phone stand on a box") | BowloMeter gave 115 km/h at 20.9 m and 74 km/h at 14.9 m for the same ball (review) | yes; partial without stumps | ok with interval | missing | build: 16 to 22 yard presets from the profile or upload form; no-stumps guidance in the film guide | 7.10, 11.1, 10.1 |
| C5 | Film guide with "what each setup unlocks" | Setup diagrams, checklist, and the consequence of each shortfall | Mustard ("one view gives about half of the key variables"), CricMotion film guides, OnForm length table | Capture requirements stated as consequences (ResearchCoachingPlatforms) | yes | supports guardrails | partial: diagrams render at 4 to 5 px (U18) | build | 7.10, 10.1 |
| C6 | Live framing assistant, never live angles | On-device pose for framing, subject size and real fps; joint angles and speeds are never shown live | MediaPipe Pose Landmarker; FastBowlingLab evidence (bowler at 54% of frame height detected on 99% of frames); fitness form apps show live angles | MoveNet Lightning 34 fps and BlazePose (MediaPipe runtime) 32 fps on a Pixel 5 browser (VERIFIED). iOS Safari caps `getUserMedia` at 60 fps (PARTIAL). BlazePose knee static RMSE 15.5° | yes, 30 to 60 fps, framing only | ok for framing; refuse live angles and speeds | missing (no browser pose model, CONFIRMED) | build, lazy-loaded; live angles refused | 7.10 |
| C7 | Hands-free net capture | Continuous recording with ball marks, a Standby, Ready, Captured light and a chime | Uplift Auto-Capture, OnForm Auto-Detect and One-Tap, V1 voice start, YORKER AI, Fulltrack | Vendor docs only | yes | ok | partial: NetSessionClipper scans uploaded long files | build hands-free recording with marks; one-tap buffer and voice labels deferred (browser speech support varies) | 7.10, 10.3 |
| C8 | Delay mode | Live feed shown N seconds late, optional quad view | Siliconcoach, Kinovea, Dartfish time-shift, BaM Video Delay, PlaySight | Vendor docs | yes | ok | missing (CONFIRMED) | build: 5, 10, 15, 30 s, memory capped | 7.10 |
| C9 | Auto-clip a long net video | Cut one clip per ball and batch-analyse | Fulltrack, Ludimos, YORKER AI, Clean Bowled, Matcha, NV Play; SwingVision dead-time removal | Not published; video ball counting has no published validation (ResearchBowlingScience, OPEN) | yes, fixed phone | ok | partial: motion-energy clipper at about 6 fps, no person or ball cue | improve: hardened scan, real jobs, batch | 7.10 |
| C10 | Clipper v2: pose-based detection and bowler grouping | Two-pass detector on the delivery-stride signature; group balls by bowler | FastBowlingLab heuristic; DeepSportradar bowl-release data (CC BY-NC-ND); YORKER AI and Fulltrack auto-tagging | Practitioner evidence only (PARTIAL). OSNet re-ID; same-kit players are hard; embeddings of minors are personal data | yes | ok, with privacy limits | missing (manual `retrack-bowler`) | defer: needs labelled sessions and privacy design; v6 assigns a bowler per upload | 7.10 |
| C11 | Wearable delivery counting | IMU or watch detects deliveries | Catapult, Yorker on Apple Watch | Catapult MCC 0.945, sensitivity and specificity 96.3/98.3% in training (Jowitt 2020, VERIFIED) | partial (watch) | ok | missing | defer: no wearable integration; counts come from clips | 7.3 |
| C12 | Two-phone role split | Side-on body phone plus behind-the-stumps ball phone, synced and fused | Ludimos multi-phone, FastBowlingLab 4 views, OnForm Multi-Cam, Uplift 2 iPhones | 1 ms sync error is 3 to 3.5 cm at the wrist near release; a clap 15 m from one phone biases sync by 44 ms; OpenCap with 2 iPhones rotational MAE about 4.5° (non-cricket, PARTIAL) | no (two phones) | ok with interval | partial: dual sync fusion with optimistic flags, no sync gate (N12), uncorrected audio term (LIKELY) | improve: roles explained, guards, pessimistic flags, sync-quality gate; two-way chirp sync deferred | 7.10, 10.2, 11.1 |
| C13 | Slow-motion import with true timing | Per-frame timestamps, VFR detection, rotation metadata | Sportsbox complaints about rejected 120 fps iPhone files | Phone video is usually VFR (ScienceAudit N23, LIKELY) | yes | ok | partial: cadence and pulldown dedup, no PTS (B2, N23) | build | 11.1, 7.10 |
| C14 | Unusable-clip handling | Raw video plus why it failed and how to refilm; no body or metrics | FastBowlingLab credit refund; Ochy silent upload failures (complaint) | UX: McGrath sample shows a full body after "Couldn't analyse" (U3) | n/a | supports guardrails | partial (U3) | build | 8.1, 9 |
| M1 | Front knee at landing and release; back knee at back-foot landing | Sagittal knee angles at the key events | All phone biomechanics apps; Worthington 2013 | OpenCap knee RMSE 7.9° (3 iPads). Elite M front knee 164.1 ± 6.1° at FFC, 167.3 ± 18.8° at release; back knee 149.4 ± 11.1° (VERIFIED) | yes: side-on, 120 fps or more | ok with interval | have | improve: literature floor, verdict rule, corrected norm (R4) | 11.1, 11.5, 8.6 |
| M2 | Front-knee change, landing to release | Knee at release minus knee at landing; "straightened", "bent" or "held" | Pitchwolf, Uplift knee-collapse flag, OBP, javelin supporting-knee angle | Portus classes flip near the 10° cut (VERIFIED) | yes: side-on | ok with interval | partial | build `front_knee_change_ffc_br_deg`, no Portus names | 11.2 |
| M3 | Trunk forward flexion | Trunk angle to vertical, sagittal; change landing to release | Pitchwolf (fixed 40° target), Cric 360, FastBowlingLab, Uplift, OBP, javelin | OpenCap trunk flexion at release biased -18°. Upper-trunk flexion change 31.0 ± 8.3° (Worthington) | yes: side-on (proxy for the inter-segment angle) | ok with interval | have; norm 33 ± 7.5 is wrong (R5) | improve: floor and corrected norm | 11.1, 11.5 |
| M4 | Trunk side lean | Lateral trunk inclination at release | FastBowlingLab, Pitchwolf Injury Scan, Uplift, OBP | pitchAI best RMSE 4.37° (baseball). OpenCap over-estimates lateral flexion; RMSE 9.1° (Abraham 2025) | partial: behind or front-on | ok with interval; never presented as lumbar side bend | partial: pitch-frame angle, 48.6% coverage with a 10° heading error (N16, B13) | improve: pelvis-relative angle, or the honest name "trunk side lean" with heading error | 11.1 |
| M5 | Separation, counter-rotation and segment alignment | Shoulder minus pelvis alignment; shoulder alignment change BFC to FFC; pelvis and shoulder alignment and pelvic drop | Quintic WCCC, Cric 360, DineticQ, Uplift angle-to-target, OBP, ProPlayAI | Weakest markerless axis (Hawk-Eye and Theia, PMID 41294254). SCR vs speed r = 0.009. Elite SCR 40 to 43° (ECB), 36.4° (CA M); no prospective LBSI link (Alway 2021). 2D projection error even in labs | partial: behind or overhead; poor side-on | ok with interval; descriptive only | have; SCR norm 22 ± 10 unsourced (R7) | improve: suppress side-on, norms 36 to 43°, no injury link, low grades from one view | 8.6, 11.5 |
| M6 | Action type | Side-on, semi-open, front-on, mixed | Cric 360, DineticQ | Three incompatible schemes; synthetic class agreement 54.5% (N7) | proxy | ok with interval; descriptive | partial: class ignores intervals (N7) | improve: shown only when the SCR interval sits on one side; scheme printed | 11.5 |
| M7 | Delivery stride length and foot alignment | Ankle-to-ankle distance at landing (% of height); stride direction and crossover | Pitchwolf, Cric 360, FastBowlingLab, Uplift, Mustard, OBP `stride_angle`, Biometrek | Most robust markerless metric: pitchAI RMSE 5.75% of height; Hawk-Eye and Theia CCC > 0.85. Null for speed in 6 of 7 studies. v5 "train tracks 5 to 25 cm" thresholds have no source (R14) | yes: side-on calibrated (length); behind (alignment) | ok with interval | partial: depends on pose-model depth (N15); unsourced corridor thresholds | improve: ground-plane feet; thresholds deleted, value only | 11.1, 11.5 |
| M8 | Front-foot crease margin | Heel distance behind the popping crease at landing, in cm | PitchVision crease sensor, NV Play, StanceBeam LineBeam, Hawk-Eye; javelin distance to foul line | No phone validation published; Law 7 geometry correct in code (ScienceAudit) | yes: side-on at the crease, 60 fps or more, calibrated | ok with interval; no no-ball verdict | partial: depends on pose-model depth; benchmark covers a constant (N15) | improve: ground-plane heel | 7.3, 11.1 |
| M9 | Front-leg plant angle | Leg tilt to vertical at landing | Felton 2018, Alway 2021, King 2016 | COM-to-ankle M -33.8 ± 3.2°; hip-to-ankle 39 ± 3° (n=50). v5 range "28 to 38°" unsourced (R10, L21) | yes: side-on | ok with interval | partial: wrong range and definition | improve: Alway definition and norm | 11.5 |
| M10 | Run-up speed | Mean horizontal centre-of-mass speed over the last two strides | Pitchwolf, Matcha, Cric 360 Pro, Catapult; javelin approach velocity | Elite M 5.79 ± 0.58 m/s, F 5.31 ± 0.46 at BFC (VERIFIED). Side-on error about 0.3 m/s; behind 0.6 to 1 m/s (ResearchCVFeatures). Wrong K gave -2.17 m/s bias graded "high" (N1) | partial: side-on calibrated, static or verified pan | ok with interval | partial (N1; female norm off by about 1 SD, R3) | improve: two whole strides, K gate, corrected norms | 11.2, 11.1 |
| M11 | Centre-of-mass braking over the delivery stride | Horizontal COM speed lost from landing to release | Research (ΔV_COM); javelin CM velocity at release | Strongest single predictor in faster groups, 43.1% of variance (Ferdinands 2010, PARTIAL); equals braking impulse while one foot is down | partial: side-on calibrated | ok with interval; labelled momentum change, never force | have; called "impulse" in docs (R6) | improve: labels and units | 11.1, 11.5 |
| M12 | Bound height, contact times, run-up rhythm | Gather jump height, ground contact durations, stride cadence | Pitchwolf, Cric 360, FastBowlingLab, VERT | Bull 2026 links the bound to plant mechanics (VERIFIED), no norm table extracted (OPEN); contact times need 120 fps or more | yes: side-on, calibrated, high fps | ok with interval | partial (COM sink only) | defer: no sourced reference and no v6 spec entry | - |
| M13 | Head position and lead (non-bowling) arm | Head lateral offset and tilt at release; front-arm elevation and pull-down | CricMotion, Cric 360, Mustard, javelin head path; OBP glove arm | No cricket test (OPEN). v5 head bands cited Glazier 2010, which is about the crunch factor (L23); lead-arm bands unsourced (L25); demo pull-down 2440°/s implausible | yes | ok with interval | have, with "Stacked Balance" and "Controlled Front Arm" badges (N6) | improve: "Measured, no validated reference", badges removed unless sourced | 11.5 |
| M14 | Hand speed about the shoulder | Angular speed of the shoulder-to-hand chord | Pitchwolf, FastBowlingLab proxy, Cric 360 Pro, ProPlayAI, PULSE | pitchAI arm speed RMSE 3.62 m/s; blur limits wrist speed below 1/240 s shutter | partial: 120 fps or more side-on | ok with interval; suppressed below 90 fps | partial: "wrist whip" duplicates the arm lever (N10) | improve: renamed, duplicate lag dropped | 11.1 |
| M15 | Kinematic sequence | Order and lags of peak pelvis, trunk, arm angular speed; speed-up ratios | Uplift, ProPlayAI, OBP, K-Vest, 4D Motion | No published fast-bowling lag norms (OPEN). Synthetic pelvis-to-thorax coverage 57.1%, RMSE 88 ms (N5) | partial: 240 fps | ok with interval; "order not resolvable" when intervals overlap; never scored | partial: verdict on point estimates, hand-built demo, projected angular speeds (N5, N10) | improve: true 3D angular velocities, interval-gated verdict | 8.6, 11.1, 11.5 |
| M16 | Phase durations | Back-foot to front-foot and front-foot to release times | World Athletics javelin reports, Uplift, Mustard tempo | M 191.9 ± 31.3 and 103.3 ± 11.2 ms (VERIFIED). One frame at 30 fps is 31% of FFC to release | yes: 120 fps or more for verdicts | ok with interval | partial: tempo-ratio SDs invented, 108 ms label (R8, R9, N27) | improve | 11.2, 8.6 |
| M17 | Skeleton overlay | Pose drawn on every frame | FastBowlingLab, Pitchwolf, CricMotion, Cric 360, OnForm, CoachNow | No app has cricket validation | yes | ok, low-confidence joints faded | have | improve: dashed or faded low-confidence joints | 8.2 |
| M18 | Plausibility gates and movement flags | Reject impossible ranges and failed tracking; threshold flags with "cannot compute" | Uplift Pose QA and Biomech QA; Uplift 12 pitching flags with -1 for unknown | Users ask for it ("150 degrees of pelvic turn", Sportsbox review) | n/a | supports guardrails; flags ok with interval | partial: per-metric suppression | improve: `CaptureCheck`, suppression and one verdict function; a named range table and flags are not in the spec | 10.1, 11.5 |
| M19 | Bowling-arm elbow angle | Elbow angle number on the bowling arm | FastBowlingLab "visible elbow opening", Cric 360 (163.6°), Matcha "elbow bent", WillowAI | OpenCap elbow RMSE 22.7° with three iPads; ICC needs accredited 3D lab testing | no | refuse | partial: the angle tool printed a 3D bowling-elbow number with an interval (UXAudit section 8) | refuse: no number at the bowling elbow; permanent legality row | 8.2, 8.4 |
| M20 | Rear-hip flexion and lumbopelvic angles | Alway 2021 prospective LBSI predictors | Alway 2021 | Need 3D spine and pelvis markers; group difference about 4°, inside monocular error | no | refuse as risk; proxy descriptive only | partial: ISB proxy with wrong N_eff maths (N11) | improve ISB maths; no risk framing | 11.1 |
| M21 | Force, load and arm-stress estimates | Peak GRF, loading rate, "impact force", elbow torque, momentum and energy flow | OBP, PULSE, ProPlayAI, Nextiles, Reboot | IMU plus ML GRF MAPE 22 to 34% (VERIFIED abstract). IMU arm stress not valid (PMIDs 34339317, 42453592) | no | refuse | missing | refuse | 2 |
| W1 | Playback, event navigation and loops | Frame step, J/K/L, rates down to 0.1x; `[` `]` to events, Alt+1 to 5, I/O loop, time origin, wheel step, Alt+drag scrub | Kinovea, OnForm, Sportscode, Contemplas, Dartfish, SwingVision | Vendor docs | n/a | ok | partial: basics exist; global key handlers hijack buttons (U16); only `time_rel_ffc_ms` for time origin | build one scoped keymap with the new keys | 8.5 |
| W2 | Telestration with readable chips, plus a magnifier | Line, angle, ruler in metres, plumb, spotlight, text, magnifier | OnForm, Kinovea, Dartfish | Vendor docs | n/a | ok with interval for 3D angles | have; labels collide (U7); no magnifier (CONFIRMED) | improve: one solid chip per drawing with collision avoidance; build the magnifier | 8.2, 8.5 |
| W3 | Drawings anchored to joints | Drawings follow joints across frames | Dartfish tracked drawings, Kinovea tracked angles, Spiideo spotlight, Veo circle | No competitor anchors drawings to pose joints for cricket | n/a | ok | partial: ruler stores `snap_joints` | build for every tool | 8.2 |
| W4 | Trails | Wrist, head and COM paths | OnForm golf overlays, V1 hand trace, DeepSwing phase-coloured trail | Real clips draw noise as confident loops (U4) | yes | ok, faded by joint σ | partial (U4) | improve: fade and hide above a σ threshold | 8.2 |
| W5 | Stabilised view and pan-compensated strobe | Re-centre on a tracked point; strobe on one background | Kinovea 2025.1, Dartfish StroMotion and SimulCam, Quintic overlays | Pan gate is close to vacuous (N8) | yes, with a verified pan | ok | partial: `stage6_stroboscopic`, pan tracker | improve the pan gate; a stabilised-view toggle is not in the spec | 11.1 |
| W6 | Key-position strip and kinogram | Tiles at each event cropped to the bowler; eight-frame grid with ±1 frame per cell and PNG export | Quintic storyboard, FastBowlingLab key moments, Mustard key frames, GolfFix steps, CricMotion phases, Kinovea kinogram | Vendor docs | yes | ok | partial: release label on the wrong frame (U1); bowler fills 5% of a tile (U38) | build: key events never moved | 8.4 |
| W7 | Review and correct detected events | App proposes each event; Enter accepts, arrows nudge, recompute, edit logged | Contemplas guided event workflow; SwingVision complaints about uncorrectable AI | Users forgive errors they can fix (ResearchCoachingPlatforms) | n/a | supports guardrails | partial: recompute endpoint without validation (F-09) | build | 8.5, 10.3 |
| W8 | Every number links to its moment and explains itself | Tap a metric to seek video and 3D to its frame; popover and dictionary with definition, sign convention per arm, views, interval method, reference with n | Veo Analytics 2, TrackMan shot map, Arccos replay; Runeasi panels, Sportsbox tracker docs, Uplift metric pages | Sportsbox complaint: "doesn't tell you at what point" | n/a | supports guardrails | partial: body map to video; no dictionary | build `moment_frame` and the metric dictionary | 10.1, 8.4, 7.12, 10.3 |
| W9 | Voice-over lessons | Record the stage canvas plus microphone into a saved video | OnForm (with transcripts), Dartfish Analysis Recorder, CoachNow, Siliconcoach, Coach's Eye | Coaches' favourite channel ("My students absolutely love the voice over analysis") | n/a | ok | missing (audio-only notes, no canvas capture, CONFIRMED) | build WebM lessons; transcripts deferred (need a speech-to-text model) | 8.4, 10.3 |
| W10 | Notes pinned to frames | Text and voice notes at frames and events | Kinovea key images, Dartfish comments on events | Vendor docs | n/a | ok | partial: every recompute deletes notes (F-01) | improve: notes survive recompute | 8.4, 10.2 |
| W11 | 3D viewer | Body and pitch from named virtual cameras, uncertainty glyphs, optional skinned body | Sportsbox 3D (six angles); MHR and Anny (Apache-2.0) meshes | Figure fills 15% of the pane; Arm preset sits inside the body (U39). SMPL licence forbids distribution in any form (VERIFIED); a mesh implies precision | n/a | ok | partial: stylised rig, σ spheres | improve: procedural studio mannequin, auto-framing, tweens; licensed mesh deferred | 8.3 |
| W12 | Telemetry charts with σ bands | Angle channels with bands, event lines and playhead | Sportsbox trackers, ProPlayAI sequence chart | v5 draws `kin_series` without per-frame bands (ScienceAudit) | n/a | ok with interval | partial | build | 8.6 |
| W13 | Grounded coach copilot | Plain-language answers with numbers filled from measured metrics; optional VLM clip-quality answers | FastBowlingLab "Pacey", Pitchwolf "Ask Wolf", CricMotion "Coach Arjun", Yorker.live, SwingVision, Veo | VLMs hallucinate motion (MotionHalluc, MoHallBench, PARTIAL); CricRAG 67% to 94% with retrieval (VERIFIED abstract) | n/a | ok only with claim-bound numbers | partial: verifier exists; ignored the pain clause (U35) | improve: `{{metric:key}}` placeholders, answers each clause; VLM clip QA deferred (cost and privacy) | 9, 11.5 |
| K1 | Event-synced side by side | Sync on landing or release; linked speed; mixed fps | Kinovea time origin, OnForm Link | OnForm admits clips "won't stay perfectly in step" | n/a | ok | partial: FFC sync; legend ignores the sync event (U14) | improve | 7.5 |
| K2 | Piecewise event time-warp | Map clip B to clip A between shared events, with a visible badge | Nobody (gap) | ResearchCoachingPlatforms found no product doing it | n/a | ok, warping always shown | missing | build | 7.5 |
| K3 | Overlay, mirror and dual 3D ghost | Blend B over A with auto-align; mirror only for opposite arms; A solid and B wireframe with difference heat beyond noise | OnForm overlay and Flip, Kinovea superposition, Dartfish SimulCam, Sportsbox 2D and 3D compare | Mirror kept for right vs right pairs (U14); ghost nearly invisible (U13) | n/a | ok with interval | partial | build | 7.5, 8.3 |
| K4 | Real-change test | "Changed" only when the difference exceeds combined uncertainty | Not seen: FastBowlingLab, Pitchwolf and CricMotion retest without a test | Helske et al. 2020 on the cliff effect (VERIFIED) | n/a | ok with interval | missing | build `ChangeBadge` | 9, 10.2 |
| K5 | Personal baseline | This ball against the bowler's last N same-view balls | Cric 360 "Better than your usual?", Yorker v3.0.0 "vs last and average"; Whoop and Strava patterns | UXAudit names it the core missing retention view | n/a | ok with interval | missing | build | 8.4, 7.1, 10.3 |
| K6 | Progress trend with eligibility | Per-ball dots, session means, baseline band; shown once enough balls exist | SwingVision Swing Score after 300 shots, Runeasi Trend Report | Users accept imperfection when relative change is consistent (Fulltrack 4 star review) | n/a | ok with interval | partial: ProgressView is dead code (UXAudit section 2); oldest-60 truncation (F-17) | build | 7.6, 10.2 |
| K7 | Personal bests | Best measured value with its interval | FastBowlingLab "Bests", Strava PRs | Strava PR disputes from noisy data; CA flags faster juniors as more vulnerable to LBSI | n/a | ok with interval (non-overlapping) | missing | build only where more is better; see the conflict note in section 4.3 | 7.6 |
| K8 | Real-player ghosts and pro libraries | Compare against named pros | V1 Golf models, OnForm reference content, str8bat pro benchmark | Licensing risk; invites copying rather than individual fit | n/a | refuse (real players) | partial: synthetic samples named after real players (U3); archetype envelopes labelled "peer-reviewed" (N18) | refuse real players; archetypes relabelled "illustrative reference models" | 2, 7.5, 11.5 |
| K9 | Multi-trial overlay | Overlay N balls at one event to judge consistency | Quintic WCCC (six deliveries) | Vendor docs | yes, fixed camera | ok with SD and interval | missing | defer: session small multiples cover consistency; N-ball video overlay not in the spec | 7.3 |
| K10 | Within-spell drift | Per-ball trend of release height, arm angle, speed, knee | KinaTrax in-game questions, softball Rapsodo study (PMID 38149321) | Technique and speed are generally maintained over 5 to 12 overs (Maunder 2017, PARTIAL). v5 z-test with n=4 gives 20.9% false positives when ball-to-ball SD is twice the noise (N13) | yes, per ball | ok with interval; "drift", never "fatigue" or a warning | partial: pools bowlers, cameras and sessions (N3) | improve: one session, one camera, random effects | 7.3, 11.5 |
| K11 | Session consistency panel | Release cloud, pitch map, speed strip and crease margins for one session | CricViz release clouds, Biometrek play cards | Vendor docs | n/a | ok with interval | missing | build | 7.3, 10.3 |
| K12 | Squad grid | One card per bowler with week load, focus and real-change trend arrows | Driveline Launchpad and TRAQ team view | Vendor docs | n/a | ok, arrows only for real changes | missing | build | 7.9 |
| P1 | One focus tied to a measured metric | One thing to work on, linked to a frame, with one drill and a retest date | CricMotion, Pitchwolf top 3, Cric 360, HackMotion, Arccos | Community coaches restrict players to "1-2 points of focus" (Tissera 2024, VERIFIED). No cricket study isolates augmented feedback (PLoS One 2022, PARTIAL) | n/a | ok only when the interval clears a sourced threshold | partial: per-ball and hub copy contradict each other (U12) | build | 2, 7.7, 11.5 |
| P2 | Drill library | Drill cards with schematic, steps, cues and an exit criterion | Pitchwolf, CA Coach, PaceLab, Sportsbox assessments | SCR-reducing coaching has small effects; no drill shows fewer LBSIs (ResearchBowlingScience section 14) | n/a | ok; no injury claims | partial | build `drills_library` | 7.7, 10.3 |
| P3 | Practice, drill, retest loop | Drill until an exit criterion, then retest in the same view against the baseline | HackMotion Guided Practice, Mustard My Plan, Tempo faded cues, TrackMan Combine | "Five successful reps in a row" exit (HackMotion, VERIFIED). Faded feedback is a general motor-learning principle with no cricket trial (OPEN) | n/a | ok with interval | partial | build the loop and retest; faded feedback and a fixed test protocol deferred (no cricket evidence; not in the spec) | 7.7 |
| P4 | Weekly plan and coach assignments | Planned bowling days and drills inside the age band; coach assigns a focus or drill | WHOOP and Oura weekly guidance; Pitchwolf plans; Sportsbox watchlists; FastBowlingLab and PaceLab multi-week plans | Users value "when to train and when to rest" (WHOOP review). Multi-week plans have no outcome data | n/a | ok | missing | build the weekly plan and assignments; multi-week periodised plans deferred | 7.7, 7.9, 10.3 |
| P5 | Human coach marketplace | Paid expert review inside the app | FastBowlingLab coach listings, PaceLab Snapshot, PaceFlow | Commercial tooling | n/a | n/a | missing | refuse for a non-commercial app; offer export and share to a coach instead | 7.11 |
| P6 | Status ramp and reference bands | Strong, On track, Watch, Focus, plus "Too uncertain to call" and "Measured, no validated reference"; interval bar against a definition-matched band with source and n | PaceFlow, CricMotion, Pitchwolf traffic lights; DeepSwing pass bands, Uplift normative tables, ProPlayAI range bars | Colour alone fails WCAG 1.4.1 (VERIFIED). Uplift lists n per level and how levels were assigned (VERIFIED) | n/a | ok with interval | partial: "On track" is the default label without a reference (N6); cohort percentile from point values (N24) | improve: colour plus icon plus word; `IntervalBar` and `ReferenceBand` | 6.1, 6.4, 9, 10.1 |
| P7 | Plain language with a research view | Cricket words by default; acronyms, keys and citations on a toggle | ProPlayAI knowledge-level filter | Jargon is a named complaint (UXAudit section 6.9; ResearchUserNeeds row 58) | n/a | ok | missing | build | 2, 7.12 |
| WL1 | Age-group guidance from ECB 2025 and CA 2026 | Spell and day caps, days per week, rest rules, with source and date | Yorker U17/U19 limits, FastBowlingLab workload card | Primary tables in section 5.4 (VERIFIED). v5 showed invented weekly caps and a wrong U17 day cap (N2, R1) | yes | ok | partial (wrong numbers, N2) | improve: rules rewritten | 7.8, 11.4 |
| WL2 | Weekly band, rest days, growth spurt, ramp, under-bowling | ECB minimum and maximum weekly overs; rest days by overs; band below during a growth spurt; neutral note below the band | ECB Recreational Cricket Safety Guidelines | "too few overs per month, causes a reduction in bone strength" (ECB, VERIFIED). Low career workload raises bone stress risk (Orchard 2015, PARTIAL) | yes | ok; never "safe zones"; under-bowling in a neutral tone | missing | build | 11.4 |
| WL3 | Ball count from clips | Pre-fill the week's count from analysed sessions with confirm and undo | Catapult and watch counters (wearable equivalents) | Video counting unvalidated (OPEN) | yes | ok | partial | build | 7.3, 7.8 |
| WL4 | Pain prompt | "Pain when bowling" stops performance nudges and shows the referral text | CA guidance wording | CA: "stop bowling and see a sports doctor or physiotherapist" (VERIFIED) | n/a | ok (non-medical referral) | partial: disclaimer text only | build | 7.8, 11.4 |
| WL5 | ACWR, secondary and caveated | Acute to chronic ratio after 28 days, with critiques | PULSE, pitch-ai.app | Contested: coupling artefacts (Lolli 2019), conceptual problems (Impellizzeri 2020); pooled RR 2.45, I² 77% (PARTIAL) | n/a | ok only as secondary; no sweet-spot labels | partial: cold-start spikes (U33), future-data initialisation (N26), Gabbett range attributed to Hulin (L9) | improve | 11.4 |
| WL6 | Personal maximum workload | A personal daily ceiling from a stress model | PULSE | Built on an arm-stress model that failed validation | n/a | refuse | missing | refuse; adults get counts and research anchors, no invented caps | 11.4 |
| WL7 | Self-report (RPE, soreness) | Optional effort and lower-back soreness | PULSE arm-health survey, pitch-ai.app check-ins | v5 server stores RPE 6 when none was given (U10) | n/a | ok, nullable | partial (U10) | improve: NULL end to end | 7.8, 11.4 |
| WL8 | Calendar of bowling and rest days | Month heatmap with shapes and text | WHOOP user request | Colour alone is not enough (WCAG) | n/a | ok | missing | build | 7.8 |
| E1 | Daily streaks and pace leaderboards | Reward consecutive days; public speed rankings ("130 club") | Duolingo; Pitchwolf streaks and clubs; NZC Youth Fast Bowling Challenge via Yorker; Ludimos; DeepSwing widgets | Contradicts ECB "4 days in 7" and CA "1 day of bowling before a rest day"; ICO Children's Code standard 5 (VERIFIED); CA: taller and faster juniors are more vulnerable to LBSI (VERIFIED) | n/a | refuse (streaks; public boards for juniors) | none | refuse; celebrate rest days kept and plan adherence; adult opt-in boards not in the spec | 2, 7.8 |
| E2 | Season recap from process stats | Sessions filmed, balls analysed, rest days kept, drills logged | Strava Year in Sport | Users cancel when it is missing (Strava review) | n/a | ok | missing | build | 7.6 |
| E3 | Skill badges and notifications | Badges for tool skills; reminders | Duolingo, Strava | Users call reminders "pushy" and "threatening" (reviews) | n/a | ok if neutral | none | defer: local studio has no push; badges not in the spec | - |
| E4 | Scouting profiles and referral credits | Public showcase pages; invite rewards | Ludimos Showcase, Matcha resume | Junior privacy concerns | n/a | refuse | none | refuse | 12 |
| S1 | No account, no caps, no ads, works on Android through the web | First analysis without sign-up or limits, on any phone browser | Clean Bowled ("no account system"); Fulltrack complaints (36% of 1 to 2 star reviews about login, OTP, phone or country; "Ball tracking is not currently available on Android devices") | ResearchUserNeeds keyword count, n=308; South Asian users are mostly on Android | yes | ok | have (local studio); partial on phones (U20 to U23) | keep; improve the phone shell and sticky player | 2, 5, 8.1 |
| S2 | Data export and soft delete | CSV and JSON per ball and session with intervals and provenance; one-click export of everything; Recently deleted for 30 days | Matcha CSV, KinaTrax C3D and CSV, Uplift webhooks, Kinovea CSV; Coach's Eye retirement; OnForm Recently Deleted | Elite analysts fear black boxes and lock-in (ResearchUserNeeds P5); Coach's Eye left users working through clips one at a time (PARTIAL) | n/a | ok with interval | partial: per-ball export works; CSV formula injection (F-23); no soft delete | improve export; build soft delete and the bowler zip | 7.11, 7.12, 10.2, 10.3 |
| S3 | Printable report | Light A4 page with intervals, moments, focus, notes | FastBowlingLab PDF, Runeasi 3-page report, Ochy PDF and HTML | Vendor docs | n/a | ok with interval | partial: card print; "interval shown on rail" printed when none exists (U15) | build | 7.11 |
| S4 | Share card, story and reel | 1080x1350 and 1080x1920 images with ranges inside the crop-safe area; server-rendered MP4 with numbers burned in | Strava cards, SwingVision reels, YORKER AI films, Stalker overlays, Clean Bowled trails | Vendor docs | n/a | ok with interval | partial: title cut mid-word (U15); reel opened after an await and popup-blocked (U9) | build cards; improve the reel with a download toast | 7.11 |
| S5 | Expiring view-only share link | Opens without an account | OnForm, CoachNow, Dartfish SmartLinks, Biometrek private pages | "I'm never sure I my coach has received my video" (CoachNow review) | n/a | ok; watch receipts off by default | missing | build (7 days by default) | 7.11, 10.3 |
| S6 | Junior privacy on shares | Names hidden by default; face blur option | ECB photography guidance ("picture and name should not appear together", PARTIAL); ICO Children's Code | ResearchUserNeeds decision 11 | n/a | ok | missing | build hidden names; face blur deferred (not in the spec) | 7.11, 12 |
| S7 | Local first and locked down | No third-party requests; token and host checks | Clean Bowled on-device praise | CORS `*` with no auth lets any page read pain logs and delete balls (F-28) | n/a | ok | partial (F-28) | improve | 12, 13.2 |
| S8 | Localisation | Hindi, Hinglish, Urdu and more | FastBowlingLab (English, Hindi, Hinglish), Yorker.live (8 languages), CricMotion | "There is not any language change option i cant understand it" (Play review) | n/a | ok | missing | defer: not in the v6 spec; English first | - |
| S9 | Accessibility, outdoor theme and spoken results | Shape plus text plus colour, 44 px targets, 12 px minimum, contrast, high-contrast Outdoor theme, units toggle; metrics read aloud between balls | WCAG 2.2; Fulltrack large-font support; Sportsbox read-aloud; Fulltrack user asks for speed callouts | v5: `#8f8f8f` text 198 times, 56 of 82 mobile targets under 32 px (A4, U21) | n/a | ok | partial | build accessibility and the Outdoor theme; spoken results deferred (not in the spec) | 6, 7.12, 12 |
| Q1 | View-aware measurement panel | For the declared view: what is measured, what is suppressed, and what refilming unlocks | Cric 360 ("missing means missing"), FastBowlingLab ("every number names the single view it came from") | Users accept "not measured" when the app still gives value (ResearchUserNeeds section 6) | n/a | supports guardrails | partial: observability computed but not surfaced | build: "This view measures N of M" | 8.4, 10.1 |
| Q2 | Range or refusal on every number | No bare numbers and no "N/A"; refusal says why and how to fix | Positive: Clean Bowled caveats. Negative: Fulltrack "N/A" with no reason | Numeric ranges cost little trust; verbal hedging costs more (van der Bles 2020, VERIFIED) | n/a | core guardrail | partial: "0 cm" with no interval (U2); schema does not enforce intervals (N29) | build `MetricValue`, `Refusal`, schema validator | 9, 11.1 |
| Q3 | Verdicts only when the interval clears a sourced threshold | One verdict function for every status | None in the market | Cliff effect from hard thresholds (Helske 2020, VERIFIED) | n/a | core guardrail | partial: point-estimate verdicts (N5 to N7) | build `verdict()` | 9, 11.5 |
| Q4 | Literature accuracy floors | Replace fitted constants with published accuracy floors in quadrature | ScienceAudit fix 2 | Knee 7.9°, trunk and shoulder 17.6 to 28.9°, trunk flexion bias -18° (Abraham 2025); stride 5.75% of height (pitchAI) | n/a | core guardrail | missing: 0.604, 1.450, 0.35 and τ 80 ms fitted to the benchmark (N4) | build | 11.1 |
| Q5 | Real reference data | Phone video against radar, measured crease targets, trunk IMU, ideally mocap | ScienceAudit fix 1; ResearchCVFeatures validation kit; PocketDRS scoreboard | No single-phone validation for any fast-bowling metric exists (OPEN in three reports) | n/a | supports guardrails | missing | defer: needs a lab or radar session; v6 states that synthetic coverage is not real-video accuracy | 11.6, 7.12 |
| Q6 | Independent synthetic benchmark | Truth from generator parameters, pose-like errors, varied release angles, a second raised arm | ScienceAudit fix 5; ResearchCVFeatures synthetic renders | v5 truth is the extractor on clean joints (N19); stress case removed (N20) | n/a | supports guardrails | partial: only analytic vector tests are non-circular | build `run_independent_benchmark.py` | 11.6 |
| Q7 | Focal-length consistency gate | Metric unlocks need calibrated and pose-model focal lengths within 10% | ScienceAudit fix 8 | Wrong K: run-up -2.17 m/s, stride -18.2 points of stature, 0% coverage, graded "high" (N1) | n/a | supports guardrails | partial: flag only | build | 11.1, 10.1 |
| Q8 | Physical release event | Ball-hand separation when the ball is visible near the hand | Lab definition: ball more than 20 mm from the wrist midpoint (Alway 2021, Worthington 2013) | Arm-angle release errs by +5.2 to -9.0 ms when the true release arm angle varies (N9) | partial: side-on, 120 fps or more, ball visible | ok with interval | partial: release is the 8° arm crossing (N9) | build, with a widened σ when the ball is not seen | 11.1 |
| Q9 | Ground-plane foot localisation | Cast 2D heel and toe onto the pitch plane | ScienceAudit fix 3 | Removes pose-model depth from the metrics coaches use most (N15) | yes: calibrated | supports guardrails | missing | build | 11.1 |
| Q10 | Literature registry | One source of reference bands with DOI, definition, cohort, mean, SD and a verified flag | ScienceAudit fix 11; ResearchBowlingScience section 16 | 18 repo-versus-source discrepancies (R1 to R18); misattributions of Glazier 2010, Phillips 2012, Alway 2019 (N17) | n/a | supports guardrails | missing | build `ReferenceBand` and `metrics_dictionary` | 10.1, 11.5 |
| Q11 | Anatomical segment kinematics | True 3D angular velocities; trunk relative to pelvis | ScienceAudit fix 10 | Projected yaw rates misread with 40° lateral and 45° forward trunk flexion (N10) | n/a | supports guardrails | partial | build | 11.1 |
| Q12 | Multi-view triangulation | Triangulate 2D keypoints from two calibrated phones with a sync gate | ScienceAudit fix 14; Pose2Sim; OpenCap | Pose2Sim 3.0 to 4.1° (PARTIAL); OpenCap on bowlers mean 17.6° (VERIFIED) | no (two phones) | ok with interval | partial: fusion of two 3D estimates (N12) | improve flags and gates; full triangulation with bundle adjustment deferred | 11.1 |
| Q13 | Precision ensemble reported separately | Model repeatability shown as precision, not accuracy | ScienceAudit fix 15 | Three correlated runs of one network graded "high" (N22) | n/a | supports guardrails | partial | improve: `model_repeatability` label; a larger ensemble deferred | 11.1 |
| Q14 | Learned models: second pose model and event spotter | NLF plus SAM 3D Body disagreement, GEM-X evaluation; event probability curves with ms intervals | ResearchCVFeatures; AdaSpot (MIT), E2E-Spot (BSD) | SAM 3D Body EMDB MPJPE 61.7 vs 68.4 mm for NLF, 83.8% preference win (VERIFIED); NLF self-uncertainty 1.2 to 8 times off the real spread (EXP-007). FootNet foot-strike RMSE 5 ms in running (PARTIAL); no public cricket event dataset (OPEN) | yes | ok with interval | missing (second model); partial (heuristic events with hand-set σ, B7) | defer: GPU memory, integration and 500 or more labelled balls; v6 adds user event review (W7) | 8.5 |
| Q15 | Server integrity | Notes survive recompute; persisted jobs with real progress; fusion guards; ingest contract | ServerAudit top 10 | F-01, F-03 to F-07, F-11 to F-13 (CONFIRMED or LIKELY) | n/a | supports guardrails | missing | build | 10.2, 13.2, 14 |
| Q16 | Bowler selection and tracking | IoU-plus-appearance tracking with gap bridging; stitch fragments of the same person; select the bowler from image-space evidence normalised by box height; refuse when the track covers under about 90% of the back-foot to follow-through window or the bowler is under about 120 px; anchor tap as a hard constraint; left/right consistency | RealVideoAudit fix 1; Studio `retrack` and CLI `--anchor-xy` | Wrong person or fragment on 3 of 16 real clips; FIDEL reported a wrong-arm, follow-through metric as "high"; far people win the v5 score through depth noise (a fielder 22 m away scored 13.62 against 13.07 for Steyn); the anchor fixed 1 of 3; left/right swaps on 4 or more clips (RV F2, F10, F11, F12) | yes | supports guardrails | partial: greedy pelvis tracker, one track kept, gaps interpolated silently | build (PipeTracking) | - |
| Q17 | Capture-fps inference from content | Estimate the capture rate from arm angular speed per container frame or from back-foot to release duration against Felton priors; propose 60, 120, 240, 480 or 960 and ask the user to confirm; read QuickTime and Android tags in the CLI too; widen or suppress time-derived metrics on a guessed or unverified fps | RealVideoAudit fix 2; Studio-only metadata probe | 13 of 19 clips misstate the capture rate. Supplying the right fps turned 5 of 5 time-base refusals into complete balls with release correct; release correct rose from 3 to 8 of 11. A typed fps gave velocities "high" observability that scale 1:1 with the guess (RV F1) | yes, any view | ok with interval (fps uncertainty propagated) | partial: `--capture-fps` flag only; no content inference | build (later robustness agent) | 7.10, 11.1 |
| Q18 | Duplicated-frame removal and time-base flags | Drop irregular held frames whatever the cadence, keeping source frame indices; never let an fps override clear the unreliable flag while the held ratio is high; flag "edited" only on a held ratio of 8% or more or a run of 4 or more on the bowler region | RealVideoAudit fixes 2 and 8 | RABADA kept 31.5% duplicates and LA_side 74%; the override hid RABADA's duplicates; dedup plus the right fps made LA_side complete with all events correct by eye; single short stills falsely flagged 3 good clips (RV F4, F9) | yes | supports guardrails | partial: regular pulldown dedup works (CONFIRMED) | build; owner not yet named | 11.1 |
| Q19 | Foot contact from 2D image evidence | Back-foot and front-foot landing from 2D foot-keypoint vertical velocity plus a stationarity test, with search windows scaled to the estimated tempo | RealVideoAudit fix 3 | With release correct, back-foot landing was still wrong on 5 of 8 and front-foot landing on 3 of 8 fps-fixed balls; v5 uses world-Y of the pose ankle under estimated gravity and fixed 210 and 360 ms windows (RV F3) | yes, 120 fps or more preferred | ok with interval | partial: 3D heuristic | build (later robustness agent) | 11.1 |
| Q20 | Any-colour stump and crease calibration, and view-class sign | Detect stumps by shape (thin vertical triplets in any colour) and creases by white lines; single-frame FOV and gravity or a 4-corner tap as fallbacks; mark metric-scale quantities unmeasurable on unknown telephoto; take the stride-axis sign from the back-foot to front-foot displacement | RealVideoAudit fix 4; complements C2 and C3 | Two-wicket calibration worked on 1 of 19 clips (yellow-only HSV threshold); the 55° fallback is 3 to 10 times off for broadcast and 2x or 3x phone lenses; view class wrong on 4 of 18, two of them 180° flips (RV F5, F6) | yes | supports guardrails | partial: yellow-stump two-wicket solve, 55° self-calibration | build any-colour stump calibration (later robustness agent); view-class sign fix owner not yet named | 7.10, 11.1 |
| Q21 | Plausibility and physical-bound gates | Never report a value sitting on a physical bound as a measurement (show "at least 168°" or suppress); stature-relative checks such as release height below 1.0 times stature; block limiters and drills when an anchor event is borderline or the time base is unreliable | RealVideoAudit fix 5; extends M18 | Front knee reported as exactly 180.0° on BUMRAH and BHUVI (a debias step pins any knee within about 12° of straight); RABADA release height 1.52 m for a 1.91 m bowler; a front-knee limiter and drill issued on a 31.5%-duplicate time base (RV F7) | n/a | supports guardrails | partial: intervals clamped, not suppressed, at the bound | build (later robustness agent) | 9, 11.1 |
| Q22 | Cause-specific failure messages | Name the real cause and its fix: "Looks like slow motion: what fps was it filmed at?", "We lost the bowler at 3.9 s: tap the bowler", "Bowler is too small: move closer", "This file repeats frames: export the original" | RealVideoAudit fix 6 | 8 of 9 refusals plus FIDEL carried copy that blamed the camera or the clip when the cause was slow motion, a lost bowler or a tiny bowler (RV F8) | n/a | supports guardrails | partial: generic incomplete-action copy | build (later robustness agent) | 8.1, 9 |
| Q23 | Real-world regression harness | Local clips kept out of git; nightly event error, refusal rate, wrong-person rate and the share of metrics reported on refused or borderline events | RealVideoAudit fix 7 | `tests/` replays only 4 cached good fixtures, so none of the real-video failures can show up in CI; the audit's 19 clips with ground truth are a seed set | n/a | supports guardrails | missing | build (PipeTracking) | 14 |
| Q24 | One analysis path for CLI and Studio | Route the CLI through the Studio analysis function, including v5 metrics; keep a warm model | RealVideoAudit fix 8 | The CLI computed no v5 metrics on all 38 runs; runtime 65 to 129 s per clip (median 79 s), dominated by fixed cost (RV F13, F14) | n/a | ok | partial (diverged) | open: owner not yet named (`cli.py` belongs to SrvAHardening in this wave) | - |

Row count: 129 (120 from the research reports and the three code audits, plus 9 added from the real-video audit: Q16 to Q24).

### 2.1 Coverage of every top-N list

Each top-ranked recommendation in each report maps to at least one matrix row.

**ResearchCricketApps top 15:** 1 speed with interval and field log: BL1, BL3. 2 auto-clipped library with filters: C9 (library filters in spec 7.2). 3 setup assistant and calibration correction: C1, C2. 4 front-foot crease margin: M8. 5 release-point cloud: RP5. 6 view-aware panel: Q1. 7 front-leg brace and back-leg collapse with intervals: M1, M2. 8 retest with a real-change test: K4, P3. 9 own baseline: K5. 10 workload log with ECB and CA limits, auto count, junior pitch lengths: WL1, WL2, WL3, C4. 11 one focus, one drill: P1, P2. 12 storyboard and stabilised strobe: W6, W5. 13 multi-trial overlay and spell consistency: K9, K10, K11. 14 exports with provenance: S2, S3, S4. 15 line, length and pitch map from a second phone: BL4, C12.

**ResearchThrowingSports top 12:** 1 release profile with scatter: RP1, RP2, RP3, RP5. 2 arm angle: RP4. 3 event timeline and phase durations: M16, W7. 4 run-up speed and COM braking: M10, M11. 5 front-knee action: M2. 6 within-spell drift: K10. 7 automated QA and plausibility gates: M18, C1. 8 stride length and foot alignment: M7. 9 pelvis and shoulder alignment, separation: M5. 10 kinematic sequence with ratios and lags: M15. 11 trunk lateral and forward tilt: M3, M4. 12 delivery-type release differential: RP6.

**ResearchCoachingPlatforms top 15:** 1 hands-free capture with status light and chime: C7. 2 delay mode: C8. 3 event-synced compare with time-warp: K1, K2. 4 overlay and mirror: K3. 5 drawings anchored to joints: W3, W2. 6 event navigation and loop keys: W1. 7 voice-over lessons with transcript: W9. 8 every metric links to its moment: W8. 9 review and correct events: W7. 10 key-position strip and kinogram: W6. 11 practice, drill, retest loop: P3. 12 filming coach on the live preview: C1, C5, C6. 13 trend view with eligibility and noise bands: K6. 14 full export and soft delete: S2. 15 share links with privacy defaults: S5, S6.

**ResearchCVFeatures top 12:** 1 calibration v2 and tap wizard: C2, C3. 2 ball flight stage: BL1, BL4, BL8, and section 6. 3 validation harness: Q5, Q6. 4 live capture assistant: C6. 5 auto-clipper v2 and bowler grouping: C9, C10. 6 event spotter v2: Q14, W7. 7 two-phone role split and chirp sync: C12. 8 cross-model pose ensemble: Q14. 9 ball consistency analytics: RP5, K11, BL5. 10 run-up approach speed: M10. 11 licence-clean realistic body: W11. 12 VLM clip QA and claim-bound text: W13.

**ResearchUserNeeds top 15:** 1 no account, Android through the web: S1. 2 pre-flight capture coach: C1, C4, C5. 3 range or explained refusal on every number: Q2. 4 pace only when timebase and calibration pass: BL1, C13. 5 one thing to work on: P1. 6 self-vs-self compare and a check-up protocol: K5, K1, P3. 7 junior workload layer: WL1, WL2, WL4. 8 engagement rewards planned load, not volume: E1, E2, P4. 9 coach loop: S5, W9, P4. 10 kind legality refusal: M19. 11 child-safe privacy: S6, S7. 12 cricket language first, localisation: P7, S8. 13 data is the user's: S2. 14 shareable reel and card, season recap: S4, E2. 15 accessible and nets-proof: S9.

**ScienceAudit top 15 science fixes:** 1 real reference data: Q5. 2 empirically calibrated intervals: Q4. 3 ground-plane feet: Q9. 4 physical release: Q8. 5 non-circular benchmark: Q6. 6 workload engine: WL1, WL2. 7 decisions on intervals: Q3, P6. 8 focal-length gate: Q7. 9 spell analytics scope: K10. 10 anatomical segment kinematics: Q11, M4. 11 literature registry: Q10. 12 release height from hand or ball: RP1. 13 PTS timebase: C13. 14 multi-view triangulation: Q12. 15 honest precision and drag-corrected ball speed: Q13, BL1.

**ResearchBowlingScience discrepancy rows R1 to R18:** R1 and R2: WL1, WL2. R3: M10. R4: M1. R5: M3. R6: M11. R7: M5. R8 and R9: M16. R10: M9. R11 and R12: deleted as unsourced (spec 11.5). R13: K10 and section 7. R14: M7. R15: M6. R16: K8. R17 and R18: correct in the repo, no change.

**RealVideoAudit recommended fixes (section 9 below):** 1 bowler selection and tracking: Q16. 2 time base known, not assumed: Q17, Q18, C13. 3 foot contact in image space: Q19. 4 calibration beyond yellow stumps and view class: Q20, C2. 5 plausibility and limit gates: Q21, M18. 6 honest failure messages: Q22, Q2. 7 real-world regression set: Q23, Q5. 8 small fixes (edited-time-base rule, CLI path): Q18, Q24.

---

## 3. Gap analysis against the best competitors

The competitors named here are the strongest in each slice according to the reports: Fulltrack AI for phone ball tracking, Cric 360 and FastBowlingLab for phone biomechanics, OnForm and Kinovea for coach video tools, Uplift for documented markerless capture, and Hawk-Eye and CricViz at the elite end.

### 3.1 Where we lead

| Area | Our position | Best competitor | Evidence |
|---|---|---|---|
| Honesty of numbers | Every metric carries an interval or a suppression with a reason; v6 adds literature floors and a verdict rule | Cric 360 and FastBowlingLab suppress by view but show bare numbers; no competitor shows intervals | ResearchCricketApps headline 4; ResearchThrowingSports headline 4 ("our guardrail stance is stricter than any product I reviewed") |
| Refusals that teach | Permanent ICC refusal with explanation; no injury ratings; no composites | Pitchwolf, Yorker (Ferguson), PaceFlow, WillowAI sell injury or legality outputs | ResearchCricketApps section (d); ResearchUserNeeds section 12 |
| Calibrated 3D body metrics | Pitch-calibrated 3D pose with K, observability by view, dual-phone fusion | FastBowlingLab and Cric 360 work in 2D per view; Uplift is 3D but not cricket | ResearchCricketApps product table; ResearchCVFeatures section 5 |
| Crease margin from video | Heel-to-popping-crease distance with an interval (ground-plane cast in v6) | PitchVision needed a crease sensor; almost no phone app offers it | ResearchCricketApps top 15 item 4 |
| Event-synced compare | v6 time-warps between detected events with a visible badge | Nobody; OnForm documents the drift | ResearchCoachingPlatforms short version item 2 |
| Free, local, no caps | No account, no delivery caps, export always | Fulltrack caps (75 a month free; 300 on a paid tier); CricHeroes and Yorker paywalls | ResearchCricketApps pain points section 1; ResearchUserNeeds section 3.3 |
| Workload guidance from primary documents | ECB 2025 and CA 2026 tables with dates, under-bowling and growth-spurt rules | Yorker has U17/U19 limits; FastBowlingLab shows 7 days against a usual week | ResearchCricketApps row 75; ResearchBowlingScience section 7a |

### 3.2 Where we lag

| Area | Gap | Who does it | v6 response | Still open after v6 |
|---|---|---|---|---|
| Ball flight | No pitch map, line, length or behind-view speed in v5 | Fulltrack, Ludimos, Matcha, YORKER AI, Clean Bowled | Anchor method with user-confirmed bounce (BL1, BL4) | Automatic ball detection, swing, beehive (BL6, BL8) |
| Published validation | No real-video validation of any metric | Fulltrack (peer-reviewed speed and line/length); Clean Bowled (self-published radar log); Uplift and OnForm publish comparison documents | Honest labels: synthetic coverage is not accuracy; Honesty page slot | A radar and reference session (Q5, BL3) |
| Hands-free capture | Clipper needs an uploaded long file | Uplift Auto-Capture, OnForm Auto-Detect, YORKER AI | Hands-free recording with marks and a status light (C7) | Pose-based detector and voice labels (C10, C7) |
| Look and feel | "Internal research tool"; generic type; debug-looking 3D; identical thumbnails | Sportsbox avatar, Whoop and Strava hero numbers (UXAudit section 6) | Floodlight design system, studio mannequin, release-frame thumbnails (spec 6, 8.3, 7.2) | Licensed skinned mesh (W11) |
| Mobile | Desktop layout stacked; small targets; player scrolls away | OnForm iOS, SwingVision | Phone shell, sticky player, 44 px targets (spec 5, 8.1) | Native slow-motion capture stays in the camera app (iOS Safari 60 fps cap) |
| Coach workflow | No share links, no voice-over lessons, no assignments | OnForm, CoachNow, Sportsbox 3D Pro | Share links, WebM lessons, squad and assignments (S5, W9, P4, K12) | Transcripts, read receipts (W9) |
| Bowler identity | Manual bowler per clip | YORKER AI and Fulltrack auto-tag bowlers | Bowler per upload | Re-ID grouping with privacy limits (C10) |
| Language | English only | FastBowlingLab (Hindi, Hinglish), Yorker.live (8 languages) | none | Localisation (S8) |
| Data integrity | Recompute deletes notes; same-clip fusion; open CORS | (baseline expectation, not a competitor feature) | Safe upserts, guards, token and host checks (Q15, S7) | none planned |
| Real-world robustness | On 16 real clips, events were correct on 6; wrong person on 3; slow-motion files refused | (no competitor publishes real-clip robustness) | Tracking, fps inference, 2D foot contact, any-colour calibration, plausibility gates and cause-specific messages (Q16 to Q22) | Real-video accuracy against a reference (Q5) |

### 3.3 What we deliberately refuse

| Refused feature | Who offers it | Why we refuse | Source |
|---|---|---|---|
| Elbow legality checks or an elbow-extension number | DineticQ PaceFlow, WillowAI, Matcha "elbow bent", open-source MediaPipe projects | ICC needs accredited lab 3D at 250 Hz or more; OpenCap elbow RMSE 22.7° | AGENTS.md; ResearchBowlingScience row 57 |
| Injury-risk ratings or traffic lights from video | Pitchwolf Injury Scan ("risk score 32"), Yorker (Ferguson), DineticQ, Ochy, Uplift marketing | No validated individual model; prospective predictors need 3D spine markers | ResearchBowlingScience section 5c |
| 0 to 100 action, efficiency or zone composites | FastBowlingLab (68/100), Pitchwolf zones, PaceFlow, Mustard Efficiency Score, Launchpad | No validation; cannot carry one honest interval | ResearchCricketApps row 69; ResearchThrowingSports row 56 |
| Arm stress, GRF or impact force from video or one IMU | PULSE, ProPlayAI, OBP, Nextiles | IMU arm stress not valid; GRF MAPE 22 to 34% | ResearchThrowingSports section 5; ResearchBowlingScience row 53 |
| Expected wickets, threat ratings, LBW or no-ball verdicts | CricViz, YORKER AI, Fulltrack DRS | Need outcome databases or multi-camera triangulation; verdicts are not measurements | ResearchCricketApps broadcast table |
| Seam and spin from phone video | Smart balls only | Seam not resolvable at phone resolution and fps | ResearchCricketApps row 12 |
| Fitted 3D ball flight drawn as measured | YORKER AI, Fulltrack | Overtrust risk and the US 11,615,540 B2 method | ResearchCVFeatures section 1 |
| Real-player ghosts | V1 Golf model library | Licensing; invites copying | ResearchCoachingPlatforms row 45 |
| Daily streaks and junior pace leaderboards | Duolingo, Pitchwolf, NZC challenge | Contradict ECB and CA rest rules and the ICO Children's Code | ResearchUserNeeds section 8 |
| Personal maximum workload | PULSE | Prescription from an arm-stress model that failed validation | ResearchThrowingSports section 5 |

### 3.4 What the audits say we must fix first

The audits list defects rather than features. v6 maps each top list onto spec sections.

| Audit list | Items | Where v6 handles them |
|---|---|---|
| UXAudit top 20 | 1 fixed workbench shell; 2 honesty defects (U1 to U4); 3 mobile-first capture to review; 4 3D art direction; 5 personal baseline; 6 unified practice logic; 7 telestration readability; 8 shared menu and dialog primitives; 9 reliable exports; 10 scoped shortcuts; 11 plain language with a research view; 12 workload logger integrity; 13 type and contrast floor; 14 compare correctness; 15 library redesign; 16 performance budget; 17 readable film guidance; 18 real links and route titles; 19 dead code removal and generated types; 20 motion polish | 8.1; 8.4, 9; 5, 8.1, 7.10; 8.3; 8.4, 7.1; 7.7, 11.5; 8.2; 6.4; 7.11; 8.5; 2, 7.12; 7.8, 11.4; 6.2, 12; 7.5; 7.2; 8.3, 12; 7.10; 5, 12; 13.2 wave 3; 6.3 |
| ServerAudit top 10 | 1 safe upserts (F-01); 2 lock down CORS and add a token (F-28); 3 guard `fuse-dual` (F-03); 4 persisted background jobs (F-04, F-05, F-15); 5 strict ingest contract (F-07, F-11 to F-13); 6 persist resolved ingest inputs (F-08, F-16); 7 typed and bounded request models (F-09, F-10, F-21, F-26); 8 transactional bounded storage (F-06, F-14, F-29); 9 cache invalidation and true pagination (F-17, F-18, F-22); 10 immutable seeding and a working fresh clone (F-02, F-20, F-30) | 10.2 and 13.2 (SRV-A); verification in 14 |
| ScienceAudit top 15 | See section 2.1 | 11.1 to 11.6 |

---

## 4. Users and pain points

### 4.1 Personas

From ResearchUserNeeds section 2.1, aligned with spec section 3.

| Persona | Context | Main jobs | Biggest fears | Guardrail tension |
|---|---|---|---|---|
| Junior bowler (10 to 16 in the research; 12 to 18 in the spec) | Under ECB or CA age limits; often self-taught from YouTube; speeds told to children are often wildly wrong | Know my speed, fix wides and no-balls, get picked, stop critics questioning my action | Critics questioning the action; being slow; being dropped | Pace PBs and leaderboards push volume and effort |
| Club or recreational bowler (16 to 40) | Nets once or twice a week, often alone; tennis-ball and gully cricket in South Asia; no academy | Bowl faster without getting hurt; see what is wrong; track a season | Back pain; wasted effort; contradictory advice | Asks whether the action is fair; asks why it hurts |
| Academy or club coach | Many players, little time, mixed skill; video for error correction (community) or questioning (high performance) | Spot the key fault fast, show it, set a drill, check it held | Over-coaching; tech failing mid-session; per-seat pricing | Will over-trust 0 to 100 scores |
| Parent of a junior | Buys and installs, films from the boundary | Know the load is right and coaching is working; share with the coach | Back stress fracture; child fixated on speed; images online; surprise charges | Consent and the ECB name-and-picture rule |
| Elite analyst or S&C coach | Has lab, IMU or radar access | Batch sessions, consistent metrics with stated error, export | Black boxes; lock-in | Will ask for legality and injury ratings; both stay refused |

Moments that matter (ResearchUserNeeds section 2.2): first open to first upload (no account, no ads), capture (tell me before I bowl 30 balls), the "aha" (one cue tied to a frame), the weekly check-in (am I improving, am I bowling too much), sharing with a coach, and the season recap.

### 4.2 Top pain points

All quotes are verbatim from the reports (ResearchUserNeeds section 3 unless marked ResearchCricketApps). Quotes that used a banned word are not included.

| # | Pain point | Quote | Link | v6 response |
|---|---|---|---|---|
| 1 | Accuracy is unknown | "Hi what is the known accuracy of the app? Is there a margin of error or has it been compared to an actual speed gun system." (Speed Gun for Cricket, GB, 5 star) | https://apps.apple.com/gb/app/id1355439659 | BL1, BL3, Q2 |
| 2 | Impossible numbers | "Blowed a spin ball and showed 219.3 mph" (same app, 1 star) | https://apps.apple.com/gb/app/id1355439659 | Physical clamps and refusals (Q2) |
| 3 | Same clip, different result | "When I import a video when I click reach point it tells the speed 127 and when i did it again the same video it said 98.3kph" (BowloMeter, Play IN, 2 star) | https://play.google.com/store/apps/details?id=com.sanaullahamirbm.bowlometer_measurebowlingspeed | Deterministic analysis, method line (BL1) |
| 4 | "N/A" with no reason | "post processing ball speed showing as N/A and mandatory features being removed… Just what are we paying £16.99 a month for?" (Fulltrack, GB, 1 star) | https://apps.apple.com/gb/app/id1568524044 | Refusal with reason and fix (Q2) |
| 5 | Setup is fragile | "you need a pretty perfect set up or it struggles to detect it accurately. Sometimes can be a real faf to try and set up." (Fulltrack, GB, 4 star) | https://apps.apple.com/gb/app/id1568524044 | C1, C5 |
| 6 | Calibration is wrong and uncorrectable | "It can struggle to find the stumps correctly, often laying the ai pitch a few inches out. For £17pm you expect better." (Fulltrack, Play, 3 star) | https://play.google.com/store/apps/details?id=ai.fulltrack | C2 |
| 7 | No stumps or tripod | "I don't have stumps and tripods but I have two chairs and phone stand on a box." (Fulltrack, Play IN, 1 star) | https://play.google.com/store/apps/details?id=ai.fulltrack | C4 |
| 8 | Junior pitch lengths | "if there was a 17 yard option that would be great for under 10 and 11s" (Speed Gun for Cricket, GB, 4 star) | https://apps.apple.com/gb/app/id1355439659 | C4 |
| 9 | Metrics not tied to a moment | "The app likes to tell you what you did wrong but doesn't tell you at what point in your seing it's collecting the data" (Sportsbox, US, 1 star) | https://apps.apple.com/us/app/id1578921026 | W8 |
| 10 | Delivery caps | "for a casual cricket paying 10$ a month is fine but you are limited to 300 deliveries which go by in less than an hour at nets" (Fulltrack, US, ResearchCricketApps) | https://apps.apple.com/us/app/fulltrack-ai/id1568524044 | S1 |
| 11 | History held hostage | "Now I can't even see the videos I made and saved when I had the subscription because I don't currently want to subscribe" (OnForm, US, 1 star) | https://apps.apple.com/us/app/id1490334045 | S2 |
| 12 | Too much advice | "At the cost of sounding rude It's pretty hopeless and mindless to get help from reddit on your bowling action… too many voices and many are just noise" (Reddit) | https://reddit.com/r/Cricket/comments/1rsdu2u/ | P1 |
| 13 | Cues are too abstract | "The Only thing that i didn't understand was this: 'ensure your back only bends forward after your foot has landed' Not able to wrap my head around this sentence" (Reddit) | https://reddit.com/r/Cricket/comments/1wz98c3/ | P7, W8 |
| 14 | The 15° rule confuses people | "That 15° is such a impractical rule to enforce under match conditions… How is an umpire even expected to track this?" (Reddit) | https://reddit.com/r/Cricket/comments/1wwe1na/ | M19 education card |
| 15 | Pain after bowling | "lower back pain after bowling everyday" (Reddit) | https://reddit.com/r/Cricket/comments/12bm2rs/ | WL4 |
| 16 | Personal data and sign-up | "Too much personal data required eg. mobile no, email, photo, whatsapp etc." (Fulltrack, Play, 1 star) | https://play.google.com/store/apps/details?id=ai.fulltrack | S1, S7 |
| 17 | Children's phones | "I don't want in app purchases to be allowed on my phone as my kids use it" (CoachNow, GB, 2 star) | https://apps.apple.com/gb/app/id596598472 | No purchases at all (S1) |
| 18 | Language | "There is not any language change option i cant understand it" (Bowling Speed Test, Play IN, 2 star) | https://play.google.com/store/apps/details?id=com.app.bowlingspeedtest | Deferred (S8) |
| 19 | Praise to keep: auto-clipping | "I love that it captures all my deliveries without me having to record a full hour of footage then scrub through each delivery" (Fulltrack, GB, ResearchCricketApps) | https://apps.apple.com/gb/app/fulltrack-ai/id1568524044?see-all=reviews | C7, C9 |

Rough theme counts (ResearchUserNeeds section 3.6, keyword counts on non-random samples): Fulltrack 1 to 2 star reviews (n=308): login, OTP, phone or country 36%; Android, crash or lag 21%; price or subscription 15%; accuracy or tracking 12%; privacy 4%. Play speed apps 1 to 2 star (n=282): fake, inaccurate, wrong or unrealistic 20%.

### 4.3 Engagement mechanics we adopt or refuse

From ResearchUserNeeds section 8, with the ICO Children's Code standard 5 as the legal frame for juniors (VERIFIED).

| Mechanic | Verdict | Junior-safe design | Spec |
|---|---|---|---|
| Daily streak | Refuse | It contradicts ECB "at most 4 bowling days in 7, one consecutive pair" and CA "1 day of bowling before a rest day" | 2, 7.8 |
| Weekly plan | Adopt | Goals sit inside the age band; reaching the upper bound reads "done for the week"; the app never raises goals by itself | 7.7 |
| Personal bests | Adapt | Research: consistency and process PBs, interval-gated; no pace PB banner for under-16s by default | 7.6 (see conflict below) |
| Badges | Defer | If ever added, only for tool skills ("filmed both views"), never volume | - |
| Challenges | Defer | Opt-in skill challenges counted inside the weekly band | - |
| Leaderboards | Refuse for juniors | Adult opt-in only, never on max pace or ball counts for juniors | 2 |
| Notifications | Defer | Off by default for juniors; neutral copy | - |
| Kudos and social feed | Defer | Coach-to-player reactions only; no public feed for minors | - |
| Season recap | Adopt | Process stats (sessions, rest weeks kept, drills); no child's name by default | 7.6 |
| Retest prompts | Adopt | Aligned to the training cycle, not daily | 7.7 |
| Calendar of load and rest | Adopt | Shapes and text, not colour alone | 7.8 |
| Growth-spurt, return-from-break and pain rules | Adopt | Band drops one age group; ramp after 14 days or more off; pain stops all performance prompts | 11.4 |

**Conflict for the integrator.** ResearchUserNeeds recommends no pace PB banner for under-16s by default (parent or coach can enable it). Spec 7.6 lists ball speed as a personal best without an age condition. The two need reconciling; the research position is the more cautious one.

---

## 5. Science summary

All content in this section is from ResearchBowlingScience unless another report is named.

### 5.1 Ball-speed determinants

| Determinant | Direction | Evidence grade | Key numbers | Caveat |
|---|---|---|---|---|
| Run-up speed (COM velocity at BFC) | + | A | 4-parameter model coefficient 1.529 m/s of ball speed per m/s of run-up; r = 0.616 (Kiely 2021) | An individual optimum exists (simulation) |
| COM deceleration over the delivery stride | + | A | 43.1% of ball-speed variance (n=34) | Same construct as braking impulse |
| Front knee straighter at release | + | A (males) | 0.042 m/s per degree | One female cohort showed the opposite (Felton 2015); others agree with males (Lyons 2023) |
| Upper-trunk flexion, landing to release | + | B | 0.070 m/s per degree | Not related in females (Lyons 2023) |
| Delayed bowling arm at FFC | + | B | 0.028 m/s per degree | Opposite in one female cohort |
| Shoulder angle at release | + | B | 30% of variance (M), 89% (F, n=11) | A consequence of technique, not a cue |
| Hip-shoulder separation | weak +, timing only | C | Later maximum separation r = 0.34; SCR vs speed r = 0.009 | Golf and baseball "X-factor" logic does not transfer |
| Stride length | 0 for speed; - for accuracy | A | Null in 6 of 7 studies | No evidence for over-striding as a speed fix |
| Plant angle and horizontal impulse | + | B | Impulse r = 0.574 with speed; plant angle r = 0.706 with impulse | Same ECB cohort |
| Peak GRF and loading rate | 0 or - | B | Faster bowlers had lower loading rates | No speed-force trade-off is required |
| Strength | small + | C or X | +5% strength: 40.7 to 41.5 m/s in simulation | Technique changed contrary to expectation (Felton 2025) |

### 5.2 Norms with cohort caveats

| Metric | Value | Cohort and source | Caveat |
|---|---|---|---|
| Ball release speed | M 34.9 ± 1.7 m/s; F 27.9 ± 1.4 m/s; juniors (about 14.5 years) 86 to 88 km/h | ECB elite n=20+20 (Felton 2018); juniors n=60 (Schaefer 2020) | Lab criterion; radar preferred in the field |
| Run-up speed | M 5.79 ± 0.58 m/s (Worthington 2013); at BFC M 5.76 ± 0.58, F 5.31 ± 0.46 (Felton 2018) | ECB elite | Repo used 5.83 ± 0.50 and a female 4.81 ± 0.42 (R3). ScienceAudit could not reach the Worthington full text and cites Alway 2021 (same lab) at 6.1 ± 0.5 |
| Front knee at FFC / release | 164.1 ± 6.1° / 167.3 ± 18.8° (range 120 to 186) | ECB elite M | FFC and FFF are different instants (CA uses FFF); Alway 2021 reports 164 ± 23 and 169 ± 23 at release |
| Upper-trunk flexion, FFC to release | 31.0 ± 8.3° | ECB elite M | Inter-segment angle; a phone gives a whole-trunk proxy |
| Shoulder counter-rotation | 40 to 43° (ECB, n=50); 36.4 ± 14.3° (CA M, n=55); 27.5 ± 11.9° (CA F) | Elite | Repo's 22 ± 10 (Portus) is unverified and makes typical elite bowlers look like outliers (R7) |
| Front-leg plant angle | COM-to-ankle M -33.8 ± 3.2°, F -37.4 ± 2.8°; hip-to-ankle 39 ± 3° | Felton 2018; Alway 2021 (n=50) | Two definitions; the repo's 28 to 38° range has no source (R10) |
| Phase durations BFC to FFC / FFC to release | M 191.9 ± 31.3 / 103.3 ± 11.2 ms; F 172.3 ± 27.6 / 127.7 ± 11.0 ms | ECB elite (Felton 2018 per ResearchBowlingScience; ScienceAudit and the spec cite Felton 2019, J Sports Sci 37(6)) | Needs 120 fps or more; tempo-ratio SDs in the repo are invented (R8) |
| Release height | M 112.8 ± 4.1%, F 109.7 ± 3.0% of stature | Ball height (Felton 2018) | Not comparable with wrist height (N14) |
| Delivery stride | M 78.5 ± 7.2%, F 76.3 ± 7.8% of height | Felton 2018 | Unrelated to speed |

Caveats that apply to every norm:
- Worthington 2013a and 2013b, King 2016, Glazier and Worthington 2014 and the Felton 2018 male group share identical demographics (n=20, 20.1 ± 2.6 years, 1.88 ± 0.08 m, 81.5 ± 7.1 kg). Counting them separately overstates the evidence.
- Females differ in phase timing, run-up, trunk use and the knee-speed relationship. Juniors must not be scored against adult elite norms; no junior normative database with SDs by age band was found beyond Schaefer 2020 and Bayne 2016 (OPEN).
- Angle conventions differ: Worthington and Felton use 180° side-on and 270° front-on; CA uses 0° facing down the pitch.
- Lab release is the first frame with ball-to-wrist distance growing by more than 20 mm. A phone can only use "first frame with the ball visibly separated", with a ±1 frame interval.

### 5.3 Markerless accuracy limits

| Study | System | Result | Label |
|---|---|---|---|
| Abraham, Feros and Fox 2025 | OpenCap, three iPads at 240 Hz, on bowlers; Vicon at only 100 Hz as criterion | Mean RMSE 17.61°; knee 7.87°; elbow 22.71°; arm elevation 17.59°; elevation plane 28.92°; shoulder axial 28.54°; trunk flexion at release bias -18.06°; 217 of 473 trials usable | VERIFIED |
| Dobos 2025 (pitchAI) | One phone vs markers, n=10 pitchers | r² 0.69 to 0.98; RMSE 4.37° (trunk lateral tilt) to 20.78°; arm speed 3.62 m/s; stride 5.75% of height | VERIFIED (ResearchThrowingSports) |
| Aguinaldo 2026 | Hawk-Eye and Theia3D | MPJPE 56.6 and 52.0 mm; stride CCC > 0.85; shoulder rotation worst | VERIFIED (ResearchThrowingSports) |
| IMU array (PMC8995020) | IMUs, n=8 bowlers | Trunk lateral flexion LoA ±22.6°; knee LoA -19 to 22° | VERIFIED abstract |
| Single-phone monocular pose for fast bowling | none | Only theses, preprints and GitHub projects | OPEN |

Practical reading: knee angle is the only joint angle with near-acceptable markerless error, and that was with three cameras. Expect worse from one phone. Upper-limb and trunk 3D angles from a phone should be suppressed or shown with wide intervals. The 100 Hz criterion makes the published errors optimistic for fast segments. These limits drive the v6 accuracy floors (spec 11.1 item 1).

### 5.4 Workload guideline tables

Copied from ResearchBowlingScience section 7a. The only changes are typographic: range dashes are written as hyphens and empty cells as "not stated", to meet the project's no-dash rule. All values, labels and URLs are unchanged.

**ECB Fast Bowling Regulations 2025.** Mandatory; recreational; ≤ 19; excludes Academy/EPP players. Count applies to match and near-match intensity. Rest after a spell = the same number of overs bowled from the same end.

| Age (years) | Max overs per spell | Max overs per day |
|---|---|---|
| ≤ 11 | 4 | 8 |
| 12-13 | 5 | 10 |
| 14-15 | 5 | 12 |
| 16-17 | 6 | 15 |
| 18-19 | 7 | 18 |

Source: ECB doc https://resources.ecb.co.uk/ecb/document/2025/05/08/5dae7f2d-3b61-434d-94cd-88bed79e22d7/Fast-Bowling-Regulations-for-players-aged-19-and-below-1.pdf (403 to bots). Content verified via the identical ECB Regulations Feb 2025 text: https://gmcl-static.symphonycommerce.io/uploads/e0453217c4dcce6a769bcb164fd41b5b/Recreational-Cricket-Safety-Regulations-Feb-2025.pdf.

**ECB Recreational Cricket Safety Guidelines (Fast Bowling).**
- Version caveat: the Dec 2025 update URL is https://resources.ecb.co.uk/ecb/document/2025/12/16/28c76edf-7e04-4193-933d-cb2866010440/Recreational-Cricket-Safety-Guidelines-Dec-2025-Update.pdf (403). I verified content from a club-hosted copy in a 2026 folder: https://images.secure-club.com/clubs/2539/docs/2026/Membership/ECB-Policies/ECB-Recreational-Cricket-Safety-Guidelines.pdf. Whether it is the Dec 2025 version is PARTIAL.
- Soft-ball and hard-ball overs both count.
- Growth spurt (> 7 cm/yr) → use the band below.

| Age | Target overs/week (min-max "protective") | Max overs/week (breach) | 0 rest days if | 1 rest day if | 2 rest days if | Week after 'high' load |
|---|---|---|---|---|---|---|
| ≤ 11 | 12-16 | > 22 | < 2 overs | 2-7 | > 7 | 16-22 → next week 8-10 |
| 12-13 | 16-20 | > 26 | < 2 | 2-8 | > 8 | 20-26 → 12-14 |
| 14-15 | 20-24 | > 30 | < 2 | 2-10 | > 10 | 24-30 → 16-18 |
| 16-17 | 22-26 | > 32 | < 3 | 3-12 | > 12 | 26-32 → 18-20 |
| 18-19 | 24-28 | > 35 | < 3 | 3-14 | > 14 | 28-35 → 20-22 |

Other ECB rules:
- Max 4 bowling days in any 7, with only one instance of consecutive days.
- Breach of the weekly max → 7 consecutive days of bowling rest, starting within 14 days.
- A 7-10-day break mid-season.
- A 50% volume week every 4-5 weeks.
- A 4-week post-season break.
- An 8-week "Ready to Bowl" return template, entered by break length.

**ECB "Hitting the Seam" 46.4 (Junior Fast Bowling Directives, older).**
- Spell/day: ≤ 13: 5/10; 14-15: 6/12; 16-19: 7/18.
- It counts 75-100% intensity; balls under 75% are "managed, not limited".
- These spell limits are **superseded** by the 2025 Regulations.
- https://resourcehub.ecb.co.uk/m/287b415cb60b2398/original/Junior-Fast-Bowling-Directives.pdf

**Cricket Australia Junior Pace Bowling Workload Guidelines (2026).** Posters dated April 2026; https://play.cricket.com.au/community/resources/player-safety/junior-bowling-guidelines (+ /guidelines).

| Age | Pre-season gradual build-up | Training | Match: overs per spell / per day | Recovery |
|---|---|---|---|---|
| < 11 | not stated | not stated | 2 / 4 | Within session: ≥ 20 min between training spells. In matches: rest = same overs from the same end |
| < 13 | 2 weeks | (U17 rule) | 11-13: 4 / 8 | Week: avoid consecutive days |
| 13-15 | 4 weeks | U17: ≥ 1 day off after a bowling day; ≤ 3 bowling days/wk; ≤ 5 overs/spell | 5 / 12 | Season: light week every 4-6 weeks |
| 15-17 | 6 weeks | as above | 5 / 16 | 7-10 days off every 10-12 weeks |
| 17-19 | 8 weeks | ≤ 2 days in a row; ≤ 4 days/wk; ≤ 6 overs/spell | 6 / 18 | ~3 months off at season end |

CA "vulnerable bowlers" (history of LBSI, recent rapid growth, taller or faster than peers) → further modification on medical advice. The 2026 page has **no balls-per-week target**.

**CA 2023-24 (superseded)**: U15 90-100 balls/wk; U16/17 110-120; U19 ~120. Its evidence table cites "< 120 and > 180 balls/week" risk (adult elite: Dennis 2003; Hulin 2014). https://resources.cricket-nsw.pulselive.com/cricket-nsw/document/2024/09/12/d60999a1-fc18-4433-8cb4-9c50372668b1/Australian-Cricket-Junior-Pace-Bowling-Guidelines.pdf

**Adults**: neither body publishes numeric caps for adult or professional bowlers (LIKELY; none found). Research anchors:
- 7-day > 234 deliveries in English county bowlers (Alway 2019).
- Low career workload (< 1200 overs) and high 3-month workload for bone stress (Orchard 2015).

**Where the reports disagree on workload sources:**
- ScienceAudit checked the code against the ECB Fast Bowling Match Directives 2024 (U14-15 6/12, U16-19 7/18) and CA 2023-24 (ball targets of 90-100, 110-120 and about 120 per week). ResearchBowlingScience used the ECB 2025 Regulations (14-15 5/12, 16-17 6/15, 18-19 7/18) and CA 2026 (no ball target). ResearchUserNeeds found a March 2026 ECB club copy whose caps match the 2025 Regulations (PARTIAL). The spec (11.4) follows the 2025 and 2026 documents.
- ScienceAudit says "ECB directives have no weekly cap". That is true of the match directives; the separate ECB Safety Guidelines do set a weekly maximum (breach) and a target band. Both statements hold for different documents.
- Both audits agree that v5's 120/150/180/210/240 balls per week caps and the 240 adult cap have no source (N2, R1).

**ACWR, briefly.** Coupled ACWR includes the acute week in the chronic average and creates spurious correlation (Lolli 2019, PARTIAL); Impellizzeri 2020 sets out ratio artefacts and arbitrary bands (PARTIAL); a 2026 cricket meta-analysis pools RR 2.45 (1.48 to 4.06) with I² 76.8% across six heterogeneous cohorts (PARTIAL). The 0.8 to 1.3 range comes from Gabbett 2016, not Hulin 2014 (ScienceAudit L9). Practical reading: plain counts against the age-band rules first, any ratio second and caveated.

### 5.5 What must never be claimed

Merged from ResearchBowlingScience sections 5c and 15, ScienceAudit and ResearchThrowingSports section 5.

1. An individual injury probability, an injury-risk rating or an "LBSI risk level". The best prospective model (Alway 2021) is in-sample with n=11 non-injured, and its predictors need 3D spine and pelvis markers.
2. That mixed action is dangerous or that SCR above 30° is a red flag. Prospective data show no link, and thresholds range from 20° to 40°.
3. That 2D trunk tilt equals lumbar side flexion, or that more lean is worse. Injured bowlers were less side-flexed at the thoracolumbar level (Alway 2021); Bayne 2016 points the other way at the thorax.
4. Any elbow legality judgement or elbow-extension number. Lab 3D at 250 Hz or more only; OpenCap elbow RMSE 22.7°.
5. GRF or "impact force" numbers from video or a single IMU (MAPE 22 to 34%). Braking may be shown as a momentum change, with calibration and wide intervals.
6. That a workload range is a "safe zone". ECB says following its guidance does not guarantee prevention; under-bowling is also a risk.
7. Anything medical. Pain in a junior gets "stop bowling and see a sports doctor or physiotherapist" (CA and ECB wording).
8. ACWR sweet-spot or danger thresholds as validated individual limits.
9. Adult male norms applied to females or juniors.
10. "Fatigue detected" within one spell. Technique and performance are maintained in 5 to 12 over studies.
11. "Brace your front leg to protect your back". The brace is linked to speed in males; its injury effect is unknown.
12. Template matching or an ideal-action score. Optimal technique is individual-specific (Felton 2023 simulations; Glazier and Wheat 2014 on individuality, not Glazier 2010).
13. A kinematic-sequence efficiency score with normative lags. No published lag norms exist for fast bowling.
14. "Increase hip-shoulder separation to bowl faster" or "lengthen your stride to bowl faster".
15. Ball speed from a phone without calibration and adequate fps.
16. That head stability or lead-arm pull-down are proven speed or injury factors (no cricket test found).
17. That release-point consistency predicts accuracy (not studied), or that week-to-week accuracy changes are real (poor test-retest reliability).
18. "ECB says the spine takes about three times bodyweight". Lab vertical GRF is 5.8 to 6.9 BW; the ECB public text contradicts the lab data.
19. That weighted balls make you faster without cost. Gains are small and accuracy suffers.
20. Arm stress or elbow torque, "efficiency" built on torque, or a personal maximum workload (ResearchThrowingSports).

---

## 6. Ball tracking

### 6.1 Feasibility

From ResearchCVFeatures section 1 unless marked.
- **It works from one phone, within limits.** Fulltrack (closed) is validated for speed and for line and length. Two open codebases show the same architecture: PocketDRS (AGPL-3.0, one phone at 60 fps, bounce-anchored two-parabola fit, all figures simulated, declines 5 of 9 real clips) and tanzzy45's roboflow/sports cricket branch (MIT; 8 of 9 bounces within 1 m on unseen broadcasts, median 34 cm, 21 cm with a flight fit).
- **No open cricket ball detector transfers to new footage without cricket-specific labels.** Eight public Roboflow ball models failed on unseen broadcasts; a custom YOLOv8 reached 75% recall at 0.11 false positives per frame after 704 labelled frames. There is no public phone-at-nets ball dataset.
- **The right view is behind the bowler's stumps.** Side-on the ball is a streak moving 58 to 116 px per frame; behind the bowler it is 10 px at 10 m, 5.8 px at 17 m and 4.1 px at 24 m, so heatmap trackers (WASB, TrackNet) beat single-frame boxes.
- **Frame rate for the ball phone: 60 fps at 1080p or 4K.** Use 120 fps only in bright light. The side-on body phone needs 120 to 240 fps.
- **Risks:** net-mesh occlusion (put the phone inside the net), batter occlusion near the stumps, duplicated or VFR frames that fake a "frozen ball" bounce (Stage 0 dedup must run first), and yorkers and full tosses with no bounce anchor.

### 6.2 Accuracy budget

Ground resolution behind the bowler's stumps (camera 4 m behind, 26 mm-equivalent lens, CONFIRMED by computation in ResearchCVFeatures):

| Resolution | Camera height | Bowler's crease | Good length (7 m from batter's stumps) | Yorker (1 m) |
|---|---|---|---|---|
| 1080p | 1.2 m | 1.7 cm/px | 17.5 cm/px | 31.9 cm/px |
| 1080p | 1.7 m | 1.3 | 12.4 | 22.6 |
| 1080p | 2.5 m | 1.0 | 8.6 | 15.5 |
| 4K | 1.7 m | 0.6 | 6.2 | 11.3 |
| 4K | 2.5 m | 0.5 | 4.3 | 7.7 |

- Across-pitch resolution at the bounce is about 1.2 cm/px at 1080p, so line is far better determined than length. This matches Fulltrack's line SEM 0.05 m vs length SEM 0.47 m.
- Realistic length error at good length with a flight fit: σ 15 to 30 cm. Yorker-length errors are about twice that.

Speed from release-to-bounce flight time (Monte Carlo, 20,000 draws at 140 km/h, release σ 0.15 m, bounce σ 0.25 m, Cd σ 0.1):

| fps | events | σ total (km/h) | 95% absolute error | timing-only σ |
|---|---|---|---|---|
| 30 | frame | 12.1 | 22.4 | 11.6 |
| 30 | sub-frame track | 6.2 | 12.2 | 4.9 |
| 60 | frame | 7.2 | 14.2 | 6.3 |
| 60 | sub-frame track | 4.5 | 8.8 | 2.4 |
| 120 | frame | 4.9 | 9.7 | 3.1 |
| 120 | sub-frame track | 4.0 | 7.8 | 1.2 |
| 240 | frame | 4.1 | 8.0 | 1.5 |
| 240 | sub-frame track | 3.9 | 7.6 | 0.6 |

- Distance error alone gives σ 3.6 km/h; with Fulltrack's 0.47 m length SEM it gives σ 6.1 km/h. Once fps is 120 or more, positions dominate: better bounce localisation (camera height, 4K, flight fit) buys more than higher fps.
- Ignoring drag biases a naive distance-over-time estimate about 5% low (130 km/h reads 123.6; 145 reads 137.7). Cd between 0.35 and 0.55 moves the inverted speed by about ±0.9%.
- References for any validation: radar behind the bowler's stumps reads 1.7 ± 0.8 m/s high against 3D mocap (as cited in Shorter 2025, PARTIAL); Fulltrack reads 0.72 to 0.77 m/s above radar (VERIFIED). A validation needs a radar with cosine correction or a second calibrated camera.
- The v5 side-on optical release speed already propagates depth-plane and azimuth terms; a 0.5 m lateral offset at 10 m is a 5% scale error, about 7 km/h at 140 (ResearchCVFeatures). ScienceAudit adds that it has no drag term (bias -0.9 km/h at 240 fps over 12 frames) and a background model that includes the ball and bowler (N25).

### 6.3 Patent note

Maiden AI (Fulltrack) holds US 11,615,540 B2, active, with anticipated expiry 2042-04-27. It claims a 3D track from a single camera, built by optimising a ball-physics model with the camera projection over candidate 2D ball detections (VERIFIED, Google Patents). US law has no broad research exemption. ResearchCVFeatures flags this as a risk, not legal advice, and recommends a patent opinion before shipping single-camera 3D ball tracking publicly.

### 6.4 Our anchor method

The spec (11.3) chooses a method that avoids fitting a 3D trajectory through the projection over many detections:
- **Release** time and position come from the pose release event: the 3D wrist position plus a hand-to-ball offset with its own σ.
- **Bounce** comes from the user's tap on the bounce frame, optionally starting from a classical suggestion (motion difference, colour and shape blobs, and a constant-velocity chain from release). The tap is cast onto the ground plane (Y=0) with the calibration.
- **Average speed** is 3D distance over `t_bounce - t_release` from frame timestamps. **Release speed** applies a quadratic-drag correction with Cd 0.4 to 0.5 carried as uncertainty.
- **σ** combines half a frame at each end, release timing σ, bounce ground resolution from the calibration Jacobian, release position σ and the drag range.
- **Refusals** when uncalibrated, when the view is not behind or front-on, when frames are held, or when σ exceeds 8 km/h (the PocketDRS threshold). Every refusal says why.
- **Length zones** use the broadcast convention, labelled as such: yorker 0 to 2 m, full 2 to 6 m, good 6 to 8 m, short of good 8 to 10 m, short beyond 10 m from the batter's stumps.

Evidence from the integrator's prototype on the Steyn clip (behind the bowler, telephoto, 25 fps unique in a 29.97 container): two-wicket calibration gives fx about 10,200 to 11,400 px, camera about 25 to 28 m behind the bowling-end wicket and about 1.5 m high. The ball is in the hand at raw frames 71 and 72 and clear at 73. Hand-found red-ball centroids move about 50 px per unique frame from (1022, 56) at frame 73 to (765, 569) at frame 85, still airborne (far wicket base at y about 623). Frames 77 and 84 are pulldown repeats. Per-frame candidates are noisy (skin, shirts, a red advertising board), so the ball is best picked as the longest chain with near-constant image velocity, gated to start within about 0.1 s of the pose release near the bowling wrist. Expected timing error at 25 fps is about 5 to 8%.

What the CV report recommended that v6 defers: a WASB or TrackNetV3 heatmap detector fine-tuned on 2,000 to 5,000 labelled behind-the-bowler frames, with BlurBall-style blur labels and conformal intervals. The reasons are the missing labelled data, the patent question for the full 3D fit, and the effort (L in the CV report's scale).

---

## 7. Corrections to the v5 research docs

### 7.1 `docs/research_app_landscape_v5.md`

| Where | v5 says | Correction | Source report |
|---|---|---|---|
| Line 98 (FullTrack row) and line 764 | Swing, seam and spin listed as features; "a tandfonline validation study is referenced" | There are two papers: speed vs radar (IJSSC 2025, open access, read in full), which shows a systematic overestimate of 0.72 to 0.77 m/s, and line and length vs 3D capture (Sports Biomech 2024, abstract only). Users report spin, swing and beehive data removed from lower tiers | ResearchCricketApps |
| Line 99 and line 145 (PitchVision) | Live competitor | Effectively offline: pitchvision.com redirects to a misspelt domain that does not resolve (CONFIRMED by curl, 2026-11-29) | ResearchCricketApps |
| Lines 103 and 145 (CricketIQ, BowlFast AI) | Listed as products | No primary pages reached; status OPEN | ResearchCricketApps |
| Product list (whole doc) | 30 named products | Missing entrants: Cric 360 (Cogni Qube), CricMotion, YORKER AI, Clean Bowled, Matcha, Advanced Impactor, Yorker (Ferguson), Yorker.live, PaceFlow (DineticQ), Arc Simulations, Kabuni. StanceBeam (not in the v5 doc) is now a broadcast and DRS vendor with no bowling product | ResearchCricketApps |
| Line 112 and line 765 (PitchAI / 3Motion; `3motionai.com / pitch-ai.app`) | One product | `pitch-ai.app` is a different company (Global Dominance LLC: throwing programmes, ACWR, AI review). 3motionAI's product is pitchAI inside the ProPlayAI app | ResearchThrowingSports |
| Line 114 (TrackMan Baseball) | "tunnel overlays at the decision point" | No primary source for a TrackMan tunnel overlay (UNVERIFIED). Pitch tunnels are a Baseball Prospectus construct (VERIFIED) | ResearchThrowingSports |
| Sportsbox rows (lines 35, 123) | Sportsbox 3D Golf only | Correct as written; note for future work that Sportsbox 3D Diamond is hitting-only, not a pitching tool | ResearchThrowingSports |
| Uplift (cited in sources, line 765) | No release status | Uplift "Signals" launched in June 2026 | ResearchThrowingSports |
| Line 139 (Simi Reality Motion) | Active lab reference | simi.com and simishape.com now redirect to an automotive site (CONFIRMED); sports product status OPEN | ResearchCoachingPlatforms |
| Lines 134 and 143 (Hudl Technique) | "Legacy mobile video (now superseded by OnForm)" | Discontinued: OnForm acquired it in May 2021 and wound it down (third-party sources give 1 Sept 2021). Coach's Eye stopped sales in Sept 2021 and ended support in Sept 2022 | ResearchCoachingPlatforms |
| Line 659 | Ball flight "out of scope for v5" | v6 builds the anchor method (spec 11.3); full single-camera 3D tracking stays out because of data and patent issues | ResearchCVFeatures |
| Line 784 | Archetypes carry "Glazier (2010)'s 'not a template' disclaimer" | Glazier 2010 is the crunch-factor paper. The individuality theme is Glazier and Wheat 2014 | ScienceAudit L24 |
| Brief, not the v5 doc | "Sportable / Kookaburra smart ball" | Kookaburra's partner is SportCor; no Sportable cricket ball was found (Sportable makes a rugby ball). The v5 doc does not contain this pairing | ResearchCricketApps |

### 7.2 `docs/research_biomechanics_v5.md`

| Where | v5 says | Correction | Source report |
|---|---|---|---|
| Line 39 | Run-up 5.83 ± 0.50 m/s | 5.79 ± 0.58 m/s (Worthington 2013 Table 1); female 5.31 ± 0.46 at BFC, not 4.81 ± 0.42 (code) | ResearchBowlingScience R3 |
| Line 39 | Front knee at release 165 ± 14° | 167.3 ± 18.8° (range 120.3 to 186.2) | R4 |
| Line 39 | Upper-trunk flexion 33 ± 7.5° | 31.0 ± 8.3° | R5 |
| Line 39 | "~4.5 BW horizontal braking impulse" | 4.5 ± 0.8 BW is peak braking force; braking impulse is 0.14 to 0.15 BW·s | R6 |
| Line 39 | Plant angle "~30° to 36°" | COM-to-ankle M -33.8 ± 3.2°, F -37.4 ± 2.8° (Felton 2018); hip-to-ankle 39 ± 3° (Alway 2021). The code's 28 to 38°, ">42° over-striding" and "<20° landing on top" have no source | R10, ScienceAudit L21 |
| Line 41 | Felton 2019 in *Sports Biomech.*; tempo ratio 1.86 ± 0.32 (M), 1.35 ± 0.25 (F) | Felton 2019 is J Sports Sci 37(6):665-670. The ratios are ratios of group means; the SDs cannot be derived. ResearchBowlingScience reads the phase values in Felton 2018 (JSS); the two reports differ on which paper carries them | R8, ScienceAudit L29, L30 |
| Line 41 | "Controlled COM vertical sink preserves release height" (code: "2 to 7% stature, >10% sinking") | Not found in Felton 2018 or Felton 2020 | R11 |
| Line 43 | "Train-tracks" corridor 5 to 25 cm; crossed-over plant below -5 cm blocks pelvis rotation | No peer-reviewed source found | R14 |
| Line 43 | Glazier (2010) cited for head stability and the lead arm | Glazier 2010 is about the crunch factor. Head and lead-arm bands are unsourced | ScienceAudit L23, L25 |
| Line 44 | Phillips 2012: "tight 3D wrist release clustering (radial SD ~3 to 6 cm)" | Phillips 2012 measured landing and target error, not wrist release. No study links release-point dispersion to accuracy | R13, ScienceAudit L27 |
| Line 44 | Fatigue shows as front-knee yield, release-height drop and trunk-tilt drift | Technique and performance are generally maintained over 5 to 12 overs; the only reported drift is SCR in a front-on subgroup of five | R13 |
| Lines 45, 305, 318, 381 | ACWR sweet spot 0.80 to 1.30 and spike above 1.50 attributed to Hulin 2014 | The 0.8 to 1.3 range is Gabbett 2016; Hulin 2014 reported spikes above 1.5. Neither is a validated individual threshold | ScienceAudit L9 |
| Line 45 | "Chronic ≥ 30 balls/wk" floor; Alway 2019 for low-chronic noise | No source for the floor; Alway 2019 is about a 7-day load above 234 deliveries | ScienceAudit L10 |
| Line 45 | "ECB (2024); CA (2026)" age-band caps | Use ECB 2025 Regulations and Guidelines and CA 2026 (section 5.4). The code's weekly caps and U17 daily cap were wrong | R1, R2, ScienceAudit N2 |
| Lines 279 to 282 (archetype table) | Archetype parameters attributed to Portus 2004, Worthington and others | No source gives per-class envelopes; archetypes are generator inputs read back by the same extractor (circular) | R16, ScienceAudit N18 |
| Constants referenced by the doc | `FELTON_2019_FFC_BR_MS = 108`, described as a midpoint | Felton reports 103.3 (M) and 127.7 (F) ms; their midpoint is 115.5. 108 is a repo-chosen prior | R9, ScienceAudit N27 |
| Line 39 (implicit SCR cohort in the code) | AIS SCR cohort 22 ± 10 | Unverified; contemporary elite means are 36 to 43° | R7 |

---

## 8. Sources

Deduplicated and grouped. Only pages that the reports marked VERIFIED or PARTIAL are listed, with the label the reports gave. Where two reports gave different labels for the same page, both are shown.

### 8.1 Governing bodies, guidance and law

- ECB Fast Bowling Regulations 2025, mirror (Recreational Cricket Safety Regulations Feb 2025): https://gmcl-static.symphonycommerce.io/uploads/e0453217c4dcce6a769bcb164fd41b5b/Recreational-Cricket-Safety-Regulations-Feb-2025.pdf (VERIFIED)
- ECB Recreational Cricket Safety Guidelines, club copy: https://images.secure-club.com/clubs/2539/docs/2026/Membership/ECB-Policies/ECB-Recreational-Cricket-Safety-Guidelines.pdf (VERIFIED; whether it is the Dec 2025 version is PARTIAL)
- ECB Junior Fast Bowling Directives ("Hitting the Seam" 46.4): https://resourcehub.ecb.co.uk/m/287b415cb60b2398/original/Junior-Fast-Bowling-Directives.pdf (VERIFIED)
- ECB Fast Bowling Match Directives 2024, club copy: https://images.secure-club.com/clubs/4852/docs/Rules%20and%20Regulations/2025/ECB%20Umpires%20Directives/1.%20ECB%20Fast%20Bowling%20Match%20Directives%202024.pdf (VERIFIED, ScienceAudit)
- ECB fast bowling juniors, March 2026 club copy: https://tarletoncc.co.uk/wp-content/uploads/2026/05/fast-bowling-juniors-Mar-26.pdf (PARTIAL)
- Cricket Australia Junior Pace Bowling Workload Guidelines 2026: https://play.cricket.com.au/community/resources/player-safety/junior-bowling-guidelines (VERIFIED)
- Cricket Australia Junior Pace Bowling Guidelines 2023-24: https://resources.cricket-nsw.pulselive.com/cricket-nsw/document/2024/09/12/d60999a1-fc18-4433-8cb4-9c50372668b1/Australian-Cricket-Junior-Pace-Bowling-Guidelines.pdf (VERIFIED)
- ICO Children's Code, standard 5: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/childrens-code-guidance-and-resources/age-appropriate-design-a-code-of-practice-for-online-services/5-detrimental-use-of-data/ (VERIFIED)
- ECB photography and filming guidance, club copy: https://www.liverpoolcricketclub.co.uk/membership/club-rules-policies/ecb-photography-filming-and-social-media-broadcast-guidelines/ (PARTIAL)
- W3C WCAG 2.2 SC 1.4.1: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html (VERIFIED)
- SMPL model licence: https://smpl.is.tue.mpg.de/modellicense.html (VERIFIED)
- US 11,615,540 B2 (Maiden AI): https://patents.google.com/patent/US11615540B2/en (VERIFIED)

### 8.2 Fast-bowling biomechanics, injury and coaching

- Felton et al. 2018, male vs female elite fast bowlers: https://drpaulfelton.com/wp-content/uploads/2022/01/2018-felton-et-al.-comparison-of-biomechanical-characteristics-between-male-and-female-elite-fast-bowlers.pdf (VERIFIED)
- Worthington, King and Ranson 2013: https://repository.lboro.ac.uk/articles/journal_contribution/Relationships_between_fast_bowling_technique_and_ball_release_speed_in_cricket/9618185 (VERIFIED in ResearchBowlingScience; ScienceAudit could not reach the full text)
- Alway et al. 2021, technique and LBSI: https://drpaulfelton.com/wp-content/uploads/2022/01/2021-alway-et-al.-cricket-fast-bowling-technique-and-lumbar-bone-stress-injury.pdf and https://journals.lww.com/acsm-msse/Fulltext/2021/03000/Cricket_Fast_Bowling_Technique_and_Lumbar_Bone.14.aspx (VERIFIED)
- Bhandurge et al. 2024 review: https://doi.org/10.3390/app14156752 (VERIFIED)
- Felton et al. 2019 (J Sports Sci 37(6)): https://pubmed.ncbi.nlm.nih.gov/30244646/ (VERIFIED, ScienceAudit)
- Felton et al. 2015, female fast bowling: https://drpaulfelton.com/wp-content/uploads/2022/01/2015-felton-et-al.-investigating-the-relationships-between-technique-parameters-and-ball-release-speed-in-female-fast-bowling.pdf (VERIFIED abstract)
- Felton et al. 2020, front-foot contact optimisation: https://drpaulfelton.com/wp-content/uploads/2022/01/2020-felton-et-al.-optimising-the-front-foot-contact-phase-of-the-cricket-fast-bowling-action.pdf (VERIFIED)
- Felton et al. 2023, individual optimal technique: https://pubmed.ncbi.nlm.nih.gov/37579606 (VERIFIED)
- Felton et al. 2025, increased strength: https://drpaulfelton.com/wp-content/uploads/2025/04/2025-felton-et-al.-the-effect-of-increased-strength-on-ball-release-speed-and-front-foot-contact-phase-technique-in-elite-male-cricket-fast-bowlers.pdf (VERIFIED)
- Lyons et al. 2023, female speed predictors: https://drpaulfelton.com/wp-content/uploads/2023/06/2023-lyons-et-al.-female-cricket-pace-bowling-kinematic-and-anthropometric-relationships-with-ball-release-speed.pdf (VERIFIED)
- Feros et al. 2024, CA elite kinematics: https://doi.org/10.1177/17479541241249814 (VERIFIED)
- Feros et al., female ball release speed: https://dro.deakin.edu.au/articles/journal_contribution/The_kinematic_relationships_of_ball_release_speed_in_elite_female_cricket_pace_bowlers/25771230 (VERIFIED)
- Schaefer et al. 2020, junior action types: https://pubmed.ncbi.nlm.nih.gov/32281483 (VERIFIED)
- Manawadu 2022, release by length: https://commons.nmu.edu/isbs/vol40/iss1/99 (VERIFIED)
- Front-knee study, Sensors 2026: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12899921/ and https://pubmed.ncbi.nlm.nih.gov/41682418 (VERIFIED)
- Bull et al. 2026, pre-delivery stride: https://pubmed.ncbi.nlm.nih.gov/41700663 (VERIFIED)
- Bailey et al. 2023, in-match run-up (female): https://jses.net/wp-content/uploads/2023/02/Bailey-et-al.-2023.pdf (VERIFIED abstract)
- McGrath et al. 2022, intensity and GRF: https://repository.lboro.ac.uk/articles/journal_contribution/The_relationship_between_bowling_intensity_and_ground_reaction_force_in_cricket_pace_bowlers/22126598 (VERIFIED)
- IMU plus ML GRF estimation 2026: https://repository.lboro.ac.uk/articles/journal_contribution/Can_an_inertial_measurement_unit_combined_with_machine_learning_accurately_measure_ground_reaction_forces_in_cricket_fast_bowling_/27332208 (VERIFIED abstract)
- Abraham, Feros and Fox 2025, OpenCap on bowling: https://dro.deakin.edu.au/articles/journal_contribution/Exploring_the_accuracy_of_OpenCap_for_three-dimensional_analysis_of_cricket_bowling/29410466 (VERIFIED); journal page https://journals.sagepub.com/doi/10.1177/17479541251348081 (PARTIAL)
- IMU array validation: https://pmc.ncbi.nlm.nih.gov/articles/PMC8995020/ (VERIFIED abstract)
- Sanders et al. 2018, finger spin: https://drpaulfelton.com/wp-content/uploads/2022/01/2018-sanders-et-al.-kinematic-parameters-contributing-to-the-production-of-spin-in-elite-finger-spin-bowling.pdf (VERIFIED)
- Keylock et al. 2022, adolescent LBSI: https://doi.org/10.1080/02640414.2022.2080161 (VERIFIED)
- Keylock, lumbar BMD: https://pubmed.ncbi.nlm.nih.gov/34711706 (VERIFIED abstract)
- ECB MRI screening cohort (preprint): https://repository.lboro.ac.uk/articles/journal_contribution/MRI_Screening_for_lumbar_bone_stress_injuries_in_young_male_cricket_fast_bowlers_a_15-year_retrospective_cohort_study/30579392 (VERIFIED abstract)
- Fulltrack line and length vs 3D capture: https://pubmed.ncbi.nlm.nih.gov/39081093 (PARTIAL)
- Ferdinands 2010: https://pubmed.ncbi.nlm.nih.gov/21162360 (PARTIAL)
- Kiely 2021: https://pubmed.ncbi.nlm.nih.gov/34096462 (PARTIAL)
- Worthington 2013b: https://pubmed.ncbi.nlm.nih.gov/23098100 (PARTIAL)
- King 2016: https://pubmed.ncbi.nlm.nih.gov/26186222 (PARTIAL)
- Senington 2018 review: https://pubmed.ncbi.nlm.nih.gov/29562485 (PARTIAL)
- Portus 2004: https://pubmed.ncbi.nlm.nih.gov/15552585 (PARTIAL)
- Portus 2000: https://pubmed.ncbi.nlm.nih.gov/11138990 (PARTIAL)
- Zhang 2011: https://pubmed.ncbi.nlm.nih.gov/21751857 (PARTIAL)
- Phillips 2012: https://pubmed.ncbi.nlm.nih.gov/21907618 (PARTIAL); https://shura.shu.ac.uk/7347/ (PARTIAL, ScienceAudit)
- Feros 2018, accuracy reliability: https://pubmed.ncbi.nlm.nih.gov/28530507 (PARTIAL)
- Feros 2019: https://pubmed.ncbi.nlm.nih.gov/29702520 (PARTIAL)
- Lindsay 2024: https://pubmed.ncbi.nlm.nih.gov/38861612 (PARTIAL)
- Elliott 2005, shorter pitch: https://pubmed.ncbi.nlm.nih.gov/16195015 (PARTIAL)
- Maunder 2017 review: https://doi.org/10.1123/ijspp.2016-0389 (PARTIAL)
- Duffield 2009: https://pubmed.ncbi.nlm.nih.gov/18979337 (PARTIAL)
- Bayne 2016: https://pubmed.ncbi.nlm.nih.gov/25794969 (PARTIAL); https://www.sciencedirect.com/science/article/abs/pii/S1440244015000559 (PARTIAL, ScienceAudit)
- Ranson 2008: https://pubmed.ncbi.nlm.nih.gov/17926175 (PARTIAL)
- Stuelcken 2010: https://pubmed.ncbi.nlm.nih.gov/20147758 (PARTIAL)
- Orchard 2016 epidemiology: https://pubmed.ncbi.nlm.nih.gov/28008292 (PARTIAL)
- Alway 2019 workload: https://pubmed.ncbi.nlm.nih.gov/31205746 (PARTIAL); https://www.semanticscholar.org/paper/eb7d64d6db1562efd3f860ae65780e44b1564863 (PARTIAL, ScienceAudit)
- Orchard 2015 workload: https://doi.org/10.1136/bjsports-2014-093683 (PARTIAL)
- Warren 2018: https://pubmed.ncbi.nlm.nih.gov/28757380 (PARTIAL)
- Hulin 2014: https://doi.org/10.1136/bjsports-2013-092524 (PARTIAL)
- Kountouris 2019: https://pubmed.ncbi.nlm.nih.gov/30425044 (PARTIAL)
- ACWR cricket meta-analysis 2026: https://pubmed.ncbi.nlm.nih.gov/41952944 (PARTIAL)
- Lolli 2019: https://www.researchgate.net/publication/320847733 (PARTIAL)
- Impellizzeri 2020: https://www.semanticscholar.org/paper/ede5743a426fd6429d28f8505500a3f771dbcf8b (PARTIAL)
- Williams 2017, EWMA: https://purehost.bath.ac.uk/ws/files/147466466/BJSM_correspondence_alternative_to_rolling_averages_r1.pdf (reached as a primary source by ScienceAudit)
- Glazier 2010: https://link.springer.com/article/10.2165/11536590-000000000-00000 (PARTIAL, ScienceAudit)
- IMU delivery counting: https://pubmed.ncbi.nlm.nih.gov/24911322 , https://pubmed.ncbi.nlm.nih.gov/32100623 (VERIFIED in ResearchCricketApps; PARTIAL in ResearchBowlingScience), https://pubmed.ncbi.nlm.nih.gov/30543315 (PARTIAL)
- Coaching interventions (all PARTIAL): https://pubmed.ncbi.nlm.nih.gov/20169757 , https://pubmed.ncbi.nlm.nih.gov/12439073 , https://pubmed.ncbi.nlm.nih.gov/12137179 , https://pubmed.ncbi.nlm.nih.gov/32653248 , https://pubmed.ncbi.nlm.nih.gov/15801497 , https://pubmed.ncbi.nlm.nih.gov/29910378 , https://pubmed.ncbi.nlm.nih.gov/30741863 , https://pubmed.ncbi.nlm.nih.gov/36525446 , https://pubmed.ncbi.nlm.nih.gov/37794905
- Side strain (PARTIAL): https://pubmed.ncbi.nlm.nih.gov/15388565 , https://pubmed.ncbi.nlm.nih.gov/31239202
- Women's pathway injuries: https://pubmed.ncbi.nlm.nih.gov/42315473 (PARTIAL)
- Faster vs slower elite bowlers (physical): https://dro.deakin.edu.au/articles/journal_contribution/The_Physical_Differences_Between_Faster_and_Slower_Elite_Male_and_Female_Pace_Bowlers/20616258 (PARTIAL)
- Prescribed vs actual intensity: https://dro.deakin.edu.au/articles/journal_contribution/The_relationship_between_prescribed_perceived_and_actual_delivery_intensity_in_cricket_pace_bowling/20677161 (PARTIAL)
- Shorter et al. 2025, Fulltrack speed vs radar (Monash open-access PDF): https://researchmgt.monash.edu/ws/portalfiles/portal/709775762/709775366-oa.pdf (VERIFIED)
- Ferdinands, Doljin and Fuss 2026, smart cricket ball: https://pmc.ncbi.nlm.nih.gov/articles/PMC12788292 (VERIFIED)
- Tissera et al. 2024, coaches on augmented feedback: https://researchmgt.monash.edu/ws/portalfiles/portal/709217674/709216694-oa.pdf (VERIFIED)

### 8.3 Throwing sports and markerless validation

- Statcast CSV docs: https://baseballsavant.mlb.com/csv-docs (VERIFIED)
- Savant arm-angle leaderboard: https://baseballsavant.mlb.com/leaderboard/pitcher-arm-angles (VERIFIED)
- MLB on arm slot and arm angle: https://www.mlb.com/news/how-arm-slot-and-arm-angle-affect-pitches (VERIFIED)
- Uplift docs: https://docs.uplift.ai/biomechanics/activities/baseball/pitching ; https://docs.uplift.ai/biomechanics/activities/baseball/pitching/metrics/arm-slot-angle.md ; https://docs.uplift.ai/biomechanics/pose-biomech-qa.md ; https://docs.uplift.ai/biomechanics/normative-ranges.md ; https://docs.uplift.ai/biomechanics/activities/tennis/overhand_serve ; https://docs.uplift.ai/guides/performing-an-assessment/using-auto-capture-mode (VERIFIED)
- TrackMan V3 glossary: https://support.trackmanbaseball.com/hc/en-us/articles/5089413493787-Radar-Glossary-Of-V3-Terms (VERIFIED)
- Driveline OpenBiomechanics: https://github.com/drivelineresearch/openbiomechanics/blob/main/baseball_pitching/README.md (VERIFIED)
- Driveline PULSE help: https://help.drivelinebaseball.com/portal/en/kb/articles/what-do-the-numbers-in-the-app-mean (VERIFIED)
- Driveline Launchpad: https://drivelinebaseball.com/pages/launchpad (VERIFIED); TRAQ: https://drivelinebaseball.com/pages/traq (PARTIAL)
- ProPlayAI delivery report: https://support.proplayai.com/en/articles/15266252-understanding-your-delivery-report (VERIFIED)
- pitch-ai.app (Global Dominance LLC): https://pitch-ai.app/ (VERIFIED)
- Mustard: https://teammstrd.com/faq/baseball ; https://teammstrd.com/efficiency-score-what-it-means-for-your-pitching-delivery/ (VERIFIED)
- Reboot Motion definitions: https://docs.rebootmotion.com/definitions (VERIFIED)
- KinaTrax docs: https://docs.kinatrax.com/ (VERIFIED)
- Rapsodo PRO 3.0: https://rapsodo.com/pages/pro-3-0 (VERIFIED)
- FlightScope baseball: https://flightscope.com/pages/baseball (VERIFIED)
- Baseball Prospectus pitch tunnels: https://www.baseballprospectus.com/news/article/31030/prospectus-feature-introducing-pitch-tunnels/ (VERIFIED)
- Sportsbox 3D Diamond: https://apps.apple.com/us/app/sportsbox-3d-diamond/id6451444227 (VERIFIED)
- World Athletics 2017 javelin biomechanical report: https://worldathletics.org/download/download?filename=8540e126-0766-428e-8a04-fcedbf63b167.pdf&urlslug=Men%27s+javelin+throw+-+2017+IAAF+World+Championships+Biomechanical+report (VERIFIED)
- Biometrek: https://www.biometrek.com/ (VERIFIED)
- SwingVision serve blog: https://blog.swing.vision/2026/08/19/how-to-improve-your-tennis-serve/ (VERIFIED)
- Tennis Radar: https://mercandalli.com/tennis/ (VERIFIED)
- Validation abstracts (VERIFIED): https://pubmed.ncbi.nlm.nih.gov/36409062 (pitchAI), https://pubmed.ncbi.nlm.nih.gov/41294254 (Hawk-Eye and Theia3D), https://pubmed.ncbi.nlm.nih.gov/34339317 (motus/PULSE), https://pubmed.ncbi.nlm.nih.gov/37067847 (4D Motion), https://pubmed.ncbi.nlm.nih.gov/42453592 (Nextiles), https://pubmed.ncbi.nlm.nih.gov/42356907 (Uplift CMJ), https://pubmed.ncbi.nlm.nih.gov/43011969 (Uplift squat, COI), https://pubmed.ncbi.nlm.nih.gov/42282452 (KinaTrax torque model), https://pubmed.ncbi.nlm.nih.gov/38149321 (softball fatigue)
- Monocular broadcast injury screening: https://arxiv.org/abs/2603.04864 (VERIFIED abstract; claims UNVERIFIED)

### 8.4 Cricket products

Status labels from the ResearchCricketApps product table.
- Fulltrack AI: https://apps.apple.com/us/app/fulltrack-ai/id1568524044 ; https://play.google.com/store/apps/details?id=ai.fulltrack (VERIFIED)
- Ludimos: https://ludimos.com (VERIFIED)
- Matcha: https://matchasports.ai (VERIFIED)
- YORKER AI: https://yorkerai.com/faq (VERIFIED)
- Clean Bowled: https://whit.com.au/cleanbowled (VERIFIED)
- CricMotion: https://cricmotion.com (VERIFIED)
- FastBowlingLab: https://fastbowlinglab.com (VERIFIED)
- Pitchwolf: https://hq.pitchwolf.ai/how-it-works ; https://hq.pitchwolf.ai/pricing (VERIFIED)
- Cric 360: https://cogniqube.com/cric-360 (VERIFIED)
- DineticQ PaceFlow: https://dineticq.com (VERIFIED)
- Yorker (Ferguson): https://apps.apple.com/nz/app/yorker/id6736512941 (VERIFIED)
- Yorker.live: https://yorker.live/docs/features/features (VERIFIED)
- PaceLab: https://pacelabglobal.com (VERIFIED)
- CricViz Centurion: https://cricviz.com/centurion (VERIFIED)
- NV Play Vision AI: https://nvplay.com/products/visionai (VERIFIED)
- StanceBeam: https://stancebeam.com/drs-cricket-simulators (VERIFIED)
- Kookaburra SmartBall: https://kookaburrasport.com.au/team-kookaburra/innovation (VERIFIED)
- SportCor: https://sportcor.co.uk (VERIFIED)
- myBall: https://myball.biz (VERIFIED)
- Pocket Radar cricket: https://pocketradar.com/pages/cricket-radar-gun (VERIFIED)
- Stalker Sport cricket: https://stalkersport.com/pages/cricket-radar-gun (VERIFIED)
- Bowling speed Meter: https://bowlingspeed.app (VERIFIED)
- Speed Gun For Cricket: https://apps.apple.com/gb/app/speed-gun-for-cricket/id1355439659 (VERIFIED)
- Catapult cricket: https://support.catapultsports.com/hc/en-us/articles/360001443875 (VERIFIED)
- Quintic WCCC: https://quintic.com/quinac/cricket_WCCC.html (VERIFIED)
- Dartfish Stromotion: https://dartfish.com/features/stromotion (VERIFIED)
- BOLA TrueMan3: https://bola.co.uk/shop/trueman3-bowling-machine (VERIFIED)
- WillowAI: https://play.google.com/store/apps/details?id=com.vasu.willowAI (VERIFIED, ResearchUserNeeds)
- Hawk-Eye officiating: https://hawkeyeinnovations.com/officiating (PARTIAL)
- Siliconcoach Live: https://siliconcoach.com/live (PARTIAL)
- Kinovea: https://kinovea.org (PARTIAL in ResearchCricketApps; VERIFIED docs in ResearchCoachingPlatforms)
- Arc Simulations, Advanced Impactor, Kabuni, CricHeroes, str8bat, PitchVision PV/One: news and secondary pages only (PARTIAL in ResearchCricketApps; URLs there)
- Fulltrack review (secondary): https://effortball.com/blog/fulltrack-ai-inside-the-app-turning-a-phone-and-a-tripod-into-a-cricket-analytics-lab (PARTIAL)

### 8.5 Coaching and video platforms

From ResearchCoachingPlatforms (VERIFIED unless marked).
- Kinovea: https://kinovea.readthedocs.io/en/latest/observation/playback_ui.html ; https://kinovea.readthedocs.io/en/latest/comparison/synchronization.html ; https://www.kinovea.org/features.html
- Dartfish: https://www.dartfish.com/pro/ ; https://support.dartfish.tv/en/support/solutions/articles/27000051213-mydartfish-express-release-notes
- OnForm: https://help.onform.com/how-onform-works/analysis-tools ; https://help.onform.com/how-onform-works/recording-modes.md ; https://help.onform.com/coaching/analyze/how-to-compare-videos.md ; https://apps.apple.com/us/app/onform-video-analysis-app/id1490334045?see-all=reviews
- CoachNow: https://coachnow.com/coach-features
- Sportsbox: https://www.sportsbox.ai/pricing ; https://help.sportsbox.ai/what-is-a-tracker-in-the-sportsbox-3dgolf-app
- V1 Golf: https://v1sports.com/help/v1-golf/video-analysis/how-to-analyze-a-video (PARTIAL)
- SwingVision: https://blog.swing.vision/2026/11/18/whats-new-swing-intelligence-swing-score-android/ ; https://apps.apple.com/us/app/swingvision-tennis-pickleball/id989461317?see-all=reviews
- Arccos: https://support.arccosgolf.com/hc/en-us/articles/50224491508244-What-Changed-From-the-Classic-App
- TrackMan Golf app: https://www.trackman.com/blog/new-trackman-golf-app
- HackMotion: https://hackmotion.com/learning-center/how-to-start-working-with-guided-practice/
- GolfFix: https://notice.golffix.io/en/guide/analysis
- Tempo: https://support.tempo.fit/support/solutions/articles/151000154714-3d-tempo-vision-form-feedback
- Ochy: https://help.ochy.io/en/articles/7002313-running-analysis-details ; https://apps.apple.com/us/app/running-gait-analysis-ochy/id1531481638
- Runeasi: https://runeasi.ai/new-app-release/
- Contemplas: https://contemplas.com/en/docs/gait-analysis/
- Quintic: https://www.quinticsports.com/software/quintic-biomechanics/
- Siliconcoach Pro: https://www.siliconcoach.com/pro
- Nacsport: https://www.nacsport.com/comparison.php?lc=en-gb
- Spiideo: https://support.spiideo.com/en/articles/6028178-advanced-visualization-tools
- Veo: https://www.veo.com/product/veo-analytics-2 ; https://support.veo.com/hc/en-us/articles/27698176364817
- PlaySight: https://playsight.com/installation-guides/instant-replay/
- Hudl Sportscode shortcut sheet: https://static.hudl.com/craft/sc11-keyboardshortcuts.pdf (PARTIAL)
- Coach's Eye retirement: https://go.coachseye.com/retirement/ (VERIFIED); history https://www.visualeyesapp.com/blog/what-happened-to-coaches-eye (PARTIAL)
- Pitch AI vs Mustard: https://www.pitch-ai.app/blog-pitch-ai-vs-mustard.html (PARTIAL)
- DeepSwing roundup (biased vendor source): https://deepswing.io/blog/the-best-golf-swing-analyzer-apps-in-2026?lang=en (PARTIAL)
- Catapult Pro Video: https://www.catapult.com/solutions/pro-video (PARTIAL)

### 8.6 Computer vision, models and datasets

From ResearchCVFeatures, with that report's labels.
- WASB: https://github.com/nttcom/WASB-SBDT ; https://arxiv.org/abs/2311.05237 (VERIFIED)
- TrackNetV3: https://github.com/qaz812345/TrackNetV3 (VERIFIED licence; PARTIAL accuracy); TrackNetV4: https://arxiv.org/abs/2409.14543 (PARTIAL)
- TOTNet: https://github.com/AugustRushG/TOTNet ; https://arxiv.org/abs/2508.09650 (VERIFIED abstract)
- BlurBall: https://github.com/cogsys-tuebingen/blurball (VERIFIED)
- tanzzy45 cricket pitch map: https://github.com/roboflow/sports/issues/74 (VERIFIED)
- PocketDRS: https://github.com/kafle1/pocket-drs (VERIFIED)
- Roboflow pitch keypoint sets: universe.roboflow.com/nishith-n6waq/cricket-pitch-keypoints, /maree/cricket-pitch-detection-wdtth, /adrian-charan/cricket-pitch-keypoint-kbktj (VERIFIED via the tanzzy45 README); stump sets (PARTIAL)
- DeepSportradar bowl release: https://github.com/DeepSportradar/cricket-bowl-release-challenge (VERIFIED)
- E2E-Spot: https://github.com/jhong93/spot (VERIFIED licence); T-DEED: https://github.com/arturxe2/T-DEED (VERIFIED licence); AdaSpot: https://github.com/arturxe2/AdaSpot ; https://arxiv.org/abs/2602.22073 (VERIFIED)
- GeoCalib: https://github.com/cvg/GeoCalib (VERIFIED licence); TVCalib: https://github.com/MM4SPA/tvcalib (VERIFIED); PnLCalib: https://github.com/mguti97/PnLCalib (VERIFIED repo, licence LIKELY)
- NLF: https://github.com/isarandi/nlf/releases ; https://arxiv.org/abs/2407.07532 (VERIFIED)
- SAM 3D Body: https://github.com/facebookresearch/sam-3d-body (VERIFIED)
- GEM-X: https://github.com/NVlabs/GEM-X ; https://huggingface.co/nvidia/GEM-X (VERIFIED)
- PromptHMR: https://github.com/yufu-wang/PromptHMR (VERIFIED); GVHMR: https://github.com/zju3dv/GVHMR (VERIFIED licence); WHAM: https://github.com/yohanshin/WHAM (VERIFIED code licence); TRAM: https://github.com/yufu-wang/tram (VERIFIED)
- MHR: https://github.com/facebookresearch/MHR (VERIFIED); Anny: https://github.com/naver/anny (VERIFIED licence); SOMA-X: https://github.com/NVlabs/SOMA-X (PARTIAL)
- MediaPipe Pose Landmarker: https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker (VERIFIED); tfjs-models MoveNet and BlazePose READMEs (VERIFIED)
- OpenCap Monocular: https://arxiv.org/abs/2603.24733 (VERIFIED abstract); Pose2Sim: https://github.com/perfanalytics/pose2sim (PARTIAL); OpenCap core: https://github.com/stanfordnmbl/opencap-core (PARTIAL)
- Sync research: https://arxiv.org/abs/1902.11084 ; https://arxiv.org/abs/2107.00987 ; https://arxiv.org/abs/2512.02017 (PARTIAL)
- CricRAG: https://arxiv.org/abs/2609.26056 (VERIFIED abstract); BioCoach: https://arxiv.org/abs/2603.26938 (VERIFIED abstract)
- FastBowlingLab practitioner case study: https://www.govindio.com/blogs/measuring-fast-bowlers-from-phone-video (PARTIAL)
- AthletePose3D: https://openaccess.thecvf.com/content/CVPR2025W/CVSPORTS/html/Yeung_AthletePose3D_A_Benchmark_Dataset_for_3D_Human_Pose_Estimation_and_CVPRW_2025_paper.html (PARTIAL)

### 8.7 User research, trust and UX

From ResearchUserNeeds (labels as given there).
- App Store review feeds (23 apps), for example: https://itunes.apple.com/gb/rss/customerreviews/page=1/id=1568524044/sortby=mostrecent/json (VERIFIED)
- Google Play reviews (18 apps), for example: https://play.google.com/store/apps/details?id=ai.fulltrack (VERIFIED)
- Reddit r/Cricket threads, read through the Arctic Shift mirror; permalinks in section 4.2 (VERIFIED)
- van der Bles et al. 2020, PNAS: https://ui.adsabs.harvard.edu/abs/2020PNAS..117.7672V/abstract (VERIFIED abstract)
- Kay, Kola, Hullman and Munson 2016: https://mucollective.northwestern.edu/project/when-ish-is-my-bus (VERIFIED)
- Helske et al. 2020: https://arxiv.org/abs/2002.07671 (VERIFIED)
- NN/g Explainable AI in Chat Interfaces: https://www.nngroup.com/articles/explainable-ai/ (VERIFIED)
- NN/g Error-Message Guidelines: https://www.nngroup.com/articles/error-message-guidelines/ (VERIFIED)
- Fulltrack App Store listing: https://apps.apple.com/gb/app/fulltrack-ai/id1568524044 (VERIFIED)
- Franks and Miller 1986, coach recall: https://www.performasports.com/blog/coaching-recall-the-other-58 (PARTIAL)
- Wright, Atkins and Jones 2012: https://www.researchgate.net/publication/258706713 (PARTIAL)
- Duolingo streak statistics: https://www.orizon.co/blog/duolingos-gamification-secrets (PARTIAL)
- Strava Local Legends: https://www.cyclingnews.com/news/strava-launches-local-legends-feature/ (PARTIAL)
- Strava Year in Sport paywall: https://www.runandgrow.com/blog/strava-year-in-sport (PARTIAL)
- WHOOP recovery bands: https://www.whoop.com/us/en/thelocker/how-does-whoop-recovery-work-101/ (PARTIAL)
- Oura readiness contributors: https://support.ouraring.com/hc/en-us/articles/360025589793-Readiness-Score (PARTIAL)
- Sportsbox tour ranges: https://help.sportsbox.ai/tour-ranges-for (PARTIAL)
- Arccos Strokes Gained: https://au.arccosgolf.com/pages/strokes-gained-analytics (PARTIAL)
- TrackMan normalisation: https://www.trackman.com/blog/normalization-feature-explained (PARTIAL)
- Coach's Eye and Hudl Technique alternatives: https://www.visualeyesapp.com/coaches-eye-alternative ; https://www.visualeyesapp.com/blog/hudl-technique-replacement (PARTIAL)
- iPhone slow-motion storage: https://www.idownloadblog.com/2017/11/22/how-to-shoot-slo-mo-video-1080p-at-240fps-iphone/ (PARTIAL)

---

## 9. Real-video audit findings

Source: RealVideoAudit, 2026-11-28. The auditor ran `bowling-biomech analyze` with all defaults on 19 public clips (16 with a delivery, a ten-pin negative control, a run-up-only window and an indoor shadow-bowling clip), marked ground truth by eye on dense frame strips, and scored an event correct when it fell within one frame or 40 ms of real time, whichever is larger. All file and line references in that report point to commit `2caa0ed`. The failure ids F1 to F14 below are RealVideoAudit's numbering and are unrelated to the ServerAudit F-01 to F-31 items.

### 9.1 Default run: what a user gets

| Measure (16 clips with a delivery) | Result |
|---|---|
| Back-foot landing, front-foot landing and release all correct | 6 of 16 (38%); one of the six (Rabada) is borderline on release |
| Release correct | 8 of 16 |
| Refused | 7 of 16: 5 slow-motion clips whose container fps is not the capture fps, 2 where the wrong person was tracked |
| Complete with a wrong event, metrics still printed | 3 of 16 (FIDEL, BUMRAH, IP5S) |
| Wrong person or wrong track fragment | 3 of 16 (19%) |
| Bowling arm correct | 13 of 13 correctly tracked clips; both misses follow from wrong tracking |
| View class wrong | 4 of 18 |
| Two-wicket auto-calibration | 1 of 19 |
| Crashes | 0 |
| Correct refusals | 2 of 2 (ten-pin negative control and run-up-only window) |
| Runtime | 65 to 129 s per clip, median 79 s |

The six good clips are all real-speed 25 to 30 fps clips with one dominant bowler (RP Singh, Samama, Naseem, Amir, Rabada and the repo's Steyn clip). Errors shown to the user as valid:
- **FIDEL (P0):** the tracker kept only a follow-through fragment, called the right-arm bowler left-arm, and reported "Frontal Pelvic Tilt at FFC = 15.8° [6.5, 25.1]" with "high" observability, while the headline blamed the camera.
- **RABADA (P0):** a front-knee limiter, a drill and the headline "Front-Leg Brace is your clearest area to work on" were issued on a time base flagged unreliable (31.5% duplicated frames).
- **Physical bound reported as a value:** a front knee of exactly 180.0° was reported on BUMRAH and BHUVI, and BUMRAH's "Front-Leg Brace looks steady" rested on it.
- **Refusal copy:** the slow-motion refusals told users to "Record one unedited clip starting three steps before the crease through follow-through", which the clips already were. The product recommends "native 1080p 240 fps slow-motion", yet a 240 fps clip exported to a 30 fps file is refused, and nothing asks for the capture fps.

### 9.2 Failure modes, ranked

Frequency is over the 16 delivery clips in the default run unless stated.

| # | Failure mode | Frequency | Severity | Main code location (at `2caa0ed`) |
|---|---|---|---|---|
| F1 | Unknown slow-motion time base: container fps differs from capture fps, with no detection and no prompt | 11 of 16 delivery clips (13 of 19 clips) | P1 (5 refusals, wrong foot events on 2); P0 when "fixed" by a typed fps, because velocities get "high" observability and scale 1:1 with the guess | `stage0_audit.py:290,325,331`; `stage2_event_spotting.py:261` (220°/s gate), `:550-554` (warning only); `cli.py:45`; `server/video_proxy.py:47-53` (Studio-only tag probe) |
| F2 | Bowler selection and track fragmentation: wrong person, or a fragment analysed with frames interpolated silently | 3 of 16 | P0 (FIDEL "high" metric from the wrong track) | `stage2_nlf_3d.py:95,112` (greedy gates), `:177-201` (score rewards 3D depth noise from far, small people), `:519` (one track, no stitching), `:546-550` (interpolates any gap) |
| F3 | Back-foot and front-foot landing timing wrong even when release is right | Default completes: back-foot wrong on 3 of 9, front-foot on 2 of 9; fps-fixed completes: 5 of 8 and 3 of 8 | P1 | `stage2_event_spotting.py:326-406`, `:445-526` (world-Y ankle under estimated gravity, fixed 210 and 360 ms windows) |
| F4 | Frame-duplicated "slow motion": duplicates kept, only 3 metrics gated, and an fps override clears the flag | 4 of 16 plus INDOOR | P0 (RABADA limiter and drill) or P1 | `stage0_audit.py:286-302` (cadence-only dedup), `:322-329` (override bypass); `stage4_uncertainty.py:580-584,857` |
| F5 | Calibration finds yellow stumps at both ends only; otherwise a 55° FOV is assumed | 18 of 19 uncalibrated; at least 5 telephoto or zoomed | P1 | `stage1_pitch_calibration.py:393-407,452,528,551` |
| F6 | View class wrong, including 180° flips | 4 of 18 | P1 | `stage1_pitch_calibration.py:613-653` (stride-axis sign from late-clip chest direction) |
| F7 | Physical-limit and implausible values reported | Knee 180.0° on 2 clips (3 runs); Rabada release height 1.52 m for a 1.91 m bowler | P1; P0 when a cue rests on it | `stage3_kinematics.py:122-126`; `stage4_uncertainty.py:1343-1354` (clamps without suppressing) |
| F8 | Misleading refusal and capture messages when the cause is slow motion, a lost bowler or a tiny bowler | 8 of 9 refusals plus FIDEL | P1 | `stage5_evaluator.py:1188-1194` |

Lower-ranked modes: F9 false "edited" time base from a single 2 to 7 frame still (3 clips); F10 left/right swaps and dropped detections at release and in the follow-through (4 or more clips); F11 a 40 to 60 px bowler not refused; F12 false pan on a static camera when the bowler is mis-tracked; F13 the CLI computes no v5 metrics (all 38 runs); F14 runtime dominated by fixed cost.

What worked: correct refusals on both negative controls, regular 1-in-6 pulldown dedup (24.86 and 24.98 fps on the two Steyn clips), two-wicket calibration with yellow stumps at both ends, arm detection on every correctly tracked clip, robustness to a large foreground occluder (SAMAMA), events within about one frame on real-speed single-bowler clips, the ICC refusal on all 38 runs, and no crashes on H.264.

### 9.3 Re-runs: correct fps, dedup and anchor

- **Correct capture fps** (`--capture-fps`, 13 clips): over the 11 scorable slow-motion and duplicated clips, release correct rose from 3 to 8 and refusals fell from 7 to 3 (the 3 left are all tracking failures). All three events were correct only on BUMRAH and the deduplicated LA_side clip. Among completes, back-foot landing was right on 3 of 8 and front-foot landing on 5 of 8. The cost: 9 to 14 metrics per clip, with velocity metrics graded "high" on an fps the user typed (BHUVI peak arm angular velocity 2938 [2537, 3260] °/s scales 1:1 with the guess). The override also hid RABADA's 31.5% duplicates by clearing `timebase_unreliable`.
- **Dedup ceiling test** (ffmpeg `mpdecimate`, then 30 fps; no user can do this today): LA_side became complete with all events correct by eye. RABADA still had 18.6% duplicates left, release about 50 ms late, and the knee limiter persisted.
- **Manual anchor** (`--anchor-xy`, plus `--arm right` on FIDEL): it fixed STEYN_front (right person, correct view, front-foot landing and release correct, back-foot landing 89 ms early, 8 metrics). FIDEL stayed on the post-frame-117 fragment. STREET was still refused. The anchor is a soft score term, not a hard constraint.

### 9.4 Calibration and view class

- **Two-wicket auto-calibration worked on 1 of 19 clips**: the repo's Steyn clip (fx 11,194 px, 9.8° FOV, camera 26.9 m back), which matches EXP-007's 11,400 px. It thresholds saturated yellow only (HSV hue 18 to 36) and needs both wickets in at least 3 sampled frames. It failed on FIDEL (far wicket out of view) and on red, orange or white stumps (STEYN_front, RABADA, SAMAMA, RPSINGH, NASEEM, BUMRAH, BHUVI).
- **The fallback** assumes a 55° FOV (615, 1229 or 1844 px by width): fine for a phone's main camera, 3 to 10 times off for broadcast telephoto and 2x or 3x phone lenses.
- **View class was wrong on 4 of 18**: ARCHER and IP5S flipped 180° (rear read as "front_behind_batter"), BUMRAH's front-45 broadcast view was called side-on, and STEYN_front was wrong because the wrong person was tracked. The LIKELY cause of the flips is that the stride-axis sign comes from a late-clip chest direction that rotates through the follow-through.
- **Panning** was flagged on 11 of 19, correctly for handheld and broadcast clips and wrongly for FIDEL's static tripod (mis-tracked boxes).
- **Codecs**: OpenCV on Linux decoded H.264, HEVC, AV1 and VP9; macOS decoding of HEVC and AV1 was not tested.
- **CLI and Studio share stage 0 and the pose stage**, so every tracking, time-base and calibration failure above also hits Studio uploads (LIKELY).

### 9.5 Recommended fixes, in the audit's order of value per effort

1. **Bowler selection and tracking (F2, F11, F12).** IoU-plus-appearance tracking with gap bridging; stitch non-overlapping fragments of the same person; score candidates from image-space evidence normalised by box height and drop the raw 3D path, travel and wrist-step terms; refuse when the track covers under about 90% of the back-foot to follow-through window or the bowler is under about 120 px; show the chosen person and make the anchor tap a hard constraint. Matrix row Q16.
2. **A known time base (F1, F4).** Infer slow motion from content (arm angular speed per container frame against the 1,500 to 2,500°/s real bowlers reach, or back-foot to release duration against Felton priors), propose a rate from 60, 120, 240, 480 or 960 and ask the user to confirm; read capture tags in the CLI; widen or suppress time-derived metrics on a guessed or unverified fps; drop irregular held frames; never let an override clear the unreliable flag. Rows Q17 and Q18.
3. **Foot contact in image space (F3).** 2D foot-keypoint vertical velocity plus a stationarity test, with tempo-scaled windows; later, a learned event spotter seeded with these 19 clips. Rows Q19 and Q14.
4. **Calibration beyond yellow stumps (F5, F6).** Any-colour stump shape detection, white crease lines, single-frame FOV and gravity or a 4-corner tap; mark metric-scale quantities unmeasurable on unknown telephoto; take the stride-axis sign from the back-foot to front-foot displacement. Rows Q20 and C2.
5. **Plausibility and limit gates (F7).** No value on a physical bound reported as a measurement; stature-relative release height checks; no limiters or drills on a borderline event or an unreliable time base. Row Q21.
6. **Honest failure messages (F8).** Name the cause and the fix ("Looks like slow motion: what fps was it filmed at?", "We lost the bowler at 3.9 s: tap the bowler"). Row Q22.
7. **A real-world regression set.** Local clips, nightly event error, refusal rate, wrong-person rate and the share of metrics reported on refused or borderline events. Row Q23.
8. **Small fixes (F9, F13).** Tighten the edited-time-base rule (held ratio of 8% or more, or a run of 4 or more, on the bowler region); route the CLI through the Studio analysis path including v5 metrics; keep a warm model. Rows Q18 and Q24.

The audit's guardrail note: automatic fps inference must stay labelled as an estimate with its uncertainty propagated, and nothing here touches the ICC refusal or the medical wording.

### 9.6 Who addresses what in v6

PipeTracking owns bowler selection and tracking (F2, F10, F11, F12; row Q16) and the real-world regression harness (row Q23). A later robustness agent owns capture-fps inference from content (F1; Q17), 2D foot contact (F3; Q19), any-colour stump calibration (F5; Q20), plausibility gates (F7; Q21) and cause-specific failure messages (F8; Q22). No owner has been named yet for irregular duplicate removal and the override flag (F4, F9; Q18), the view-class sign fix (F6; part of Q20), or the CLI and Studio path (F13, F14; Q24).
