# Studio v7 "Paper": design and build spec (EXP-015)

Status: build contract for the v7 pass. It changes the look, the navigation and the screen layouts of Studio v6, and adds the Improve section and the guided ball review. Everything not mentioned here stays as `docs/studio_v6_product_spec.md` says, including every honesty rule in its section 9 and every guardrail in `AGENTS.md` section 1.2.

## 1. Why this pass

The owner's brief: use the Vercel monochrome paper theme again, make the app less cluttered and easier to find your way around, and make it teach bowlers how to improve.

I walked v6 as a first-time user at 1440 px and 390 px on 2026-11-29. What gets in the way:

| Where | Problem |
|---|---|
| Navigation | Nine destinations (Home, Library, Compare, Progress, Train, Workload, Squad, Help, Settings). None says what to do first. |
| Ball page | About 40 controls on screen at once: 15 tool icons over the video, 4 stage modes, 5 overlay buttons, 5 inspector tabs, 3 chart tabs, transport and timeline. Five angle labels sit on top of the bowler. The inspector opens with a capture audit instead of what the ball shows. |
| Wording | Sentences lead with cohort names and citations ("...the typical range (148 to 186 deg) of Elite male, n=20, Loughborough (one cohort shared by..."). |
| Train | With no measured focus, which is the common case because ranges are wide, the page says "Nothing clearly needs work" and stops. Nothing explains the action. |
| New analysis | Six capture modes with equal weight. |
| Help | A list of 78 metrics. It is a reference, not a lesson. |
| Look | Dark theme with a volt accent. |

## 2. Principles

1. **One job per screen.** Each screen has one primary action, the only filled black button on it.
2. **Plain sentence first.** A newcomer understands the top of every screen without scrolling and without knowing a term. Sources, cohorts and method go behind a disclosure labelled "Evidence" or "How this is measured".
3. **Never a dead end.** Every state, including "nothing clearly needs work" and "not measured", names the next step.
4. **Show, then explain.** Teaching puts the bowler's own frame beside a reference figure, then says what to look for.
5. **Tools stay, in order.** No tool from v6 is removed or hidden behind a "pro" switch. Tools are grouped, and a group opens when the user asks for it.
6. **Honesty is unchanged.** Every number keeps its range or its refusal. Status words come only from the backend verdict. The ICC elbow verdict stays refused. Nothing reads as a medical opinion.
7. **Paper.** The interface is black type on white paper. Green means "good" or "the bowling arm". Nothing else is coloured.

## 3. The Paper design system

Source: the owner's Vercel style reference ("typeset terminal on white paper"). There is one theme. The theme picker is removed.

### 3.1 Colour tokens

The semantic token names from v6 stay, so components keep their class names. Values on `:root`:

| Token | Value | Use |
|---|---|---|
| `--bg-0`, `--bg-1` | `#fafafa` | Page canvas |
| `--bg-2`, `--bg-3` | `#ffffff` | Cards, inputs, popovers |
| `--bg-4` | `#f2f2f2` | Hover fill, tracks, selected rows |
| `--line-1` | `#ebebeb` | Hairline: cards, dividers, ghost buttons |
| `--line-2` | `#c9c9c9` | Control borders (checkbox, input hover) |
| `--line-3` | `#a8a8a8` | Strong borders |
| `--ink-1` | `#171717` | Headings, primary text, filled buttons |
| `--ink-2` | `#4d4d4d` | Body text |
| `--ink-3` | `#666666` | Captions, helper text |
| `--ink-4` | `#8f8f8f` | Disabled, placeholders (`#a8a8a8` for placeholder text) |
| `--accent` | `#171717` | Filled primary button, checked controls |
| `--accent-ink` | `#ffffff` | Text on `--accent` |
| `--accent-line` | `#171717` | Links and active marks |
| `--accent-soft` | `rgba(0,0,0,0.05)` | Selected and hover tint |
| `--focus` | `#171717` | Focus ring, 2 px with 2 px offset |
| `--positive` | `#297a3a` | Terminal green: good verdicts, confirmations, the bowling arm |
| `--warning`, `--negative`, `--info`, `--status-focus` | `#171717` | No colour. Meaning comes from the icon, the word and the weight. |
| `--status-on-track` | `#666666` | |
| `--scrim` | `rgba(23,23,23,0.4)` | Dialog backdrop |
| `--video-bg` | `#171717` | The video stage (the one inverted surface) |

Pure black `#000000` is only for the triangle glyph. The Seam mark is ink `#171717` on paper, or paper on ink (`docs/brand/README.md`).

Data marks on paper (charts, schematics, figures):

