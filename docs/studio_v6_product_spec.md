# Studio v6 product spec

Status: build contract for EXP-014. Every implementation agent reads this file first. If code and this spec disagree, this spec wins unless the integrator changes it.

Inputs, all from 2026-11-28 and 2026-11-29:
- Audits: UX (46 issues), server (31 findings, 4 P0), science (B1 to B27 re-verified, 32 new bugs, 4 P0), and a real-video audit on new public clips.
- Research: cricket products (43), throwing sports (40), coaching and video platforms (38), computer vision (ball tracking, calibration, live pose, 3D body), fast-bowling science 2020 to 2026, and user needs (about 12,500 reviews and comments).
- The consolidated feature matrix is in `docs/research_landscape_v6.md`.

## 1. Why v6

The v5 Studio is careful about honesty, but it fails in four ways that users notice:

1. It looks like an internal research tool. Every screen is a stack of equal-weight cards, labels are small grey monospace, the colours carry no meaning, and the 3D figure looks like a debug view. Five of nine sample thumbnails are the same tiny grey figure.
2. The workbench layout fights the user. The transport sits below the fold at 1440x900, 44% of the video pane is letterbox, the inspector is a nested scroller with its last cards hidden, and on phones the player scrolls away while you scrub.
3. Some numbers are wrong or unqualified. Kinogram tiles carry the wrong event label, release spread shows "0 cm" with no interval, "On track" is shown on a 4° to 37° range, the server invents an effort score, the workload limits misquote ECB and CA, spell drift pools balls from different cameras, and recompute deletes coach notes.
4. It lacks what bowlers and coaches ask for first: ball speed with an honest range, line and length, a capture check before analysis, event-synced compare, a personal baseline, hands-free net capture, delay mode, and a junior workload layer that follows the 2026 rules.

v6 keeps the validated science core and fixes the audit findings. The frontend is rebuilt on a new design system and IA. The features below are built for real, end to end.

## 2. Product principles

1. **The athlete's video is the hero.** The interface recedes, and video plus overlays fill the screen.
2. **One clock.** Video, 3D, charts, metrics and drawings all follow one playhead.
3. **Every number carries its range, or a refusal says why and how to fix it.** "N/A" never appears, and neither does a bare number.
4. **Verdicts must clear their interval.** "Strong", "Watch" or "Focus" appears only when the interval clears a sourced threshold. Otherwise the UI says "Measured, no validated reference" or "Too uncertain to call".
5. **One thing to work on.** Show one focus, tied to a frame, with one drill and a retest date.
6. **Compare the bowler with themselves first.** Literature archetypes are references, never templates. Real players are never used as ghosts.
7. **Capture quality decides everything.** Check the clip before analysis, show the calibration overlay, and let the user correct it.
8. **Local first and private by default.** No account is needed, there are no delivery caps, and export is always available.
9. **Plain cricket language by default.** A Research view toggle shows acronyms, raw keys, conventions and citations.
10. **Never** give an elbow legality verdict, an injury diagnosis or risk score, a 0 to 100 composite, a streak, or a public leaderboard for juniors.

## 3. Users and core loops

| Persona | Main job | First need |
|---|---|---|
| Junior bowler (12 to 18) | Bowl faster, look good on video, stay within limits | Pace with a range, one clear focus, safe workload |
| Club bowler | Fix one thing, check whether it is improving | Own-baseline compare, retest |
| Academy coach | Review many balls quickly, annotate, assign work, watch workload | Library, fast workbench, notes and drawings, squad view, share |
| Parent | Know the workload is safe | Age-group guidance, rest days, pain prompt |
| Analyst | Trust and export the numbers | Intervals, definitions, CSV and JSON, research view |

Loops:
- **Session loop:** film the nets, auto-clip balls, analyse in a batch, read the session summary (consistency, drift, ball count), open one ball, annotate, assign a drill.
- **Weekly loop:** workload against age-group guidance, focus and retest, progress against the bowler's own baseline.

## 4. Vocabulary

