# Seam

Seam is a local-first studio for analysing cricket fast bowling from phone video. It tracks the bowler in 3D, finds the key moments of the action, measures what the camera can honestly see, and shows every number with its likely range. When a number can't be measured from the clip, it says why and how to film it next time.

The repository and the Python package keep their earlier names, `SportsPostureAnalysis` and `bowling_biomech`. The name and the mark are explained in [docs/brand/README.md](docs/brand/README.md).

> **Project ledger:** [AGENTS.md](AGENTS.md) holds the engineering rules, the scientific guardrails and the experiment ledger (EXP-001 to EXP-016), updated after every experiment, audit and change.

![Seam ball review: a real side-on net clip, the front-foot landing step of the guided review open beside the video](docs/figures/seam_review.jpg)

## Demo film

A two-minute film walks through the studio on real clips: a slow-motion delivery by Brett Lee, then a second bowler's net sessions from upload to retest. Every screen in it is the running app, and every number is what the pipeline returned. The film itself is not in the repository. [scripts/demo_video/](scripts/demo_video/README.md) makes it, lists what was staged and carries the rights note for the footage.

![Six scenes from the demo film](docs/figures/seam_demo_scenes.jpg)

## Studio v7 "Paper"

Studio v7 (EXP-015) keeps the v6 analysis and rebuilds how you use it. A first-time walk through v6 found nine places in the navigation, about 40 controls on the ball page and a training page that stopped at "nothing clearly needs work". v7 changes four things:

- **One look.** The Vercel monochrome paper theme: black type on white, Geist Sans and Geist Mono, hairline rings, no shadows. Green means a good verdict or the bowling arm. Nothing else is coloured.
- **Four places.** Home, Balls, Improve and Progress, with "Analyse a ball" always in the corner. Home says what to do next: film, review, practise, retest.
- **A guided review of every ball.** Six steps, one per moment of the action. Each step seeks the video, shows the number with its likely range, says in one plain sentence what it means, lists what to look for, and links a drill. Sources sit behind an "Evidence" disclosure. The drawing tools, overlays, 3D view, charts and notes are all still there, grouped.
- **Improve, the section that teaches.** "Learn the action" explains the fast-bowling action in six lessons, each with a reference figure, your own frame at that moment, what to look for and drills. "Your eye" lets a bowler or coach record what they see on each check; it is kept apart from the measurements and never changes a verdict. One focus, a drill ladder and a retest make the plan.

Design and build contract: [docs/studio_v7_design.md](docs/studio_v7_design.md). The analysis itself is described in:
- [docs/research_landscape_v6.md](docs/research_landscape_v6.md): the research.
- [docs/studio_v6_product_spec.md](docs/studio_v6_product_spec.md): the v6 product spec, still the contract for everything v7 did not change.

**What you can do**
- **Film or upload.**
  - A film guide covers both setups: side-on at 120 to 240 fps for the body, and behind the stumps at 60 fps or more for the ball.
  - A live camera has a framing assistant (on-device pose, used for framing only), a status light and a chime.
  - Delay mode shows the nets N seconds late.
  - Hands-free capture marks each ball.
  - Multi-clip upload confirms the frame rate, and a calibration step lets you tap the crease corners.
  - You can scan a long net-session video and pick out each ball.
  - Two phones can be paired.
- **Review one ball.**
  - The ball page puts the video and the 3D view on one clock, with a transport, a timeline with phase bands, and a guided review that walks through the six moments.
  - Drawing tools anchor to joints. A frame-accurate kinogram, notes and voice-over lessons are included.
  - Every metric links to its moment and its dictionary entry.
- **Learn and practise.**
  - Six lessons on the action, each with a reference figure, your own frame, what to look for, common faults, and what the research does and does not show.
  - Record what you see with "Your eye", pick one focus, follow the drill ladder and film a retest.
- **Ball speed, line and length.**
  - Mark the bounce on a calibrated behind-the-stumps clip.
  - Speed comes from the release (pose) and the bounce (your tap) with a drag correction, and is always shown as a range.
  - An optional radar entry builds a field log of our estimate against your radar.
- **Compare.**
  - Side by side, synced at front-foot landing or release, or time-warped between the shared events so both clips reach each moment together.
  - Overlay with mirror and auto-align, a 3D ghost with difference heat, and a numbers table.
  - A change is called real only when it beats the measurement noise.
- **Track progress.**
  - Each metric over time with ranges and a personal baseline.
  - Session consistency: release-point cloud, pitch map, within-session drift.
  - One focus with a drill and a retest.