| Token | Value |
|---|---|
| `--data-legs`, `--data-trunk`, `--data-head`, `--data-ball`, `--data-draw` | `#171717` |
| `--data-arm`, `--data-wrist` | `#297a3a` (the bowling arm) |
| `--data-lead` | `#8f8f8f` |
| `--data-com` | `#666666` |
| `--data-ghost` | `#a8a8a8` |

On paper, identity comes from labels, position and line style (solid, dashed, dotted), not from hue.

### 3.2 The stage scope

Anything drawn over video sits on a dark photo, so it needs its own values. `data-theme="stage"` on a subtree flips the tokens:

| Token | Value |
|---|---|
| `--bg-0`, `--bg-1`, `--bg-2` | `rgba(23,23,23,0.78)` with `backdrop-filter: blur(12px)` on the element |
| `--bg-3` | `rgba(255,255,255,0.10)` |
| `--bg-4` | `rgba(255,255,255,0.16)` |
| `--line-1`, `--line-2`, `--line-3` | `rgba(255,255,255,0.14)`, `0.24`, `0.40` |
| `--ink-1` to `--ink-4` | `#ffffff`, `rgba(255,255,255,0.80)`, `0.62`, `0.42` |
| `--accent`, `--accent-ink`, `--accent-line` | `#ffffff`, `#171717`, `#ffffff` |
| `--accent-soft` | `rgba(255,255,255,0.14)` |
| `--focus` | `#ffffff` |
| `--positive` | `rgb(0,255,149)` (the green stop of the reference's spectrum gradient) |

Canvas colours for the video overlay (mirrored in `web/src/ui/tokens.ts`):

- Bones white, 2 px, with a `rgba(0,0,0,0.6)` halo. The far-side leg and the lead arm at 60% white.
- The bowling arm in stage green `rgb(0,255,149)`.
- Joints: white dots, hollow and dashed when uncertain.
- Trails: white fading to transparent. The bowling-wrist trail is stage green.
- User drawings: white with the same halo.
- Ghost: white at 45%, dashed.
- Angle labels: white paper chips, `#171717` text, mono numbers, hairline ring, 6 px radius.

### 3.3 Type

Geist Sans and Geist Mono (`@fontsource-variable/geist`, `@fontsource-variable/geist-mono`), replacing Inter and JetBrains Mono. Feature settings `"calt" 0, "rlig", "ss11"`. Weights 400, 450 and 500 only. Tailwind's `font-semibold` and `font-bold` map to 500 so nothing can go heavier.

| Tailwind class | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|
| `text-label` | 11 / 16, Geist Mono, uppercase | 400 | 0.071em | Eyebrows, field labels, metadata, tags |
| `text-caption` | 12 / 16 | 400 | 0 | Fine print |
| `text-sm` | 13 / 20 | 400 | 0 | Helper text, dense rows |
| `text-base` | 14 / 20 (15 / 22 on phones) | 400 | 0 | Interface text |
| `text-lg` | 16 / 24 | 400 | 0 | Reading text |
| `text-title` | 20 / 28 | 500 | -0.02em | Card titles |
| `text-headline` | 30 / 33 (26 / 30 on phones) | 450 | -0.05em | Page titles |
| `text-display` | 56 / 56 (40 / 42 on phones) | 450 | -0.06em | Hero |
| `text-display-xl` | 64 / 64 (44 / 46 on phones) | 450 | -0.06em | Hero, widest screens |

Rules:
- Geist Mono is for stamps: eyebrows, field labels, tags, timestamps, frame counts, key hints, units in tables. Never a sentence.
- Measured values are Geist Sans, weight 450, tabular numbers.
- Text colour is only `#171717`, `#4d4d4d`, `#666666` or `#8f8f8f`, plus green for a good verdict.

### 3.4 Shape, depth and space

- Radius: 6 px on every card, button, input, popover, sheet and image. `9999px` for pills (status pills, tags, avatars, the top-bar action). The tailwind names `rounded-chip`, `rounded-control`, `rounded-card` and `rounded-sheet` all resolve to 6 px.
- No drop shadows anywhere. Depth is a hairline ring:
  - card: `box-shadow: 0 0 0 1px rgba(0,0,0,0.08)` on white;
  - ghost button: `0 0 0 1px #ebebeb`;
  - popover, menu, dialog, toast: `0 0 0 1px rgba(0,0,0,0.12), 0 0 0 4px #fafafa` (the outer paper ring cuts the layer out of what is under it).
- Spacing on a 4 px grid: 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 96.
- Page: max width 1280 px, gutters 24 px (16 px on phones). Sections inside the app are 48 to 64 px apart. Only the first-run hero uses 96 px.
- Cards: 16 to 24 px padding. No card inside a card; use a hairline divider.
- Touch targets: 32 px with a mouse, 44 px on touch (unchanged).

### 3.5 Components

- **Buttons.** Height 32, 40 or 48. Text 14 px, weight 400.
  - `primary`: `#171717` fill, white text. One per screen.
  - `secondary`: transparent, hairline ring, `#4d4d4d` text; hover `#f2f2f2` and `#171717` text.
  - `ghost`: text only; hover `rgba(0,0,0,0.05)`.
  - `danger`: same shape as `secondary` with `#171717` text. The label and a confirm dialog carry the meaning.
  - A `pill` option (`rounded-full`) for the top-bar action.
- **Eyebrow.** `text-label` in `#666666` (or `#171717` above a page title), 12 px above the heading it introduces.
- **Card.** White, ring, 6 px. An `inverted` variant (`#171717`, white text) for the single most important thing on a screen: the next step on Home, a pain notice. At most one per screen.
- **Status pill.** Mono label, 9999 px radius, 24 px high. Words are the backend's.
  - Strong: green text, green ring at 35%, check icon.
  - On track: `#171717` text, hairline ring, dot icon.
  - Watch: `#171717` text, `#171717` ring, triangle icon.
  - Focus: inverted (`#171717` fill, white text).
  - No reference, Too uncertain, Not measured: `#666666` text, dashed `#c9c9c9` ring.
- **View quality.** Four signal bars in `#171717` over `#c9c9c9`, mono word.
- **Range bar.** 2 px `#ebebeb` track, the likely range as a 6 px `#171717` bar, the value as a tick, the published range as a hatched band. The bar is green only for a Strong verdict.
- **Tabs.** Underline tabs: `#666666` text, active `#171717` with a 2 px `#171717` underline. Segmented controls: `#f2f2f2` track, white active segment with a ring.
- **Disclosure.** A text button with the triangle glyph (points right, rotates down) that opens detail in place. Used for "Evidence", "How this is measured" and "More ways".
- **Terminal panel.** White, ring, mono 12 to 13 px. A running line starts with a black triangle, a finished line with a green check. Used for analysis progress and capture checks.
- **Steps.** A row of numbered mono stamps (`01`, `02`, ...) joined by a hairline; done steps get a green check, the current step is `#171717`, later steps `#8f8f8f`.
- **Logo.** The Seam mark (a ball with four stitches across its seam) and the word "Seam" sit in the top bar, the phone header, the browser tab, share images and reports. One component, `ui/Logo.tsx`, holds the geometry and the name. Until EXP-016 the wordmark was a black triangle and the name was "SportsPosture".
- **Triangle.** The black triangle is the terminal prompt, the timeline playhead, the peak marker in charts and the disclosure marker. Always `#000000`, never outlined. It is no longer the logo.
- **Icons.** lucide, 16 px, stroke 1.5. An icon is never the only label unless it is one of play, pause, close, search, more, back.
- **Charts.** Hairline grid, mono 11 px tick labels in `#666666`, ink series. The latest ball or the highlighted series is green. A published range is a `#f2f2f2` band with a dashed `#c9c9c9` edge.
- **Motion.** 120, 200 and 320 ms, unchanged. Honour reduced motion.

### 3.6 The 3D view

A drawing on paper, not a dark studio:

- Background `#fafafa`, ground `#ffffff` with a 1 m hairline grid.
- Mannequin in matte neutral grey (between `#171717` and `#4d4d4d` after lighting), the bowling arm in `#297a3a`.
- Ghost body `#c9c9c9` at about 60%.
- Crease lines `#171717`; stumps and bails as plain `#4d4d4d` solids. Shown only on calibrated clips, as now.
- A soft grey contact shadow under the feet is allowed (it is lighting, and it stops the body looking as if it floats).
- Trails: `#171717` lines; the bowling wrist in green.
- Controls over the 3D view use the paper tokens, not the stage scope.

## 4. Navigation

Four places, in the order a bowler uses them.

| Place | Route | Holds | Tabs |
|---|---|---|---|
| Home | `#/` | The next step, the latest ball, the focus, this week | none |
| Balls | `#/library` | Every analysed ball and session | Sessions, All balls, Compare (`#/compare`) |
| Improve | `#/improve` | The plan, the action explained, drills | Plan (`#/improve`), Learn the action (`#/improve/learn`), Drills (`#/improve/drills`) |
| Progress | `#/progress` | Change over time and bowling load | Technique (`#/progress`), Bowling load (`#/workload`) |

- Squad (`#/squad`) appears as a fifth item only when there are two or more bowlers. It is always in the bowler menu as "All bowlers".
- Help and Settings are icon buttons on the right of the bar.
- "Analyse a ball" (`#/capture`) is a pill on the right of the bar, on every screen. It is outlined in ink, not filled, so each page's own primary action stays the one filled button.
- New routes: `improve`, `learn` (`/improve/learn`), `lesson` (`/improve/learn/:phase`), `drills` (`/improve/drills`), `drill` (`/improve/drills/:id`). `#/train` redirects to `#/improve`. Every v6 URL keeps working.

### 4.1 Top bar (768 px and wider)

64 px, sticky, `#fafafa` at 94% with a 20 px backdrop blur (at 80% a photo scrolling under the bar bled its colour into the paper). No bottom border at rest; a hairline appears once the page has scrolled.

```
(mark) Seam   Home  Balls  Improve  Progress          (SB Sample bowler ▾)  ⌕  ?  ⚙   [ Analyse a ball ]
```

- Nav items: 14 px, `#666666`; the current place is `#171717`.
- The engine status dot leaves the bar. It shows on the Analyse page and in Settings.
- The left rail is removed.

### 4.2 Phone (under 768 px)

- Header 52 px: the Seam mark, page title, bowler avatar (opens the bowler menu, with Squad, Help and Settings).
- Bottom tab bar: Home, Balls, Analyse (centre, filled circle), Improve, Progress.

### 4.3 Page template

The shell renders the page header from `usePageMeta`, so every page starts the same way:

```
EYEBROW                                   (mono, optional)
Page title                                (text-headline)                [ actions ]
One sentence that says what this page is for.  (text-lg, #4d4d4d, max 640 px)

Tab   Tab   Tab                           (underline tabs, when the place has them)
──────────────────────────────────────────
content
```

`PageMeta` gains `eyebrow`, `description`, `actions` and `tabs`. The ball page and the bare pages (report, share) draw their own header.

## 5. Screens

### 5.1 Home

**First run (no balls of your own).**

```
FAST-BOWLING STUDIO
See your action.                                   ┌───────────────────────────────┐
Know what to work on.          (text-display)      │  five line figures:           │
                                                   │  run-up, back foot, front     │
Film a ball on your phone. The studio finds the    │  foot, release, follow-through│
key moments, measures what the camera can see,     └───────────────────────────────┘
and shows you how to improve. It all stays on
this computer.
[ Analyse a ball ]   Watch a sample review

01 FILM                 02 REVIEW                 03 IMPROVE
One sentence.           One sentence.             One sentence.

Try it with a sample    (three sample cards)
```

No form on this screen. The bowler is added inside the Analyse flow.

**Returning.**

```
SUNDAY 29 NOV · ASHA
Your next step

┌ inverted card ─────────────────────────────────────────────────┐
│ 01 Film ✓ ── 02 Review ● ── 03 Practise ── 04 Retest            │
│ Review your latest ball                                          │
│ One sentence from the backend.              [ Open the review ]  │
└──────────────────────────────────────────────────────────────────┘

Latest ball            Your focus              This week
thumb, title,          title or "Not chosen",  balls, bowling days,
two numbers            this week's drill       one guidance line
Open →                 Open the plan →         Log today →

Recent balls (five thumbnails)                          All balls →
Sample balls (disclosure, closed when you have balls of your own)
```

The next step comes from `GET /api/bowlers/{id}/next-step` (section 6.4).

### 5.2 Ball review (`#/ball/:id`)

The video is the page. Everything else is grouped around it.

```
←  Ball title                      SIDE-ON · 240 FPS · 29 NOV · ▮▮▮▯ FAIR         Compare   Share   ⋯
┌──────────────────────────────────────────────────────┐  Review   Numbers   Ball flight   Notes
│ [Video|3D|Both|Moments]            [Overlays] [Draw] │  ─────────────────────────────────────
│                                                      │  STEP 3 OF 6 · FRONT-FOOT LANDING
│                    video                             │  Front leg at landing
│                                                      │  158°  likely 132 to 180°   [ON TRACK]
│                                                      │  One plain sentence.
│                                                      │  [ See it ]
└──────────────────────────────────────────────────────┘  What to look for (2 to 4 bullets)
 ◀ ▶ ▷  ¼×     Back foot · Front foot · Release · Finish   Your eye:  Looks right / Needs work / Can't tell
 ▲ timeline filmstrip                                       How to improve → drill
 Charts ▸                                                   Evidence ▸
                                                            ‹ Back            Next ›
```

- **Header.** One row: back link, title (click to rename), a mono stamp line, then Compare, Share and a More menu (rename, tags, re-track, check the moments, set the frame rate, calibrate, report, export, shortcuts, delete).
- **Stage.** An inverted card (`#171717`, 6 px).
  - Top left: view switch, Video, 3D, Both, Moments.
  - Top right: two buttons only. **Overlays** opens the layer list. **Draw** shows the tool strip; the strip is hidden until then.
  - Angle labels: none by default. The review shows the one label for the current step. The "Angles" overlay turns on all of them.
  - Hints such as "Trail hidden: tracking too noisy" go into the Overlays popover next to the layer they explain.
- **Transport.** Play, frame step, speed, then four moment buttons (Back foot, Front foot, Release, Finish). The timeline keeps the filmstrip and event marks; the playhead is the triangle. "Check the moments" lives in the More menu and in the review's first step.
- **Charts.** One closed bar under the timeline labelled "Charts". It opens the v6 drawer (Angles, Sequence, Phases).
- **Inspector**, 400 px, four tabs:
  - **Review** (default). The guided lesson from `GET /api/deliveries/{id}/review` (section 6.2):
    - Step 0, "At a glance": one plain opening from the backend (`summary.lead`: a short headline sentence plus one more, with no digits), then a key titled "The checks on this ball" with one row per status that occurs (count, pill, what the pill means), then one capture sentence with a "Capture details" disclosure (the v6 capture card), the frame-rate prompt when needed, and "Start the review".
    - One step per moment (run-up, back-foot landing, front-foot landing, release, follow-through, rhythm), not one per checkpoint: a full ball has fourteen checkpoints, which is too long a walk. A step seeks the video to its moment and lists that moment's checkpoints, each with its number, range and status pill. One checkpoint is open at a time. The open one shows its label on the video and highlights its joints, and has one plain sentence, "What to look for", "Your eye" (section 6.3), "How to improve" (a drill link), and an "Evidence" disclosure with the long reason and sources.
    - A checkpoint the clip could not settle (Too uncertain, No reference, Not measured) leads with "What to look for" and "Your eye", then "What the camera got": the number if there is one, why it could not be called, and how to film to unlock it. The reason always fits the clip's own view and frame rate.
    - Last step, "What next": what you marked "Needs work" and any Focus or Watch verdict, each with "Make this my focus"; then open the plan, film a retest.
    - The URL carries the step and the open checkpoint (`?step=front_foot&check=front_leg_landing`), so the plan and the lessons can link straight to one.
    - Keys: N and P step forward and back.
  - **Numbers.** Every metric by phase (v6 Metrics tab). Sources behind "Evidence".
  - **Ball flight.** The v6 Ball tab.
  - **Notes.** The v6 Notes tab, with voice-over. The copilot ("Ask about this ball") moves here.
- **Phone.** Video on top, transport under it, the inspector as the page body. The review step card is the first thing under the video.
- **Unusable ball.** The stage shows the frame and the refusal reason; the inspector shows what went wrong and how to film it again. No angle tools (v6 rule).

### 5.3 Improve

The section that teaches. Three tabs.

**Plan (`#/improve`).**

- With a focus:
  - "Your focus" card: checkpoint title, a tag saying where it came from (MEASURED, YOUR EYE or COACH), the latest number with range and status, one sentence on why, "See it on your ball", "Change focus".
  - "Practise": the drills for this focus as a ladder from level 1 up. One is "this week". Each row has a title, one line and "Open". A "Done today" tick logs practice.
  - "Retest": "Film again from the same spot". When a newer comparable ball exists, it shows before and after with the backend's change verdict.
  - "This week": the bowling-day planner, compact.
- With no focus: "Pick one thing to work on", with up to three routes and never an empty card:
  1. from your latest ball, when a verdict is Focus or Watch;
  2. from your own eye, when a self-check says "Needs work";
  3. "Learn the action" to browse.

**Learn the action (`#/improve/learn`).**

```
LEARN THE ACTION
The fast-bowling action, one moment at a time

 01 RUN-UP      02 BACK FOOT     03 FRONT FOOT     04 RELEASE     05 FOLLOW-THROUGH
 (figure)       (figure)         (figure)          (figure)       (figure)

Front-foot landing                                                 Open the lesson →
  Stride length          One line.                    [TOO UNCERTAIN]
  Front leg at landing   One line.                    [ON TRACK]
  Stay tall              One line.                    Needs a camera behind
```

- The five figures are line drawings from the reference model, in ink, with the lesson's joints in green. They are the navigation.
- A lesson (`#/improve/learn/:phase`): the figure large, your own frame at that moment beside it (latest ball), then one block per checkpoint: what it is, what to look for, your latest number or how to unlock it, your eye, why it matters with an "Evidence" disclosure, and the drills. Previous and next lesson at the bottom.
- Rhythm (timing and the order of hips, chest and arm) is a sixth lesson reached from the same strip.
- The fixed ICC sentence and the "not a medical assessment" sentence close every lesson.

**Drills (`#/improve/drills`).** The library, filtered by lesson and level. A drill page (`#/improve/drills/:id`) has the schematic, numbered steps, cues, limits, "Move on when" (the exit criterion), an "Evidence" disclosure, the caution line, and "Add to this week".

### 5.4 Balls, session, compare

- **Balls.** One row of controls: search, a single "Filter" button (view, capture, tag, speed, date, samples in a popover, with a count on the button), sort. Cards: thumbnail, title on one line, a mono stamp line, the view-quality bars and one headline. No metric rows on cards. "Select" turns on tick boxes for compare and bulk actions.
- **Session.** As v6, restyled. Charts first, the ball list second.
- **Compare.** Two pickers (A and B) with swap. A "Suggest" menu replaces the row of quick-pick buttons. Then the mode tabs, a "Line up at" select, the stage, the transport and one verdict sentence. The numbers table is the Numbers mode.

### 5.5 Progress

- **Technique.** Opens on the focus metric, or the first measured metric with a published range. The chart, one plain sentence from the backend, a metric picker, and "About this number" as a disclosure.
- **Bowling load.** This week first (balls, days, the guidance line), then "Log a day", the month, and recent logs. Research findings go behind "Evidence".

### 5.6 Analyse a ball (`#/capture`)

One path, in steps:

1. "Who is bowling?" Skipped when there is one bowler. A new bowler is added in place.
2. "Add the ball": two large cards, **Upload a clip** and **Record now**. A "More ways" disclosure holds Net session, Two phones and Delay mirror.
3. A "Before you film" strip: three tips and a link to the full guide.
4. Progress in a terminal panel: each stage a line, a triangle while it runs and a green check when done. Then "Open the review".

The engine status and its plain reason show here when new video cannot be analysed.

### 5.7 Help, settings, squad, report, share

- **Help.** Getting started (the three steps), How to film, What the numbers mean (the dictionary), How honest the numbers are, Shortcuts, Questions.
- **Settings.** As v6 without the theme picker.
- **Squad.** As v6, restyled; a pain flag is an inverted row.
- **Report and share.** Paper already. Check they still print and read well.

## 6. Backend additions

All text follows the v6 vocabulary rules and passes `verify_coach_response`.

### 6.1 The action guide: `GET /api/learn/guide?bowler_id=&arm=`

New module `src/bowling_biomech/action_guide.py` holds the curated teaching content. Every metric key and drill id in it must exist (a test enforces this). No entry may use an `icc_*` key.

```json
{
  "schema_version": "action_guide/1",
  "arm": "right",
  "phases": [
    {"id": "front_foot", "order": 3, "title": "Front-foot landing", "summary": "one sentence", "event": "ffc",
     "figure": {"joints2d": [[0.41, 0.22], "... 24 points in a 0..1 box, y down"], "bones": [[0, 1], "..."], "ground_y": 0.94},
     "checkpoint_ids": ["stride_length", "front_leg_landing"]}
  ],
  "checkpoints": [
    {"id": "front_leg_brace", "phase_id": "release", "title": "Brace the front leg",
     "one_liner": "what it is, in one line",
     "look_for": ["two to four things the eye can see"],
     "common_faults": [{"title": "Collapsing knee", "looks_like": "one line"}],
     "self_check_question": "At release, does the front leg stay firm and nearly straight?",
     "why": "why it matters, plain, with what the research does and does not show",
     "evidence": {"strength": "strong | mixed | limited | convention", "summary": "one or two sentences", "sources": ["full citation"]},
     "metric_keys": ["front_knee_br_deg"], "best_views": ["side_on"],
     "highlight_joints": [1, 4, 7], "drill_ids": ["front_leg_wall_block"]}
  ],
  "latest": {
    "front_leg_brace": {"state": "measured | not_visible | no_balls", "delivery_id": "...", "delivery_label": "...", "created_at": "...",
      "frame_idx": 173, "frame_url": "/api/deliveries/.../frame/173.jpg", "focus_box": [0.31, 0.12, 0.62, 0.95],
      "metric": {"...": "MetricEstimate with verdict"}, "sentence": "short plain sentence",
      "unlock": {"text": "...", "film_guide_section": "behind"}, "self_check": {"answer": "needs_work", "updated_at": "..."}}
  },
  "notices": ["the ICC sentence", "the not-medical sentence"]
}
```

- Phases: run-up, back-foot landing, front-foot landing, release, follow-through, rhythm.
- The checkpoint ids the story already uses (`front_leg_brace`, `trunk_whip`, `side_bend`, `shoulder_alignment`, `runup_stride`) keep their meaning.
- Figures come from the side-on reference archetype at each event, mirrored for left-arm bowlers.
- `latest` is filled only with `bowler_id`, from that bowler's own balls (samples only when the bowler has no others), newest ball that measured the checkpoint.
- Content rules: plain words; no claim without a source unless `strength` is `convention`; nothing that reads as a diagnosis; where the literature disagrees, say so.

### 6.2 The ball review: `GET /api/deliveries/{id}/review`

The guide joined to one ball.

```json
{
  "delivery_id": "...", "usable": true, "refusal": null, "reviewed_at": null,
  "summary": {"headline": "...",
              "lead": "The checks this clip could settle look fine. The rest need your own eye or a better clip.",
              "capture_line": "Filmed side-on at 240 fps.",
              "counts": {"strong": 0, "on_track": 1, "watch": 0, "focus": 0, "uncertain": 3, "no_reference": 0, "not_visible": 1},
              "counts_line": "One on track, three too uncertain to call, one not measured on this clip."},
  "steps": [
    {"checkpoint": {"...": "as in 6.1"}, "phase": {"id": "release", "title": "Release"},
     "moment": {"event": "br", "label": "Release", "frame_idx": 173},
     "state": "measured", "status": "on_track",
     "metric": {"...": "MetricEstimate"}, "supporting": [],
     "sentence": "Your front knee was 171° at release (likely 154 to 180°). That is inside the range elite bowlers show.",
     "detail": "the long reason with the cohort and citation",
     "unlock": null, "frame_url": "...", "focus_box": [0.31, 0.12, 0.62, 0.95],
     "drills": [{"id": "front_leg_wall_block", "title": "...", "level": 1, "body_area": "front leg"}],
     "self_check": null}
  ],
  "next": {"kind": "set_focus | practise | retest | refilm | set_fps", "title": "...", "body": "...", "checkpoint_id": "...", "drill_id": null}
}
```

- Steps are in time order. Checkpoints the ball could not measure are included with `state: "not_visible"`, a one-sentence reason and an `unlock`.
- `sentence` is short and plain: the value, the range, and what the verdict means. Cohort names and citations stay in `detail`.
- `POST /api/deliveries/{id}/review/done` stamps `reviewed_at`.

### 6.3 Your eye: self-checks

A bowler or coach records what they see. It is their observation, stored apart from measurements, never shown as a measurement and never used for a verdict.

- `PUT /api/deliveries/{id}/checks/{checkpoint_id}` with `{"answer": "looks_right" | "needs_work" | "unsure"}`.
- `DELETE /api/deliveries/{id}/checks/{checkpoint_id}`.
- Included in the review, the guide's `latest` and the bowler export.

### 6.4 The next step: `GET /api/bowlers/{id}/next-step`

```json
{"stage": "review",
 "stages": [{"id": "film", "label": "Film", "done": true}, {"id": "review", "label": "Review", "done": false},
            {"id": "practise", "label": "Practise", "done": false}, {"id": "retest", "label": "Retest", "done": false}],
 "kind": "review_latest", "title": "Review your latest ball", "body": "one sentence",
 "cta": {"label": "Open the review", "route": "ball", "params": {"id": "..."}},
 "secondary": {"label": "Film another ball", "route": "capture", "params": {}}}
```

Rules, first match wins, using the bowler's own balls only:

1. The latest workload log reports pain when bowling: rest and see a physiotherapist or doctor (the existing guidance text). No drill is suggested.
2. No balls: film the first ball.
3. The latest ball is not reviewed: review it.
4. No focus: pick one thing to work on. Name the checkpoint when the latest review has a Focus or Watch verdict or a "Needs work" self-check.
5. A focus, and no newer ball from the same view since it was set: practise the drill, with "Film a retest" as the second action.
6. A newer comparable ball exists: see what changed.

### 6.5 The plan focus

`focus` gains `source` (`measured`, `self` or `coach`) and an optional `checkpoint_id`. Refused keys are still rejected.

## 7. Wording

The v6 rules stay (plain cricket words, sentence case, no acronyms outside the research view, numbers always with their range). New in v7:

- Lead with what the bowler did, then what it means, then what to do.
- At most two lines of explanation before a disclosure.
- Status counts are written out in words.
- "Evidence" is the one label for sources and study detail. "How this is measured" is the one label for method.
- "Your eye" is the one name for self-checks. It is always the user's observation, never a measurement.

## 8. Build plan and file ownership

Wave 1 (two agents, in parallel):

| Agent | Owns |
|---|---|
| Foundation | `web/package.json`, `web/index.html`, `web/tailwind.config.js`, `web/src/index.css`, `web/src/main.tsx`, `web/src/ui/**`, `web/src/app/**`, `web/src/lib/prefs.ts`, plus the smallest edits elsewhere needed to remove the theme API |
| Backend | `src/bowling_biomech/action_guide.py` (new), `server/routes_v6.py`, `server/store_v6.py`, `stage5_evaluator.py` (short sentences), tests, and the client additions in `web/src/lib/{types,api}.ts` and `web/src/lib/queries/learn.ts` (new) |

Wave 2 (six agents, in parallel, after wave 1):

| Agent | Owns |
|---|---|
| Review | `web/src/features/workbench/**` except the stage drawing files below |
| Stage | `web/src/features/workbench/stage/{VideoStage.tsx,skeleton.ts,overlays.ts,labels.ts,shapes.ts}`, `web/src/features/three/**`, `web/src/features/compare/CompareStage.tsx` drawing colours |
| Improve | `web/src/features/improve/**` (new), `web/src/features/train/**` (merged in, then deleted) |
| Home | `web/src/features/{home,help,settings,squad,report,share}/**` |
| Balls | `web/src/features/{library,session,compare,progress,workload}/**` (compare drawing colours excepted) |
| Capture | `web/src/features/capture/**` |

Wave 3: a first-time-user test at 1440 px and 390 px, a code review, a fix round, then the integrator's visual pass.

## 9. Acceptance

- No chromatic colour in the chrome except `#297a3a`. On the video, only stage green.
- No radius over 6 px on a rectangle. No drop shadow. No font weight over 500.
- Geist Sans and Geist Mono load from the bundle (no network).
- Every screen has one filled black button at most.
- A new user reaches a sample review in one click from Home and understands the first screen of it without scrolling.
- The ball page shows about 20 controls before the user opens a group (v6 showed about 40), in five groups: header, view and overlays, transport, timeline, charts.
- Improve never shows an empty card.
- Every v6 URL still resolves. Every v6 tool is still reachable.
- `pytest -q` passes, `tsc` is clean, and the browser sweep shows no console errors, failed requests or overflow at 1440 px and 390 px.

## 10. What changed during the build

The review and the two user tests (section 8, wave 3) changed these points. The sections above already describe the final state; this list records why.

- **One review step per moment, not per checkpoint.** A fourteen-step walk was too long. The review has six steps and a checkpoint opens inside its step.
- **The top-bar "Analyse a ball" pill is outlined.** A filled pill on every page broke the rule of one filled button per screen.
- **About 20 controls on the ball page, not 12.** The transport alone needs eight. The drawing tools, overlays and charts stay closed until asked for.
- **The review opens with a plain sentence and a status key.** Testers read "Too uncertain" on most checks as a failure. The opening now says what the clip could and could not settle, and each pill carries its meaning.
- **A check the clip could not settle leads with what to look for.** The number and the reason come after "Your eye", so the step still teaches.
- **The sample bowler is labelled everywhere.** A line under the top bar says the balls come with the studio. Sample balls count as that bowler's own and carry a SAMPLE tag. A real bowler with no balls is told so and never shown a sample number as theirs.
- **Home leaves first run once the user has done something.** For a real bowler that is a ball, a focus or a logged day. For the sample bowler it is a focus, because its bowling log is seeded.
- **Back goes back.** The shell keeps an index of the history entries this tab made. Back uses the browser history when the previous entry is one of ours, and the page's parent on a cold link.
- **No dead-end upload.** With no analysis engine connected, Upload and Record are shown but not offered, the reason is one plain sentence, and the filled button opens a sample ball.
- **One row per quantity.** Four quantities are computed under two keys. The dictionary marks the older key with `superseded_by` and lists show the newer one, unless only the older one was measured.
- **Self-checks on sample balls stay on that ball.** They never feed another bowler's guide.
- **Boards are spelled out on first mention:** "the England and Wales Cricket Board (ECB)", "the International Cricket Council (ICC)".
- **Not done:** "Move to session" (no endpoint), localisation, and a figure per checkpoint (the guide has one per phase).