Use these words everywhere in the UI.
- **Ball:** one analysed delivery clip. Never "delivery" in buttons or headings. "Delivery stride" is fine.
- **Session:** the balls filmed on one day at one place (nets or match).
- **Bowler**, **Squad** (a coach's bowlers).
- Events, plain names first:

  | Plain name | Research view |
  |---|---|
  | back-foot landing | BFC |
  | front-foot landing | FFC |
  | arm horizontal | UAH |
  | release | BR |
  | follow-through | FT |

- Views: **side-on**, **behind the bowler**, **front-on**, **two phones (fused)**.
- Capture grades: **Clear**, **Fair**, **Rough**, **Unusable**.
- Words never used: illegal, chucking, invalid, diagnosis, injury risk, score out of 100, streak.

## 5. Information architecture and routes

Hash routes with real `<a href>` links (middle-click and open-in-new-tab work). Each route sets `document.title` (for example "Ball 3, 25 Nov nets · SPA").

| Route | Screen |
|---|---|
| `#/` | Home: today for the current bowler, or onboarding |
| `#/library` | Library: sessions, then balls. Query: `view=sessions\|balls`, filters, `q` |
| `#/session/:id` | Session summary |
| `#/ball/:id` | Ball workbench. Query: `t` (frame), `tab=summary\|metrics\|moments\|ball\|notes`, `mode=video\|split\|3d\|moments` |
| `#/ball/:id/report` | Printable report (light theme) |
| `#/compare` | Compare. Query: `a`, `b`, `ref` (archetype id), `mode=side\|overlay\|3d\|numbers`, `sync=ffc\|br\|warp` |
| `#/progress` | Progress. Query: `metric`, `view`, `range` |
| `#/train` | Focus, drills, plan. Query: `drill` |
| `#/workload` | Workload. Anchor `#log` opens the logger |
| `#/squad` | Squad (coach) |
| `#/capture` | Capture hub. Query: `mode=guide\|live\|delay\|upload\|net\|dual` |
| `#/settings` | Settings. Query: `section=profile\|pitch\|units\|appearance\|privacy\|data\|deleted\|engine\|about` |
| `#/help` | Help. Query: `section=metrics\|shortcuts\|filming\|honesty\|faq` |
| `#/help/metric/:key` | One metric dictionary entry |
| `#/share/:token` | Read-only shared ball (no navigation chrome) |

Old v5 routes (`#/d/:id`, `#/deliveries`, `#/spell`, `#/practice`, `#/upload`, `#/card/:id`) redirect to their v6 equivalent.

Current bowler: stored in `localStorage` (`spa.v6.bowler`). Every bowler-scoped page reads it, and the switcher changes it.

### App shell

- **Desktop (1024 px and wider):** a left rail that is 240 px expanded or 72 px collapsed, with the collapse state stored.
  - Top of the rail: wordmark, then a primary "New analysis" button (accent) that links to `#/capture`.
  - Rail items: Home, Library, Compare, Progress, Train, Workload, Squad.
  - Rail bottom: Help, Settings, engine status dot (GPU ready, CPU only, offline).
  - Top bar (56 px) inside the content area: page title or breadcrumbs, the bowler switcher, and a command palette button (Cmd/Ctrl+K).
- **Tablet (768 to 1023 px):** the collapsed rail.
- **Phone (under 768 px):**
  - Header (52 px): back or title, plus the bowler avatar button, which opens a bowler sheet.
  - Bottom tab bar (64 px plus safe area): Home, Library, a raised accent Film button in the centre (`#/capture`), Progress, More.
  - More opens a sheet with Compare, Train, Workload, Squad, Help and Settings.
  - No floating buttons. Pages pad their bottom by the tab bar height.
- **Bowler switcher:** avatar initials, name, arm badge (R or L) and age band. It opens a menu or sheet with search, the bowler list, "Add bowler" and "Manage squad".
- **Command palette:** fuzzy search over balls, sessions, bowlers, metrics (opens the dictionary entry) and actions (New analysis, Log balls, Toggle theme, Toggle research view).
- **Toasts:** bottom right on desktop, top on phones. They are used for saved, undo, export ready (with a download link) and errors in plain words.

## 6. Design system: "Floodlight"

Dark is the default because it makes video and coloured overlays stand out. Daylight (light) and Outdoor (high contrast) are full themes on the same semantic tokens. Reports and printed pages always use Daylight.

### 6.1 Colour tokens

CSS variables live on `:root[data-theme=...]`. Tailwind maps semantic names to them (`bg-surface-2`, `text-ink-2`, `border-line-2` and so on). **No raw hex values in components.** The canvas and three.js code read the same values from `web/src/ui/tokens.ts`.

| Token | Floodlight (dark) | Daylight | Outdoor |
|---|---|---|---|
| `--bg-0` app background | `#07090C` | `#F3F4F6` | `#FFFFFF` |
| `--bg-1` page | `#0C0F13` | `#F8F9FA` | `#FFFFFF` |
| `--bg-2` card | `#12161B` | `#FFFFFF` | `#FFFFFF` |
| `--bg-3` raised, input, popover | `#191E25` | `#F1F3F5` | `#F2F2F2` |
| `--bg-4` selected, pressed | `#222833` | `#E6E9ED` | `#E0E0E0` |
| `--line-1` hairline | `#1E242C` | `#ECEEF1` | `#BDBDBD` |
| `--line-2` border | `#2A313B` | `#DDE1E6` | `#757575` |
| `--line-3` strong border | `#39424E` | `#C3C9D1` | `#212121` |
| `--ink-1` primary text | `#F3F5F8` | `#0E1116` | `#000000` |
| `--ink-2` secondary text | `#B4BCC8` | `#3C4450` | `#1A1A1A` |
| `--ink-3` tertiary text, at least 4.5:1 on bg-2 | `#828C9A` | `#5D6674` | `#333333` |
| `--ink-4` disabled | `#5A6370` | `#9AA2AE` | `#6E6E6E` |
| `--accent` brand "volt" fill | `#D4F65A` | `#D4F65A` | `#C6EE2C` |
| `--accent-ink` text on accent | `#0A0D04` | `#0A0D04` | `#000000` |
| `--accent-line` accent as text or line | `#D4F65A` | `#4F6B00` | `#3B5200` |
| `--accent-soft` accent wash | `rgba(212,246,90,0.12)` | `rgba(79,107,0,0.10)` | `rgba(59,82,0,0.14)` |
| `--focus` focus ring | `#D4F65A` | `#4F6B00` | `#000000` |
| `--info` | `#6CB6FF` | `#1D6FD1` | `#0B4FA8` |
| `--positive` | `#3DD68C` | `#14804A` | `#0B6B38` |
| `--warning` | `#F5B83D` | `#A86400` | `#7A4800` |
| `--negative` (errors and data-quality failures only) | `#FF6B6B` | `#C62828` | `#A00000` |

Accent use is limited to the primary button, the playhead, the active nav item, the selected state, the focus ring and key highlights. It is never a status colour.

**Data colours** are the same in every theme apart from the Daylight and Outdoor variants shown second:

| Role | Floodlight | Daylight/Outdoor |
|---|---|---|
| Legs and pelvis | `#2DD4BF` | `#0F9488` |
| Trunk and shoulders | `#60A5FA` | `#2563EB` |
| Bowling arm | `#FBBF24` | `#C77700` |
| Bowling wrist and hand | `#FB7185` | `#E11D48` |
| Lead arm | `#A78BFA` | `#7C3AED` |
| Head | `#E2E8F0` | `#334155` |
| Centre of mass | `#F0ABFC` | `#A21CAF` |
| Ball path | `#FFFFFF` with a soft glow | `#111827` |
| Reference ghost | `#22D3EE`, dashed or wireframe | `#0891B2` |
| User drawings | `#E879F9` | `#C026D3` |

**Status ramp.** Each status always comes as colour plus icon plus word, never colour alone.

| Status | Colour (Floodlight) | Icon (lucide) | Word |
|---|---|---|---|
| strong | `--positive` | `circle-check` | Strong |
| on_track | `#8FA3BF` | `circle-dot` | On track |
| watch | `--warning` | `triangle-alert` | Watch |
| focus | `#FF8A5B` | `crosshair` | Focus |
| no_reference | `--ink-3` | `ruler` | Measured, no validated reference |
| uncertain | `--ink-3` | `circle-help` | Too uncertain to call |
| not_visible | `--ink-4` | `eye-off` | Not measured |

### 6.2 Type

- Fonts are vendored with npm, with no Google Fonts request: `@fontsource-variable/inter` for UI text and `@fontsource-variable/jetbrains-mono` for timecodes, frame numbers and code.
- Numbers always use `font-variant-numeric: tabular-nums`.
- The minimum size is 12 px. Body text is 14 px on desktop and 15 px on phones. Outdoor raises everything by one step.

| Token | Size / line height | Weight | Tracking | Use |
|---|---|---|---|---|
| `text-caption` | 12/16 | 500 | 0 | meta lines, axis labels |
| `text-label` | 12/16 | 600 | 0.06em uppercase | at most one eyebrow per card |
| `text-sm` | 13/18 | 400 | 0 | dense lists |
| `text-base` | 14/20 | 400 | 0 | body |
| `text-lg` | 16/24 | 500 | 0 | card titles |
| `text-title` | 20/28 | 600 | -0.01em | section titles |
| `text-headline` | 28/34 | 650 | -0.015em | page titles |
| `text-display` | 40/44 | 650 | -0.02em | hero numbers |
| `text-display-xl` | 56/60 | 700 | -0.03em | one hero number per screen at most |

### 6.3 Space, shape, depth and motion

- 4 px grid. Page gutter 24 px on desktop and 16 px on phones. Content max width is 1440 px, except the workbench and compare, which run full width.
- Radii: 6 px (chips, small controls), 10 px (buttons, inputs), 14 px (cards), 20 px (sheets, hero media), full (pills, avatars).
- Cards are `bg-2` with a 1 px `line-1` border and an inset 1 px top highlight (`rgba(255,255,255,0.03)` in Floodlight). Popovers and sheets are `bg-3` with the shadow `0 16px 40px rgba(0,0,0,0.45)`. Daylight cards use `0 1px 2px rgba(16,24,40,0.06)`.
- Motion:

  | Token | Duration | Use |
  |---|---|---|
  | fast | 120 ms | hover, press |
  | base | 200 ms | tabs, menus, toasts |
  | slow | 320 ms | sheets, camera tweens |

  The easing curve is `cubic-bezier(0.2, 0, 0, 1)`. Numbers count up over 400 ms on first load. Everything respects `prefers-reduced-motion`: no count-up, no tweens, no autoplay.
- Icons: `lucide-react`, 16 px in dense UI and 20 px in nav, stroke 1.75.

### 6.4 Component inventory (`web/src/ui/`)

Each component is keyboard-usable, has visible focus, and has at least 44 px touch targets on coarse pointers.

- **Actions:**
  - `Button` (primary accent, secondary, ghost, danger; sizes sm, md, lg; loading state)
  - `IconButton` (with an aria-label prop that is required)
  - `ButtonGroup`, `Segmented`
  - `Toggle`, `Switch`
- **Inputs:** `Input`, `Textarea`, `Select` (native, styled), `Combobox` (searchable), `Slider`, `NumberStepper`, `Checkbox`, `Radio`.
- **Containers:** `Card` (with `CardHeader`, `CardBody`), `Panel`, `Section`, `Divider`, `Tabs` (roving tabindex, URL-bindable), `Accordion`.
- **Overlays:** `Menu`, `Popover`, `Tooltip`, `Dialog`, `Sheet`.
  - They share one layer manager. All of them close on outside click and on Escape, return focus to the trigger, and support arrow-key navigation.
  - `Dialog` and `Sheet` trap focus and make the background inert.
- **Feedback:** `Toast` (with an action, such as Undo), `Skeleton`, `Spinner`, `ProgressBar`, `EmptyState` (icon, title, body, one action), `ErrorState` (plain message, retry).
- **Identity:** `Avatar` (initials), `ArmBadge`, `Kbd`, `Tag` (removable).
- **Data honesty primitives:**
  - `MetricValue`: value, unit and interval text "likely 27 to 65°" in `ink-2` at the same visual weight as a subtitle, never as grey fine print. Variants: hero, tile, row.
  - `IntervalBar`: track, then an optional reference band (labelled with source and n on hover), then the measured interval as a capsule, then the point tick. It handles one-sided intervals ("at most 3 cm") and clamps to physical bounds.
  - `StatusBadge`: the ramp in 6.1.
  - `ViewQuality`: four signal bars plus the grade word.
  - `Refusal`: the reason plus an "How to unlock" link that opens the film guide at the right section.
  - `ChangeBadge`: "Changed: up 6°" or "No detectable change". It takes both intervals and decides with the combined-uncertainty rule in section 9.
- **Charts** (custom SVG on `d3-scale` and `d3-shape`):
  - `ChartFrame` (axes at 12 px minimum, gridlines, an event line layer and a playhead layer)
  - `TimeSeries` (lines with a sigma band)
  - `IntervalDots` (per-ball dots with whiskers)
  - `SmallMultiples`
  - `Sparkline` (no axes; tooltip only)
  - `ScatterEllipse` (points with per-point and group 95% ellipses)
  - `PitchMap` (bounce points on a to-scale pitch, with length bands)
  - `StackedPhaseBar`
  - `KinematicLanes`

### 6.5 Layout patterns

- **One hero per screen:** a video, one number or one chart. Everything else follows in order of importance.
- **Lists over card soup.** Dense metric lists use rows, not tiles.
- Empty, loading and error states are designed for every data view.

## 7. Screen contracts

Each screen lists its data sources and its states (loading, empty, error, sample data). In the API column, "new" means added by the backend wave (section 10).

### 7.1 Home `#/`

- **No bowler yet:** three-step onboarding.
  1. Create a bowler: name, arm, age band, and optional height.
  2. How to film: three large cards for side-on, behind the bowler, and both. Each shows the setup diagram.
  3. Upload a first clip, or explore the sample balls.
- **With data:**
  - Header: "Good evening, Sam" and the bowler switcher.
  - Hero: the latest session. It shows a muted looping poster of the best clip, the date, ball count, view, the one focus (or "Nothing clearly needs work in what this view measures") and two key numbers with ranges. Its action is Open session.
  - **This week:** balls and bowling days against the age-group guideline, with rest days shown. It links to Workload.
  - **Your focus:** the focus, the drill and the retest due date. It links to Train.
  - **Recent balls:** a carousel of thumbnails, labels and two metric chips.
  - **Your baseline:** three or four metric tiles, each with a `ChangeBadge` against the previous 30 days.
  - **Film better:** one tip taken from the latest capture issues.
  - Samples appear only in a clearly labelled "Sample balls" row. A sample never takes a real player's name.
- APIs: `GET /api/overview` (extended), `GET /api/bowlers/{id}/progress`, `GET /api/bowlers/{id}/workload`.

### 7.2 Library `#/library`

- Toolbar:
  - Search.
  - Filter menus: bowler (only when there are several), view, capture grade, tags, has speed, date range. A visible Clear button appears when any filter is set.
  - Sort: newest, oldest, grade.
  - Group toggle: Sessions or All balls.
- Session header: date, label, ball count, view, fps, and the actions Open session and Compare two.
- Ball card:
  - Thumbnail: a real frame at release, cropped to the bowler box.
  - Label, time, tag chips, and the `ViewQuality` glyph (it has a tooltip legend).
  - Two key numbers with ranges, plus speed when measured.
  - A checkbox for multi-select. The action bar offers Compare (exactly two), Tag, Export and Delete (soft).
- A Recently deleted link at the bottom.
- APIs: `GET /api/library` (new), `PATCH /api/deliveries/{id}` (tags, label), `DELETE /api/deliveries/{id}` (soft), `POST /api/deliveries/{id}/restore` (new).

### 7.3 Session `#/session/:id`

- Header: an editable label, date, bowler, balls, view and fps. Actions: Add balls, Export session report, Delete.
- Hero: a consistency panel.
  - Release-point cloud: per-ball ellipses and a session 95% ellipse. Tapping a point opens that ball.
  - Pitch map, when ball data exists.
  - Speed strip with intervals.
  - Front-foot landing against the crease, when calibrated.
- **Spell drift:** small multiples per metric in ball order, with per-ball intervals. A within-session trend is called "real drift" only when its interval excludes zero. Otherwise it reads "No detectable drift". There is no pooling across sessions or cameras.
- Ball grid.
- Workload: "Count these N balls toward this week?", with confirm and undo.
- API (new): `GET /api/sessions/{id}/summary`.

### 7.4 Ball workbench `#/ball/:id`

See section 8.

### 7.5 Compare `#/compare`

- Pickers for A and B open a combobox over the library, with quick picks: same session, previous ball, the bowler's best measured ball for a chosen metric, and a literature archetype (labelled "Reference model, not a real player").
- Modes:
  - **Side by side.**
    - Sync on front-foot landing or release.
    - **Time-warp:** clip B's time is mapped piecewise-linearly between the shared events (back-foot landing, front-foot landing, release, follow-through), so both reach every event together. A "Time-warped" badge shows, along with each phase's duration ratio.
    - Linked speed, and mixed fps handled.
  - **Overlay.** B is drawn over A with an opacity slider. Mirror is offered only when the arms differ, and is on by default then. B auto-aligns on the pelvis or the front foot, with a manual nudge and reset.
  - **3D.** A is drawn solid and B as a cyan wireframe ghost. Each can be toggled. "Difference" colours each segment by its angle change, but only beyond the noise.
  - **Numbers.** A delta table with `ChangeBadge`, plus phase-duration ratios.
- The legend text follows the sync mode.
- APIs: `GET /api/compare?a=&b=` (extended with the real-change test), `GET /api/archetypes`.

### 7.6 Progress `#/progress`

- Filters: view (metrics depend on the view) and date range.
- Overview: small multiples of the key metrics. Each has per-ball dots with whiskers, session means, a baseline band (the last N sessions) and `ChangeBadge` annotations.
- Metric explorer: pick any metric to see a large chart, an eligibility note ("needs 3 measured balls from side-on"), its definition and its source.
- Personal bests only where "more" is clearly better, such as ball speed. They read "best measured: 128 km/h, likely 124 to 132". For the U13 and U15 age bands there is no PB banner or celebration by default (ResearchUserNeeds): speed history stays visible as plain data with ranges. Settings has an opt-in.
- Season recap: sessions filmed, balls analysed, rest days kept, drills logged. These are process stats, not scores.
- API: `GET /api/bowlers/{id}/progress` (extended: every metric, newest first, eligibility).

### 7.7 Train `#/train`

- **Current focus**, chosen only from a measured metric whose interval clears a sourced threshold. It includes:
  - a link to the exact moment in the clip;
  - a drill card with an animated SVG schematic, steps, constraints and cues;
  - an exit criterion ("5 good reps in a row");
  - a rep logger;
  - a retest prompt (same view), with the retest result as a `ChangeBadge`.
- **Drill library:** filters by body area and level (L1 to L4). General warm-ups sit in a separate, clearly labelled group, so per-ball copy and hub copy agree.
- **This week's plan:** planned bowling days and drills, checked against the workload guideline.
- A coach can assign a focus or drill in squad mode.
- APIs (new): `GET /api/drills`, `GET/POST /api/bowlers/{id}/plan`, `POST /api/bowlers/{id}/plan/log`.

### 7.8 Workload `#/workload`

- **Age-group guidance comes first:** ECB and CA tables for the bowler's age band (balls or overs per spell and per day, days per week, rest days), each with its source and date. It also notes the growth-spurt rule and the ramp after a break.
- **This week:** balls per day, spells, bowling days and rest days, with "within" or "over" in plain words.
- **Logger:**
  - Fields: date, balls (pre-filled from sessions, with confirm), spells, intensity (optional) and RPE (optional, with null allowed).
  - Lower-back soreness (optional).
  - "Pain when bowling": a yes answer stops every performance nudge and shows the referral text.
  - After a log, the Undo toast replaces the armed button.
- A month calendar heatmap.
- ACWR is secondary and collapsed. It appears only after 28 days of data and always with its caveats.
- There are no streaks. The page celebrates rest days kept and adherence to the plan.
- API: `GET/POST/DELETE /api/bowlers/{id}/workload` (rules corrected).

### 7.9 Squad `#/squad`

- A grid of bowler cards. Each shows the avatar, name, arm and age band; the last session; balls this week against the guideline; the current focus; trend arrows (only for real changes); and a pain flag, which shows "Check in with this bowler" and never a diagnosis.
- Actions: add a bowler, assign a focus or drill, open a bowler (this sets the current bowler and goes to Home).
- API (new): `GET /api/squad`.

### 7.10 Capture `#/capture`

There are six modes, plus a step that every upload goes through.

- **Film guide.**
  - Two full-width setup diagrams: side-on at 120 to 240 fps for the body, and behind the bowler at 60 fps or more for the ball. Each gives distances, heights and lens settings.
  - A checklist, and a "what each setup unlocks" table.
  - Junior pitch lengths, and ways to calibrate without stumps (cones at measured distances).
- **Live camera.**
  - The camera comes from `getUserMedia`.
  - The framing assistant runs MediaPipe Pose Landmarker Lite, lazy-loaded from its CDN, for framing only.
  - A status light at top centre shows Standby, Ready or Captured, with a chime.
  - The screen also shows how much of the frame the bowler fills, with move-back or move-closer hints, and the real fps.
  - A level gauge appears only when `DeviceOrientationEvent` gives readings.
  - Joint angles and speeds are never shown live.
  - Recording modes:
    - Single clip.
    - Hands-free: continuous recording with ball marks from a motion or pose trigger. On stop, one file plus the marks goes to the server for slicing.
- **Delay mode.** The live feed is shown N seconds late (5, 10, 15 or 30), with an optional quad view. It is a frame ring buffer at 640x360 JPEG, and its memory is capped.
- **Upload clips.**
  - Drag and drop several files.
  - Per file: bowler, label, view hint, fps (slow-motion is auto-detected and editable), pitch length preset (22 yards by default, 16 to 21 yards for juniors) and trim.
  - Every clip then goes through the calibration step below.
  - Progress comes from real jobs (202 plus polling), with plain-language errors and a fix for each.
- **Calibration step.** After upload and before metrics unlock, the user sees the fitted stumps and creases drawn over a frame. They confirm, or tap 4 or more points.
- **Net session.** Upload a long video, scan it, get candidate balls with thumbnails, select some, and analyse them as a batch.
- **Two phones.** Pick the side-on clip and the behind clip of the same ball, sync them, and run a fused analysis. The screen explains each phone's role. Guards reject the same clip twice, clips from different bowlers, and cameras that are near-collinear.
- APIs: the existing upload, scan and fuse endpoints (hardened), `GET /api/jobs/{id}` (real), and new `POST /api/bowlers/{id}/sessions/live` (one file plus marks).

### 7.11 Reports and sharing

- `#/ball/:id/report`: a light A4 printable page.
  - Header, capture info and the key numbers with intervals.
  - Moments strip, focus and drill.
  - A plain metric table and the notes.
  - Guardrail notices, once.
  - Print or save as PDF.
- Share card PNG (1080x1350) and story (1080x1920), drawn client-side on canvas. Ranges and caveats sit inside the crop-safe area. The privacy setting "hide names on shares" defaults to on for juniors.
- Reel MP4: rendered on the server. A toast offers a download link, so there are no popups after an await.
- CSV and JSON per ball and per session. The full data export (zip) lives in Settings.
- A read-only share link with an expiring token, viewable at `#/share/:token`. It works wherever the studio is reachable.

### 7.12 Settings and Help

- **Settings sections:**
  - Profile, per bowler: name, arm, age band, optional height (used for stride as % of height), default pitch length.
  - Units: km/h or mph, m or ft.
  - Appearance: Floodlight, Daylight or Outdoor.
  - Research view.
  - Privacy: hide names on shares.
  - Data: export everything, Recently deleted (30 days), delete bowler.
  - Engine: GPU worker status.
  - About: version, licences including the NLF CC-BY-NC-4.0 weights note, and the guardrails.
- **Help:**
  - The metric dictionary, generated from `GET /api/metrics/dictionary`. Each entry gives the definition, sign convention per arm, the views that can measure it, the interval method, suppression rules, the reference band with source and n, and citations.
  - Keyboard shortcuts.
  - The film guide.
  - An Honesty page: how ranges work, what we refuse and why (ICC elbow, injury, composites), and the speed method. It includes a **field log** built from the user's own radar readings (Ball tab, optional "Radar speed" entry): n, bias, mean absolute error, SD and speed range, in the style of the Clean Bowled log. With no entries it says so.
  - FAQ.

## 8. Workbench in detail

### 8.1 Layout

Desktop at 1280 px and wider: the shell is a fixed height of `100dvh` and the page never scrolls.

```
TopBar 56: back · "Ball 3 · Tue 25 Nov nets" · view, fps and grade chips · Compare · Share · More
┌──────────────────────────────── stage (flex) ───────────────────────┬─ inspector 400 ─┐
│ Mode: Video | Video+3D | 3D | Moments      overlay chips (top right) │ Tabs:           │
│ Tool dock (left edge, vertical, translucent)                         │ Summary Metrics │
│                                                                      │ Moments Ball    │
│                                                                      │ Notes           │
├──────────── transport 48 ────────────────────────────────────────────┤ (only this      │
│ step back · play · step fwd · speed · loop · event chips · readout   │  column scrolls)│
├──────────── timeline 64 ─────────────────────────────────────────────┤                 │
│ filmstrip, phase bands, event markers, playhead                      │                 │
├──────────── charts drawer (collapsed 32, open 220) ──────────────────┤                 │
│ Angles | Sequence | Phases                                           │                 │
└──────────────────────────────────────────────────────────────────────┴─────────────────┘
```

Between 768 and 1279 px, the inspector becomes a right sheet that slides over the stage (toggle button). On phones the layout is:
- header;
- a **sticky** player at full width, with its aspect kept;
- a sticky transport under it (play, step, speed, event chips that scroll sideways);
- a scrubber;
- segmented tabs, followed by the scrolling content;
- a "Tools" button that opens a bottom sheet with the drawing tools.

Keyboard hints are hidden on coarse pointers.

**Stage sizing:** the video fits the pane by aspect ratio, with no letterbox inside the pane where the layout can avoid it. In Video+3D mode the video pane takes its aspect-fit width at full stage height and 3D takes the rest (at least 320 px, otherwise the panes stack).

**Unusable clip:** the stage shows the raw video and a panel explaining why it could not be analysed and how to refilm it. 3D, skeleton and metrics are hidden.

### 8.2 Overlays on video (canvas)

- **Skeleton:** in the data colours. Line width scales with the stage. Joints have a dark outline. Low-confidence or out-of-frame joints are drawn dashed or faded.
- **Angle chips:** only for measured metrics at the current moment. Each chip is solid and labels are placed with collision avoidance.
- **Trails:** wrist, head and centre of mass. Segments fade with joint sigma and are hidden where sigma passes a threshold, with a small "trail hidden: tracking too noisy" note.
- **Calibration:** projected stumps and creases, only when calibrated (toggle).
- **Ball:** the detected or marked ball positions, the bounce marker and the release anchor. We never draw a fitted 3D flight path as if it were measured.
- **Drawings:**
  - Tools: select, line, angle (three points), circle, arrow, freehand, text, spotlight, magnifier, ruler (calibrated metres), plumb line (calibrated gravity).
  - Points snap to joints within 22 px. **Drawings anchored to joints follow them across frames.**
  - A drawing belongs to one frame or is pinned to all. Undo and redo are available.
  - Each drawing has one solid readout chip, placed with collision avoidance.
- **Elbow guardrail:** when an angle's vertex is the bowling-arm elbow (from a snap or a joint tap), show no number. Show "Bowling-arm elbow: not measured from video. Elbow assessment needs accredited 3D lab testing." For every other joint triplet, show the 3D angle with its interval, and the 2D drawn angle labelled "drawn".

### 8.3 3D viewer

- **Art direction:** a studio mannequin.
  - Matte, warm off-white body (`#E9E6E0` in Floodlight with soft key and rim lights), smooth tapered limbs (lathe or capsule profiles), and a proper head, neck, hands and feet.
  - Segment colours appear only as thin accent bands at the joints and on the bowling forearm and hand.
  - Contact shadow and soft ambient occlusion.
- **Pitch:**
  - Calibrated clips get a procedural turf strip (mowing stripes), to-scale white creases, and stumps and bails that follow Law 8.
  - Uncalibrated clips get a bowler-centred studio floor with a 1 m grid and the "Pitch not calibrated" chip.
  - Fog to the horizon on both.
- **Cameras:** Side-on, Behind, Front, Top, Bowling-arm side and Match (the calibrated camera pose).
  - Every preset frames the body's bounding sphere.
  - The bowling-arm camera uses a near-plane offset so it never sits inside the body.
  - Presets tween over 320 ms.
- **Ghost:** a cyan wireframe or dashed outline, with A and B each togglable and an optional difference heat.
- **Uncertainty:** optional sigma spheres.
- **Performance:**
  - `frameloop="demand"` with `invalidate()` on frame changes.
  - Explicit three.js imports.
  - The chunk is lazy-loaded and never mounted on Home before interaction or visibility.
- **Unusable clips:** no body.

### 8.4 Inspector tabs

1. **Summary.**
   - Capture card: view, fps, grade with reasons, and "This view measures N of M". It lists what is unlocked by refilming, and how.
   - The one focus (or none), with a "See it" button that seeks and highlights the joints.
   - Key numbers: three to six `MetricValue` tiles. Tapping one seeks to its moment.
   - "Against your baseline": small multiples of four metrics against the last N balls from the same view, each with a `ChangeBadge`.
   - Drill suggestion.
2. **Metrics.** Grouped by phase: Run-up, Back-foot landing, Front-foot landing, Release, Follow-through, Ball, Timing.
   - Each row shows the plain name, the value with `IntervalBar`, `ViewQuality`, a status badge (only with a sourced reference), a seek button and an info popover (definition, convention for this arm, interval method, which views can measure it, source).
   - Suppressed rows use `Refusal`.
   - Research view adds the raw keys and the extra columns.
   - The elbow legality row is always present: "Elbow legality: not assessed. ICC rules need accredited 3D lab testing (at least 250 Hz optical motion capture)."
3. **Moments.**
   - Key positions at back-foot landing, front-foot landing, arm horizontal, release and follow-through, as tiles cropped to the bowler's box.
   - **Key events are never moved:** when two events share a frame, the tile carries both labels.
   - An eight-frame kinogram with a ±1 frame nudge per cell, exportable as PNG.
4. **Ball.**
   - Speed (an interval, or a refusal with its reason), length and line (position on a small pitch map), release profile (height, side, extension) and arm angle.
   - An optional "Radar speed" entry (km/h or mph per settings), stored per ball. It feeds the field log on the Honesty page and is never used to correct our own estimate.
   - A "Read aloud" button on the Summary tab uses the browser's local `speechSynthesis` to read the focus and key numbers with their ranges (useful in the nets).
   - "Mark the bounce": step to the bounce frame and tap the ball. An auto-suggested candidate is shown for the user to confirm.
   - The requirements (fps, calibration, view) are shown up front.
5. **Notes.**
   - Text notes pinned to frames, and voice notes.
   - **Voice-over lessons:** record the stage canvas plus the microphone with `MediaRecorder` into a WebM. They can be paused and saved to the ball.
   - A list of drawings that jumps to each frame.
   - Tags: stock, bouncer, yorker, slower, other, and nets or match.
   - Coach notes survive every recompute.

### 8.5 Transport, timeline and events

- **Transport:** play and pause, step ±1 (Shift for ±5), speed (0.1, 0.25, 0.5, 1), loop in and out (I and O), event chips, and previous or next event (`[` and `]`).
  - Readout: "+12 ms from release". Research view also shows the frame number.
- **Timeline:**
  - A filmstrip from server frame JPEGs, with phase bands coloured and event markers drawn as diamonds.
  - It auto-zooms to the delivery stride, and a lens button shows the whole clip.
  - The mouse wheel over the stage steps one frame per notch. Alt+drag on the stage scrubs.
- **Check events:** a guided review.
  - The app proposes each event in turn. Enter accepts it and the arrow keys nudge it.
  - Save recomputes. The original is kept and the edit is logged.
  - A toast confirms: "Metrics updated with your event edits".
- **Keymap:** one registry, scoped to the workbench region. It never fires while focus is on an input, button, link, tab or slider. `?` opens the overlay.

  | Key | Action |
  |---|---|
  | Space | play or pause |
  | ← → and `,` `.` | step 1 frame (Shift: 5) |
  | J K L | shuttle |
  | `[` `]` | previous or next event |
  | Alt+1 to Alt+5 | jump to back-foot landing, front-foot landing, arm horizontal, release, follow-through |
  | I, O, Alt+I | loop in, loop out, clear loop |
  | Home, End | start or end of the loop or clip |
  | T | set the time origin at the playhead |
  | G | toggle the skeleton |
  | Z | magnifier |
  | 1 to 9 | tools |
  | P | pin drawings |
  | + and - | zoom |
  | R | record a voice-over |
  | Esc | cancel |
  | ? | open the keymap overlay |

  In Compare: O toggles overlay, M toggles mirror, Y links playback and W toggles the time-warp.

### 8.6 Charts drawer

- **Angles:** measured channels only (front knee, trunk side lean, trunk forward lean, shoulder alignment, hip alignment, separation). Each has a sigma band, event lines and the playhead. Clicking a point seeks there.
- **Sequence:** four lanes (pelvis, trunk, arm, wrist) with peak-time intervals. Where intervals overlap, it says "Order not resolvable". Below 90 fps it says "Needs 120 fps or more". It is never scored.
- **Phases:** a stacked bar of the phases with sigma from frame quantisation, set against the Felton 2019 reference band (192 ± 31 ms and 103 ± 11 ms), plus a ms or % toggle.

## 9. Honesty rules the UI enforces

1. **No bare numbers.** `MetricValue` will not render without an interval or a `Refusal`.
2. **Status words need a sourced threshold that the interval clears.**
   - A status that the interval straddles becomes "Too uncertain to call".
   - With no sourced reference, the label is "Measured, no validated reference".
   - The backend sends `status` and `status_reason`, and the UI never derives a status itself.
3. **The real-change rule (`ChangeBadge`):**
   - Changed when |a - b| > 1.96 · sqrt(sa² + sb²), where each s is half the 95% interval width divided by 1.96.
   - Otherwise "No detectable change".
   - Baselines use the mean of the last N same-view balls, with the standard error of that mean.
4. **Zero is never shown as perfect.** Spread and SD values at or below the noise floor read "below measurement noise" or "at most X" (one-sided).
5. **Unusable or incomplete clips** show no body, no metrics and no verdicts.
6. **Samples** are labelled Sample and never carry a real player's name.
7. **Guardrail copy** appears where it matters (the metrics list, the report, workload, the copilot), not as a footer on every page. The ICC sentence is never truncated.
8. **The copilot answers each clause.** A pain or injury clause returns the medical guardrail sentence. Numbers come only from server placeholders (`{{metric:key}}`) filled with value and interval.

## 10. Backend and API contract

API paths keep the `/api/deliveries/...` names; only the UI says "ball". The fact sheet schema becomes `3.0.0`, and every change is additive, so v5 payloads still load. `web/src/lib/types.ts` mirrors this section exactly. Where code and this section disagree, the integrator decides and updates both.

Where the implemented backend differs from this section in naming or nesting (for example top-level `tags`, `share`, `radar` and `event_edits` in the detail payload, progress `series`, deleted `{deliveries, sessions}`, and the workload and spell-analytics shapes), `web/src/lib/types.ts` matches the live backend and is the reference.

### 10.1 Shared shapes

```ts
type VerdictStatus = "strong" | "on_track" | "watch" | "focus" | "no_reference" | "uncertain" | "not_visible";
interface ReferenceBand {
  lo: number | null; hi: number | null; mean: number | null; sd: number | null;
  cohort: string;            // "Elite male, n=20 (Worthington 2013a)"
  n: number | null;
  source: string;            // full citation, verified
  definition_match: "exact" | "close" | "different";
}
interface MetricVerdict { status: VerdictStatus; reason: string; reference: ReferenceBand | null }

// MetricEstimate (existing fields unchanged) gains:
interface MetricEstimateV6Fields {
  verdict: MetricVerdict | null;     // set by Stage 5; the UI never derives a status
  phase: "runup" | "bfc" | "ffc" | "release" | "follow_through" | "ball" | "timing" | "session";
  plain_label: string;               // "Front knee at front-foot landing"
  moment_frame: number | null;       // analysis frame the value refers to (seek target)
  joints: string[];                  // SMPL joint names to highlight
  interval_basis: string;            // e.g. "analytical propagation + literature accuracy floor 7.9° (Abraham 2025, 3-camera OpenCap)"
}

interface CaptureCheck {
  grade: "clear" | "fair" | "rough" | "unusable";
  checks: Array<{ id: string; label: string; status: "pass" | "warn" | "fail"; detail: string; fix: string | null }>;
  measured: number; total: number;
  unlocks: Array<{ label: string; how: string }>;   // "Arm angle at release: film from behind the bowler"
}

interface BallAnalysis {
  status: "measured" | "refused";
  refusal_reason: string | null;      // plain words
  unlock_hint: string | null;
  anchors: {
    release_frame: number; release_source: "pose_event" | "user";
    bounce_frame: number; bounce_px: [number, number]; bounce_source: "user" | "suggested_confirmed";
  } | null;
  speed_kmh: MetricEstimate;          // release speed, drag-corrected, suppressed when sigma > 8 km/h
  avg_speed_kmh: MetricEstimate;      // plain distance over time, release to bounce
  bounce_world_m: [number, number] | null;   // [x down the pitch from the bowling-end stumps, z lateral]
  length_from_stumps_m: MetricEstimate;      // from the batter's stumps
  line_from_middle_m: MetricEstimate;        // + = bowler's right, looking down the pitch
  length_zone: "yorker" | "full" | "good" | "short_of_good" | "short" | null;  // only when the whole interval sits in one zone
  pitch_length_m: number;
  method_note: string;                // "Release from pose, bounce from your tap, flight time from frame times; drag corrected."
}

interface BallCard {               // library, session and squad lists
  id: string; session_id: string; bowler_id: string; label: string; created_at: string;
  thumbnail_url: string;             // /api/deliveries/{id}/thumb.jpg (bowler-cropped release frame)
  view: "side_on" | "behind" | "front_on" | "oblique" | "fused" | "unknown";
  fps: number; grade: CaptureCheck["grade"]; usable: boolean;
  tags: { delivery_type: "stock" | "bouncer" | "yorker" | "slower" | "other" | null; context: "nets" | "match" | null };
  is_sample: boolean;
  headline: Array<{ key: string; label: string; value: number | null; ci_low: number | null; ci_high: number | null; unit: string }>;  // up to 3
  speed_kmh: { value: number; ci_low: number; ci_high: number } | null;
}
```

Fact sheet additions:
- `v6_metrics: Record<string, MetricEstimate>`, which holds the new metrics in 11.2.
- `capture_check: CaptureCheck`.
- `usable: boolean` and `unusable_reason: string | null`.
- `ball: BallAnalysis | null`.
- `calibration.pitch_length_m`.
- `calibration.k_consistent_with_pose: boolean`.

The UI merges `metrics`, `v5_metrics` and `v6_metrics` into one list grouped by `phase`.

### 10.2 Changed endpoints

| Endpoint | Change |
|---|---|
| `GET /api/deliveries/{id}` | Adds `tags`, `deleted_at`, `share` (active token or null), `event_edits` and the fact-sheet additions. The response is gzipped. |
| `PATCH /api/deliveries/{id}` | Body `{label?, tags?: {delivery_type?, context?}}`. |
| `DELETE /api/deliveries/{id}` | Soft delete (sets `deleted_at`). `?hard=true` deletes for good. Items soft-deleted more than 30 days ago are purged at startup. |
| `POST /api/deliveries/{id}/recompute` | Validated body (bounded fps, arm enum, landmark count, optional `pitch_length_m` for junior pitches). `reset: string[]` clears overrides. Bad input returns 4xx `{detail: {code, message, hint}}`. Notes and drawings survive. The response adds `fps_prompt` and `refusal`. |
| `POST /api/deliveries/{id}/confirm-fps` | New. `{capture_fps}` (10 to 1000, not slower than playback) recomputes at that rate with `audit.fps_status = "confirmed"` and returns the recompute response. |
| upload, scan, from-scan, fuse-dual, live-session | Return **202** `{job_id}` at once. The work runs off the event loop in one GPU queue. |
| `GET /api/jobs/{id}` | `{id, status: queued\|running\|done\|failed\|cancelled, stage, progress, message, delivery_ids, error: {code, message, hint} \| null}`. Jobs are persisted in SQLite. |
| `POST /api/jobs/{id}/cancel` | New. |
| `POST /api/sessions/{id}/fuse-dual` | Rejects the same delivery twice, pairs from different bowlers or sessions, near-collinear cameras (`baseline_sin < 0.45`) and failed sync quality (409 with reasons). |
| `GET /api/bowlers/{id}/progress` | Newest first with cursor paging and true counts. Covers every metric. Each point carries `{delivery_id, session_id, created_at, view, value, ci_low, ci_high, verdict}`, and each series carries `eligible: boolean` and `eligibility_note`. |
| `GET /api/bowlers/{id}/workload` | Rules rewritten per 11.4. Plain counts come first and ACWR comes last, only after 28 days. RPE is nullable end to end. |
| `GET /api/compare?a=&b=` | Each metric row gains `change: {delta, ci_low, ci_high, verdict: "changed_up" \| "changed_down" \| "no_change" \| "insufficient"}`, computed with the rule in section 9. |
| `GET /api/health` | `gpu_worker.status` is one of `cold`, `loading`, `ready`, `busy` or `error`, with no false "ready". |
| `GET /api/bowlers/{id}/spell-analytics` | Limited to one session and one camera (query `session_id`, required). Uses random-effects statistics. Kept for the session summary. |

### 10.3 New endpoints

| Endpoint | Purpose and shape |
|---|---|
| `GET /api/library?bowler_id&session_id&view&grade&tag&has_speed&q&sort&cursor&limit&include_samples` | `{items: BallCard[], sessions: Array<{id, title, date, bowler_id, balls, view, fps}>, total, next_cursor}` |
| `GET /api/sessions/{id}/summary` | `{session, balls: BallCard[], release_cloud: {points: [{delivery_id, side_m, height_m, ellipse95}], session_ellipse95, spread_cm: {value, ci_low, ci_high, one_sided}}, pitch_map: [{delivery_id, x_m, z_m, length_zone}], speeds: [{delivery_id, value, ci_low, ci_high}], crease: [{delivery_id, margin_cm, ci_low, ci_high}], drift: [{metric_key, label, unit, points: [{delivery_id, order, value, ci_low, ci_high}], trend: {slope_per_ball, ci_low, ci_high, verdict: "real_drift" \| "no_detectable_drift" \| "insufficient"}}], view, fps}` |
| `PATCH /api/sessions/{id}`, `DELETE /api/sessions/{id}` | Label and notes. Delete is soft and cascades to the session's balls. |
| `GET /api/deliveries/{id}/baseline?n=10` | `{n_used, view, metrics: [{key, label, unit, this: {value, ci_low, ci_high}, baseline: {mean, se, n}, change: {...}}]}`. Uses the same bowler, the same view and usable balls only. |
| `POST /api/deliveries/{id}/events` | `{bfc?, ffc?, uah?, br?, ft?}` as analysis frames, where `null` resets that event. Recomputes and returns the detail. The edit goes to `event_edits` (who, when, old, new). |
| `GET /api/deliveries/{id}/ball/suggest` | `{candidates: [{frame, x, y, score}], suggested_bounce: {frame, x, y, score} \| null, note}`, from classical motion, colour and shape detection after release. |
| `POST /api/deliveries/{id}/ball` | `{bounce_frame, bounce_px: [x, y], release_frame?}` returns `BallAnalysis` and persists it. `DELETE` clears it. |
| `GET /api/deliveries/{id}/thumb.jpg?event=br` | A JPEG cropped to the bowler box, cached by content hash. |
| `GET /api/metrics/dictionary` | `[{key, label, plain_label, unit, phase, definition, convention, views, min_fps, interval_method, accuracy_floor, suppression_rules, reference: ReferenceBand \| null, citations, phone_note}]` |
| `GET /api/drills` | `[{id, title, body_area, level: 1-4, focus_metric_keys, steps, constraints, cues, exit_criterion, schematic, evidence, general}]` |
| `GET /api/bowlers/{id}/plan`, `POST /api/bowlers/{id}/plan`, `POST /api/bowlers/{id}/plan/log` | `{focus: {metric_key, delivery_id, frame, set_at, retest_due} \| null, drills: [{drill_id, assigned_by, assigned_at}], logs: [{id, date, drill_id, reps, good_reps}], retest: {delivery_id, change} \| null}` |
| `GET /api/bowlers/{id}`, `PATCH /api/bowlers/{id}`, `DELETE /api/bowlers/{id}` | The profile: `name, bowling_arm, age_band, height_m \| null, growth_spurt: boolean, pitch_length_m, hide_name_on_share`. Delete needs `?confirm=name`. |
| `GET /api/squad` | `[{bowler, last_session: {id, date, balls} \| null, week: {balls, bowling_days, status: "under" \| "within" \| "over" \| "unknown", note}, focus, trends: [{metric_key, verdict}], pain_flag}]` |
| `POST /api/deliveries/{id}/share`, `GET /api/share/{token}`, `DELETE /api/share/{token}` | Read-only token with an expiry (7 days by default). The GET returns a public subset with no notes unless the share includes them. |
| `GET /api/export/bowler/{id}?include_video=false` | A zip stream of JSON, CSV per metric with intervals, notes and drawings. |
| `GET /api/sessions/{id}/export?format=csv\|json` | Session table with intervals and provenance columns. |
| `POST /api/bowlers/{id}/sessions/live` | Multipart `{video, marks_json: [{t_s}], fps_hint?, view_hint?, label?}`. Returns 202 with a job. Creates a session, slices the video at the marks and analyses each ball. |
| `POST /api/deliveries/{id}/voiceover`, `GET /api/notes/{note_id}/media` | Stores a WebM lesson as a note with media. |
| `PUT /api/deliveries/{id}/radar` and `GET /api/field-log?bowler_id=` | Body `{radar_kmh: number \| null, device?: string}`. The field log returns `{n, bias_kmh, mae_kmh, sd_kmh, min_kmh, max_kmh, rows: [{delivery_id, ours: {value, ci_low, ci_high}, radar_kmh, within_interval}]}` over balls that have both values. |
| `GET /api/deleted`, `POST /api/deliveries/{id}/restore` | Recently deleted list and restore. |

## 11. Science changes

Bug ids refer to `local://ScienceAudit.md` (N1 to N32, plus partial B items), `local://ServerAudit.md` (F-01 to F-31) and `local://ResearchBowlingScience.md` section 16 (the repo-versus-source rows, cited here as R1 to R18 in that table's order).

### 11.1 Measurement honesty

1. **Accuracy floors replace fitted constants (N4, N22, N24).**
   - Remove the benchmark-fitted 0.604, 1.450, 0.35 and tau = 80 ms.
   - Each metric family gets a literature accuracy floor, combined in quadrature with the analytical terms.
   - The floors are documented in the metric dictionary with their source: knee about 7.9°, trunk and shoulder 17.6 to 28.9°, trunk flexion bias -18° (all from Abraham, Feros & Fox 2025, three-camera 240 Hz OpenCap), and stride about 5.75% of height (pitchAI).
   - Single-phone floors are at least the three-camera floors and say so.
   - Grades follow sigma: an interval wider than the reference band cannot be "high".
   - The three-member ensemble is reported as `model_repeatability`, never as accuracy.
2. **K consistency (N1).** Metric unlocks require the calibrated focal length to agree with the pose model's focal length within 10%. Otherwise metrics needing metric scale stay suppressed until a GPU refit, and `needs_gpu_refit_for_K` drives a real refit job when a worker exists.
3. **Pan check (N8).** Gate on inlier ratio and on residuals over all tracked points, plus a translation-parallax test. Stream frames instead of loading them all into memory (N32).
4. **Release (N9).** Use ball-hand separation when the ball is detected near the hand (Alway 2021: ball more than 20 mm from the wrist midpoint). Otherwise keep the arm-angle prior and widen `sigma_temporal` with the release arm-angle spread (15° SD).
5. **True 3D angular velocities (N10)** for pelvis, thorax and upper arm from segment frames. "Wrist whip" is renamed "hand speed about the shoulder" and its lag is dropped where it duplicates the arm.
6. **ISB (N11).** Error propagation on marker differences, with docs that match the code. **Fusion (N12):** pessimistic flag merging, a sync-quality gate, no double counting of interpolated samples, and no fitted constants.
7. **Ground-plane feet (N15).** On calibrated clips, front-foot heel and toe positions come from casting the 2D keypoints onto Y=0. This drives crease margin, stride, release extension and the foot-contact refinement.
8. **Trunk lateral flexion (N16, B13).** Report it relative to the pelvis frame as a joint-style angle, or keep the pitch-frame inclination under its honest name "trunk side lean" with the heading error propagated. The plain label must say which.
9. **Calibration sigma (N21).** Propagate focal-length uncertainty and refine the FOV grid. Junior pitch lengths (16 to 22 yards) come from the bowler profile or the upload form.
10. **Timebase (N23, B2).** Use per-frame PTS when it is present and detect variable frame rate; when VFR is detected, durations and speeds carry the extra uncertainty or are suppressed. Honour rotation metadata.
11. **Release height (N14)** is relabelled "bowling-hand height at release (wrist)", with no ball-release norm attached unless one exists for the wrist.
12. **Schema guardrail (N29).** A validator requires `ci_low` and `ci_high` when `suppressed=False`.
13. **Smaller items:** optical ball speed drag and background model (N25); de Leva trunk centre-of-mass row (N28); the documented or removed fudge factors (N31); B3, B5 and B19.

### 11.2 New metrics (in `v6_metrics`)

| Key | Definition | Views | Notes |
|---|---|---|---|
| `arm_angle_release_deg` | Angle between horizontal and the bowling shoulder-to-wrist line at release, in the plane facing the camera's line of sight down the pitch. 0° is horizontal; 90° is vertical over the top. | behind, front-on, fused | Statcast convention, printed on every chart. Suppressed side-on. |
| `release_hand_height_m` and `release_hand_height_pct_height` | Bowling wrist height above the ground plane at release | any calibrated view; side-on is best | The percentage needs the profile height or an estimated stature, and says which. |
| `release_side_m` | Lateral offset of the bowling wrist at release from the middle-stump line | behind, fused | Needs a calibrated pitch. |
| `release_extension_m` | Distance along the pitch from the front heel (ground-plane cast) to the wrist at release; positive means ahead of the heel | side-on, fused | Needs a calibrated pitch. |
| `front_knee_change_ffc_br_deg` | Knee angle at release minus knee angle at front-foot landing; positive means it straightened | side-on, fused | Descriptive label only when the interval excludes 0: "straightened" or "bent", otherwise "held (no detectable change)". No Portus category names until thresholds are verified. |
| `runup_speed_mps` | (Refined) mean horizontal centre-of-mass speed over the last two strides before back-foot landing | side-on calibrated, static or verified pan | About ±0.3 m/s floor. |
| `bfc_to_ffc_ms`, `ffc_to_br_ms` | Phase durations | 120 fps or more for verdicts | Reference: Felton et al. 2019, J Sports Sci 37(6), 192 ± 31 and 103 ± 11 ms (male). |
| Ball metrics | Defined in `BallAnalysis` (10.1) | behind (ball phone) | Anchor method, see 11.3. |

### 11.3 Ball analytics (anchor method)

- Release time and position come from the pose release event. The 3D wrist position is used, plus a hand-to-ball offset with its own sigma.
- The bounce comes from the user's tap on the bounce frame, optionally starting from a classical suggestion (motion difference, colour and shape blobs, and a constant-velocity chain from release). The tap is cast onto the ground plane (Y=0) with the calibration.
- Average speed is the 3D distance divided by `t_bounce - t_release` (frame PTS). Release speed applies a quadratic-drag correction (cricket ball, Cd 0.4 to 0.5, carried as uncertainty).
- Sigma combines frame quantisation (half a frame at each end), release timing sigma, bounce ground resolution from the calibration Jacobian, release position sigma and the drag-model range.
- Refuse when uncalibrated, when the view is not behind or front-on, when frames are held, or when sigma exceeds 8 km/h. Every refusal says why.
- There is no 3D trajectory fit through the projection over many detections. That keeps us clear of the method claimed in US 11,615,540 B2 (risk note in the honesty page; not legal advice).
- Length zones (broadcast convention, labelled as such): yorker 0 to 2 m from the batter's stumps, full 2 to 6 m, good 6 to 8 m, short of good 8 to 10 m, short beyond 10 m.

### 11.4 Workload rules (N2, R1 to R3)

- **Source of truth:**
  - ECB Fast Bowling Regulations 2025: spell and day caps of 4/8, 5/10, 5/12, 6/15 and 7/18 overs for 11 and under, 12-13, 14-15, 16-17 and 18-19, with rest equal to the overs bowled.
  - ECB Recreational Cricket Safety Guidelines: weekly target band, weekly maximum, rest days by overs bowled, at most 4 bowling days in 7 with only one pair of consecutive days, the breach rule, and the ramp after a break.
  - CA Junior Pace Bowling Guidelines 2026: spell and day caps of 2/4, 4/8, 5/12, 5/16 and 6/18, and the training-day rules.
  - The tables are in `local://ResearchBowlingScience.md` section 7a. Copy them exactly, with URLs and dates.
- Under-bowling below the ECB weekly target band is shown as "below the suggested band" (neutral tone).
- The growth-spurt flag (from the profile) applies the band below.
- Adults get no invented caps. Show counts with a note that neither body publishes adult limits, plus the research anchors with their citations.
- RPE is optional and stored as NULL when not given (U10).
- ACWR: EWMA initialised with the day-1 load (N26). It is shown only after 28 days and is attributed to Gabbett 2016, not Hulin.
- A pain report stops performance nudges and shows the referral text.

### 11.5 Decisions and references (N5 to N7, N17, N18, N24, N27, R4 to R18)

- Every status passes through one function: `verdict(metric, reference) -> MetricVerdict`.
  - It returns `no_reference` when no verified, definition-matched reference exists.
  - It returns `uncertain` when the interval straddles a threshold.
  - Otherwise it returns the band status.
- The default label "On track, within normal range" is gone.
- **Action type** is descriptive. It is reported only when the shoulder counter-rotation interval sits wholly on one side of the threshold, the scheme used (Portus 2004, 30°) is printed, and the text notes that the three published schemes disagree. It is not linked to injury (Alway 2021 found no prospective link).
- **Kinematic sequence** verdicts need non-overlapping peak-time intervals. Otherwise it reads "order not resolvable". The hand-built demo sequence is removed (`recompute.py:912-968`).
- Badges such as "Stacked Balance" and "Controlled Front Arm" are removed unless a sourced band supports them.
- **Archetypes** are relabelled "illustrative reference models". The word "peer-reviewed envelopes" goes, and metrics are never read back from them.
- **Norms and constants** are corrected per R-rows:
  - female run-up 5.31 ± 0.46 m/s;
  - counter-rotation cohort means 36 to 43°;
  - knee at release 167.3 ± 18.8°;
  - trunk flexion 31.0 ± 8.3°;
  - Felton constants (N27);
  - plant angle per Alway 2021.
  Unsourced thresholds are deleted.
- **Spell analytics (N3, N13, N30):** one session and one camera only. Random-effects slope, t-based intervals and the 2D ellipse factor 2.4477. Spread at or below noise is reported one-sided.
- **Copilot:** answers each clause, returns the medical sentence for pain clauses, and fills numbers only from `{{metric:key}}` placeholders. Markdown renders.
- **Drills:** the per-ball and hub logic is unified (U12). Drill cards come only from measured limiters. General warm-ups are a separate labelled group.

### 11.6 Benchmarks

- `validation/run_synthetic_benchmark.py` and `validate_v5_modules.py` keep running.
- `validation/run_independent_benchmark.py` is added. It shares no formulas with the extractor (N19):
  - ground truth comes from the generator's own parameters;
  - pose-like errors include bias, anisotropy, correlated depth, limb-length bias and occasional left-right swaps;
  - release angles vary (N9);
  - a second raised arm is included (N20).
- Reported per metric: coverage, RMSE and bias. There are no pooled headline numbers without the per-metric table.
- The ledger states plainly that synthetic coverage is not real-video accuracy.

## 12. Performance, accessibility and privacy

- **Bundles:**
  - Initial JS at most 120 kB gzip.
  - The 3D chunk is lazy and at most 220 kB gzip. As built it is 242.8 kB, because React Three Fiber registers the whole three.js library. That is accepted (it never loads before the 3D view opens) until R3F is replaced.
  - MediaPipe loads only in Live camera.
  - `uplot` and `zustand` stay only if used.
- **Server:** gzip for JSON, and `Cache-Control: immutable` for hashed assets.
- **Rendering:** 3D renders on demand. The 2D overlay redraws only on frame or overlay changes.
- **Accessibility:**
  - WCAG 2.2 AA contrast and a 12 px minimum size.
  - Visible focus everywhere, and links as `<a>`.
  - Labelled controls, and reduced motion respected.
  - Touch targets of 44 px on coarse pointers.
  - A title per route, and live regions for toasts.
- **Privacy:**
  - Local first, with no third-party requests except the lazy MediaPipe assets in Live camera (stated on that screen).
  - Names are hidden on shares by default for juniors.
  - The server keeps no analytics.

## 13. Delivery plan

### 13.1 Rules for every implementation agent

- Read this spec, the audit and research reports it cites, and `AGENTS.md`.
- Edit only the files you own. To change a file you don't own, message its owner (or the integrator) with the exact change.
- No stubs, placeholders, TODOs or fake data paths. Every button does what it says.
- Don't run the full test suite or the full build mid-flight. Run your own new tests and a type check at the end.
- The local disk has about 2 GB free. Keep scratch files under `/tmp/spa14/<agent>/`, delete big ones when done, and never write videos into the repo.
- No em or en dashes in user-facing copy or docs. Use plain words.
- Never touch the studio on `:8000` or `data/studio/`. Use your own instance with `STUDIO_DATA_DIR=/tmp/spa14/<agent>/data` on a port given to you.

### 13.2 Waves and ownership

**Wave 1** (parallel):

| Agent | Owns | Delivers |
|---|---|---|
| SCI-A1 Uncertainty | `stage4_uncertainty.py`, `stage2_isb_anatomy.py`, `stage2_dual_sync_fusion.py`, `schemas.py` (shared: SCI-A1 adds fields and validators; others ask) | 11.1 items 1, 2 (the gating function), 6 and 12, plus accuracy-floor docs. Tests in `tests/test_v6_uncertainty.py`. |
| SCI-A2 Geometry and kinematics | `stage0_audit.py`, `stage1_pitch_calibration.py`, `stage1_pan_tracker.py`, `stage2_event_spotting.py`, `stage2_ball_release.py`, `stage3_kinematics.py`, `stage3_v5_metrics.py`, new `stage3_release_profile.py`, `pipeline.py` | 11.1 items 3, 4, 5, 7 to 11 and 13, plus 11.2. Tests in `tests/test_v6_geometry.py`, keeping the non-circular left and right-arm tests in `tests/test_core_biomechanics.py`. |
| SCI-B Evaluator and rules | `stage5_evaluator.py`, `archetypes.py`, `workload_acwr.py`, `spell_analytics.py`, `stage6_coach_copilot.py`, `constants.py`, new `metrics_dictionary.py`, new `drills_library.py` | 11.4 and 11.5, the dictionary content for every metric, and the drills. Tests in `tests/test_v6_evaluator.py`. |
| SRV-A Server hardening | `server/app.py`, `server/db.py`, `server/video_proxy.py`, `server/recompute.py`, `gpu_worker/worker.py`, `cli.py`, `pyproject.toml`, `tests/test_phase2_studio.py` | ServerAudit fixes 1 to 10 and U10: persisted jobs and 202, CORS and host checks plus an install token, safe upserts, honest sample labels (no real player names on synthetic data), gzip and caching, a one-command launcher, `.env.example`, and a pytest `tmp_path_retention_policy` setting. Tests in `tests/test_v6_server.py`. |
| SRV-B v6 API | new `server/routes_v6.py`, new `server/store_v6.py`, new `stage2_ball_flight.py`, new `server/thumbnails.py`; one `include_router` line in `app.py`; one call each into recompute and detail assembly (coordinated with SRV-A) | The 10.3 endpoints and 11.3. Tests in `tests/test_v6_api.py` and `tests/test_v6_ball.py`. |
| FE-0 Foundation | `web/package.json`, `web/index.html`, `web/tailwind.config.js`, `web/src/index.css`, `web/src/main.tsx`, new `web/src/ui/**`, new `web/src/app/**`, new `web/src/lib/**` | The section 6 design system, the section 5 shell (rail, tab bar, bowler switcher, palette, toasts, router with redirects, titles), `lib/api.ts` with error handling, a TanStack Query layer, `lib/types.ts` per section 10, the keymap registry and the playback clock, plus a `#/dev/ui` gallery route. |
| DOC Research synthesis | `docs/research_landscape_v6.md` | A consolidated feature matrix from all ten reports, a gap analysis, corrections to the v5 docs, and sources. |

**Wave 2** (after FE-0; all on the FE-0 primitives and lib):

| Agent | Owns (new folders under `web/src/features/`) | Delivers |
|---|---|---|
| FE-1 Workbench stage | `workbench/stage/**`, `workbench/transport/**`, `workbench/WorkbenchPage.tsx` | 8.1, 8.2, 8.5: layout shell, video, overlays, drawings, transport, timeline, event review, keymap. |
| FE-2 3D | `three/**` | The 8.3 viewer, used by the workbench, Home and Compare. |
| FE-3 Inspector | `workbench/inspector/**`, `workbench/charts/**`, `report/**` | 8.4 and 8.6: Summary, Metrics, Moments and kinogram, Ball tab with bounce marking, Notes and voice-over; the 7.11 report, share card and reel toast. |
| FE-4 Home and library | `home/**`, `library/**`, `session/**`, `squad/**`, `settings/**`, `help/**` | 7.1, 7.2, 7.3, 7.9 and 7.12. |
| FE-5 Compare and progress | `compare/**`, `progress/**`, `train/**`, `workload/**` | 7.5 to 7.8. |
| FE-6 Capture | `capture/**` | 7.10. |

**Wave 3** (integrator plus fix agents):
- Delete the v5 frontend (`web/src/views`, `web/src/workbench`, `web/src/components`, `web/src/store.ts`, `web/src/api.ts`, `web/src/types.ts`, `web/src/theme.ts`, `web/src/router.ts`) once nothing imports it.
- Remove unused dependencies.
- Run the full verification, a QA sweep with fix rounds, docs, the ledger entry, then commit and push.

## 14. Verification plan

1. `pytest -q`: every test passes, including the new `tests/test_v6_*.py` files.
2. Benchmarks:
   - `validation/run_synthetic_benchmark.py` and `validation/validate_v5_modules.py`, reported per metric. A coverage change is expected after the floors change, and is explained.
   - The new `validation/run_independent_benchmark.py`.
3. `cd web && npm run build`: zero TypeScript errors, and the bundle budgets in section 12 are met.
4. Browser QA on every route at 1440x900 and 390x844 in Floodlight and Daylight:
   - zero console errors and zero failed requests;
   - every UX audit P1 rechecked;
   - screenshots saved to `docs/figures/studio_v6_*.png`.
5. Real video end to end through the GPU worker. Upload the Steyn and Indoor clips plus at least two RealVideoAudit clips, then confirm that:
   - a job reaches done;
   - metrics come with intervals or refusals;
   - ball marking works on a behind-the-bowler clip;
   - recompute keeps notes.
6. Security spot checks:
   - CORS is rejected from another origin;
   - fuse-dual with the same delivery returns 409;
   - notes survive a recompute.

## 15. Frontend feature contracts (wave 2)

These interfaces let the wave-2 agents work in parallel. The owner of each file creates it **first**, with the exact exported names and props below; it may start minimal, then is filled in. Other agents import by these paths only.

### 15.1 Workbench context: `web/src/features/workbench/WorkbenchContext.tsx` (owner FE-1)

```ts
export interface WorkbenchLayers {
  skeleton: boolean;
  segments: { legs: boolean; trunk: boolean; arm: boolean; lead: boolean };
  trails: { wrist: boolean; head: boolean; com: boolean };
  angleChips: boolean; drawings: boolean; calibration: boolean; ball: boolean; sigma: boolean;
}
export interface WorkbenchFocus { joints: string[]; caption: string | null; frame: number | null; metricKey?: string }
export type StageMode = "video" | "split" | "3d" | "moments";
export type InspectorTab = "summary" | "metrics" | "moments" | "ball" | "notes";
export type GhostSelection = { kind: "none" } | { kind: "delivery"; id: string } | { kind: "archetype"; id: string };
export interface GhostData { joints: number[][][]; t: number[]; label: string; arm?: "right" | "left"; mirror: boolean; disclaimer?: string }
export interface WorkbenchContextValue {
  id: string;
  detail: DeliveryDetail;                    // lib/types
  arm: "right" | "left";
  events: { bfc: number | null; ffc: number | null; uah: number | null; br: number | null; ft: number | null }; // analysis frames
  usable: boolean;
  layers: WorkbenchLayers; setLayers: (next: WorkbenchLayers | ((p: WorkbenchLayers) => WorkbenchLayers)) => void;
  focus: WorkbenchFocus | null; setFocus: (f: WorkbenchFocus | null) => void;
  focusMetric: (key: string) => void;        // seek to moment_frame, highlight joints, caption = plain label + value with range
  mode: StageMode; setMode: (m: StageMode) => void;
  ghost: GhostSelection; setGhost: (g: GhostSelection) => void; ghostData: GhostData | null;
  inspectorTab: InspectorTab; setInspectorTab: (t: InspectorTab) => void;
  stageTapHandler: ((videoPx: [number, number], frame: number) => void) | null;  // set by the Ball tab while marking a bounce
  setStageTapHandler: (h: ((videoPx: [number, number], frame: number) => void) | null) => void;
  ballOverlay: { candidates: Array<{ frame: number; x: number; y: number }>; bounce: { frame: number; x: number; y: number } | null } | null;
  setBallOverlay: (o: WorkbenchContextValue["ballOverlay"]) => void;
  refresh: () => Promise<void>;              // refetch the detail after any mutation (recompute, events, ball, tags)
  researchView: boolean;
}
export function useWorkbench(): WorkbenchContextValue;
```

The clock is `usePlayback()` from `web/src/lib/playback.ts`. The URL query keeps `t`, `tab` and `mode` in sync.

### 15.2 Components and owners

| Path | Owner | Export and props |
|---|---|---|
| `features/workbench/stage/VideoStage.tsx` | FE-1 | `VideoStage({ telemetry, factSheet, videoUrl, arm, layers, frame?, highlightJoints?, caption?, mirror?, opacity?, drawings?, tool?, onDrawingsChange?, onTap?, ballOverlay?, interactive? })`. It uses props only and no workbench context, so Compare can reuse it. |
| `features/workbench/WorkbenchPage.tsx` | FE-1 | Route page for `#/ball/:id`. It composes the top bar, stage modes, transport, timeline, `ChartsDrawer` and `Inspector`, plus the phone layout. |
| `features/three/PitchViewer.tsx` | FE-2 | `PitchViewer({ telemetry, arm, frame?, preset?, onPresetChange?, calibrated, showBody?, showTrails?, showSigma?, eventFrames?, ghost?: GhostData & { style?: "wireframe" \| "outline"; visible?: boolean }, showPrimary?, diffHeat?: { segmentDeltaDeg: Record<string, number>; noiseDeg: Record<string, number> } \| null, strobeFrames?: number[] \| null, compact?, height? })`. The default export is lazy-loadable. `frame` falls back to `usePlayback()`. |
| `features/workbench/inspector/Inspector.tsx` | FE-3 | `Inspector()` (reads `useWorkbench()`) |
| `features/workbench/inspector/MomentsStage.tsx` | FE-3 | `MomentsStage()`: the stage's Moments mode (key positions plus kinogram) |
| `features/workbench/charts/ChartsDrawer.tsx` | FE-3 | `ChartsDrawer({ open, onOpenChange })` |
| `features/report/ReportPage.tsx` | FE-3 | Route page for `#/ball/:id/report` |
| `features/compare/ComparePage.tsx` | FE-5 | Uses `VideoStage` and `PitchViewer` |

### 15.3 Rules

- Data comes only through the `web/src/lib` hooks and `api`. Never call `fetch` directly in features.
- Colours come only from tokens (Tailwind semantic classes, or `useTokens()` in canvas and three.js).
- Keys come only through `lib/keymap`, scoped to the page region.
- No feature imports anything from the v5 folders (`web/src/views`, `workbench`, `components`, `theme.ts`, `types.ts`, `api.ts`, `router.ts`, `store.ts`). Copy and adapt the logic instead, because those folders are deleted in wave 3.