- **Manage workload.**
  - Age-group guidance from the ECB Fast Bowling Regulations 2025, the ECB safety guidelines and the Cricket Australia 2026 junior guidelines.
  - Rest days, the growth-spurt rule and a pain prompt that stops performance nudges.
  - No streaks.
- **Coach a squad.** A bowler grid with weekly status, focus and real changes, plus drill assignment, share links, a printable report, share cards and a 9:16 reel.

| Home (the next step for a returning bowler) | Learn the action |
|---|---|
| ![Home](docs/figures/seam_home.png) | ![Learn the action](docs/figures/seam_learn.png) |

| A lesson | The plan |
|---|---|
| ![Lesson](docs/figures/seam_lesson.png) | ![Plan](docs/figures/seam_plan.png) |

| 3D view | Compare |
|---|---|
| ![3D](docs/figures/seam_3d.png) | ![Compare](docs/figures/seam_compare.jpg) |

On a phone (Home, a review step, a lesson, the plan):

![Seam on a phone: Home, a review step, a lesson and the plan](docs/figures/seam_mobile.png)

## How the numbers stay honest

- **Every number shows its likely range, or a plain refusal with the fix.** "N/A" never appears.
- **Ranges include a literature accuracy floor.** For example:
  - knee about 7.9°
  - trunk and shoulder angles 17.6 to 28.9°
  - stride about 5.75% of height

  These come from published markerless-against-lab validations. Single-phone error is at least as large, so many real-clip numbers carry wide ranges.
- **Comparisons between balls from the same session and camera** use only the clip-specific error, because the shared error cancels.
- **Status words appear only when a sourced reference exists and the whole range clears it.** Otherwise the label is "Measured, no validated reference" or "Too uncertain to call".
- **The studio never gives:**
  - an elbow legality verdict (ICC rules need accredited 3D lab testing at 250 Hz or more);
  - a medical diagnosis or injury risk score;
  - a 0 to 100 composite score.
- **Synthetic benchmark coverage is not real-video accuracy.** No single-phone fast-bowling system, this one included, has been validated against lab capture yet.

## Quick start

```bash
# Python 3.12
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev,server]"

# Build the web UI once
cd web && npm install && npm run build && cd ..

# One command: builds the UI if needed and starts the studio on http://127.0.0.1:8000
bowling-biomech studio
```

- Sample balls are added in the background on first start. They are labelled "Sample", and the synthetic ones say "synthetic".
- To add the real public sample clips locally (for research use only, never redistributed), run `scripts/fetch_public_samples.sh` (needs `yt-dlp` and `ffmpeg`).
- The data folder is `~/.sportsposture/studio` unless `STUDIO_DATA_DIR` is set; an existing `./data/studio` is still used. See [docs/studio_server.md](docs/studio_server.md) for the data folder, security token, jobs, limits and frame-rate handling.

**Analysing new videos needs the 3D pose engine** (NLF, CUDA GPU):

```bash
# On the GPU machine (NLF weights are CC-BY-NC-4.0, non-commercial)
export NLF_MODEL_PATH=/path/to/nlf_l_multi.torchscript
bowling-biomech serve-gpu-worker --host 127.0.0.1 --port 8090

# On the laptop, through an SSH tunnel to that port
bowling-biomech studio --gpu-worker-url http://127.0.0.1:8090
```

**Command line** (the same analysis as the studio):

```bash
bowling-biomech analyze path/to/clip.mp4 --bowling-arm right --pitch-length 20.12 --height 1.85
```

## Architecture

**Backend** (`src/bowling_biomech/`):

| Stage | Modules | What it does |
|---|---|---|
| 0 | `stage0_audit.py`, `stage0_net_clipper.py` | Timebase checks: per-frame timestamps, variable frame rate, repeated frames, slow motion inferred from content. Also sharpness, camera motion, and net-session ball clipping. |
| 1 | `stage1_pitch_calibration.py`, `stage1_pan_tracker.py` | Pitch calibration: two-wicket, MCC landmarks and tap-to-calibrate, any-colour stump and crease detection, focal-length uncertainty, junior pitch lengths. Also a rotation-only pan check with a parallax test. |
| 2 | `stage2_nlf_3d.py`, `stage2_event_spotting.py`, `stage2_ball_flight.py`, `stage2_isb_anatomy.py`, `stage2_dual_sync_fusion.py` | 3D pose (NLF). A tracker using box overlap plus appearance, which selects the bowler from image-space evidence and gates on coverage and size. Event timing with 2D foot contact. Ball analytics by the anchor method. ISB anatomy. Two-phone sync and fusion. |
| 3 | `stage3_kinematics.py`, `stage3_v5_metrics.py`, `stage3_release_profile.py` | Kinematics: ground-plane feet, pelvis-relative trunk side bend, 3D segment angular velocities. Release profile: arm angle, hand height, release side and extension, knee change, run-up speed, phase durations. |
| 4 | `stage4_uncertainty.py` | Analytical uncertainty plus literature accuracy floors, `sigma_floor` and `sigma_random`, the same-setup change rule, the focal-length consistency gate and physical clamps. |
| 5 | `stage5_evaluator.py`, `workload_acwr.py`, `spell_analytics.py`, `metrics_dictionary.py`, `drills_library.py`, `action_guide.py`, `robustness_gates.py` | The verdict function, sourced references, workload rules, within-session drift, the metric dictionary, the drill library, the action guide (six phases, fourteen checkpoints), and the plausibility and refusal gates. |
| 6 | `stage6_coach_copilot.py`, `stage6_stroboscopic.py`, `stage6_visualizer.py` | A grounded copilot (numbers only through placeholders, one answer per clause), strobe images and reels. |

- **Server** (`src/bowling_biomech/server/`): FastAPI plus SQLite.
  - A per-install token, host and origin checks, persisted background jobs (202 plus polling), staged uploads, gzip and caching.
  - The v6 API: library, sessions, baseline, events, ball, thumbnails, dictionary, drills, plan, profile, squad, share links, exports, live sessions, voice-overs, recently deleted, radar field log.
  - The v7 additions: the action guide, the guided ball review, self-checks ("Your eye") and the next step.
- **GPU worker** (`gpu_worker/worker.py`): keeps NLF loaded, with a size-bounded cache.
- **Frontend** (`web/`): Vite, React 18, TypeScript, Tailwind on semantic tokens (one "Paper" theme plus a `stage` scope for controls over video), Geist Sans and Geist Mono, TanStack Query, three.js and React Three Fiber, d3-scale and d3-shape. MediaPipe Pose Landmarker Lite runs in Live camera only, for framing.

## Verification

- `pytest -q`: see the latest count in [AGENTS.md](AGENTS.md) section 3.
- Benchmarks (results in `docs/results/v6/`):
  - `validation/run_synthetic_benchmark.py` and `validation/validate_v5_modules.py`: the original synthetic benchmarks.
  - `validation/run_independent_benchmark.py`: a generator that shares no formulas with the extractor, with pose-like errors.
  - `validation/real_clip_regression.py`: real-clip ground truth for 20 public clips. The clips stay local; the harness needs the GPU.

## Documentation

- [docs/studio_v7_design.md](docs/studio_v7_design.md): design and build spec for v7 (theme, navigation, screens, the Improve section, backend additions).
- [docs/studio_v6_product_spec.md](docs/studio_v6_product_spec.md): product and engineering spec for v6.
- [docs/research_landscape_v6.md](docs/research_landscape_v6.md): consolidated research, feature matrix, real-video findings, sources.
- [docs/studio_server.md](docs/studio_server.md): running the studio server.
- [docs/independent_audit_and_improvements.md](docs/independent_audit_and_improvements.md): the EXP-007 audit.
- [docs/research_report.md](docs/research_report.md): the original biomechanics research report.
- [docs/brand/README.md](docs/brand/README.md): the name, the mark and the wordmark.
- [scripts/demo_video/README.md](scripts/demo_video/README.md): how the demo film is made and what in it was staged.

## Licences and notes

- **NLF pretrained weights:** CC-BY-NC-4.0 (non-commercial). Swap the weights before any commercial use.
- **MediaPipe Tasks Vision:** Apache-2.0. Its model loads from Google's CDN, and only in Live camera.
- **Ball flight:** the studio deliberately avoids fitting a 3D ball trajectory through the camera projection over many detections. US patent 11,615,540 B2 claims that method. This is a risk note, not legal advice.
- **Public sample clips:** used locally for research only and never committed.
- **Demo film footage:** the clips (Kolkata Knight Riders; the YouTube channel "Gaurav") are fetched locally by `scripts/demo_video/fetch_clips.py` and never committed. The figures in `docs/figures/` show single frames from them, as earlier figures showed frames from the sample clips. Ask the owners before publishing the film.
