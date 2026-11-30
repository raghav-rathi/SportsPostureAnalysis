# Studio v7 "Paper" frontend foundation

The contract is `docs/studio_v7_design.md` (sections 3 and 4). `docs/studio_v6_product_spec.md` still governs everything v7 does not change, including the honesty rules in its section 9. Build features under `web/src/features/<area>/` and import only from `ui`, `lib` and `app`.

Open `#/dev/ui` (not in the nav) to see every primitive and chart, plus a strip in the stage scope.

## Pages, routes and the shell

- The shell draws the top bar (768 px and wider) or the phone header plus bottom tab bar. There is no rail. The bar's "Analyse a ball" pill is outlined, so each page keeps its own single filled primary button. The phone header has search and the bowler avatar.
- Set the page header with `usePageMeta({ title, eyebrow?, description?, actions?, hideHeader?, crumbs?, back?, documentTitle? })` from `app/pageMeta`. On `page` and `full` layouts the shell renders `PageHeader` (the title is the page `<h1>`, focused after navigation), then the section tabs for Balls, Improve and Progress (defined once in `app/nav.ts`). Do not render a second `<h1>`; start content at `<h2>`. Pass `hideHeader` only when the page draws its own header.
- Layouts in `app/routes.tsx`: `page` (max 1280 px, 24 px gutters, 16 px on phones), `full` (compare), `fixed` (ball page: top bar, no page header, no page scroll), `bare` (share and report).
- Links are real anchors built with `href.*` from `app/router`. New in v7: `href.improve()`, `href.learn()`, `href.lesson(phase)`, `href.drills({ lesson?, level? })`, `href.drill(id)`. `#/train` redirects to `#/improve` (and `#/train?drill=x` to the drill page).
- The engine state lives in `app/EngineStatus`: `useEngineState()` and `ENGINE_COPY` (label, detail and dot class per state). Pages draw it themselves; it is not in the bar.
- Back: the phone header arrow and the desktop back link appear when the page declares a parent (`back` or `crumbs` in `usePageMeta`). They return to the previous in-app page of this tab when there is one (`goBack` and `canGoBack` in `app/router`; entries are numbered in `history.state`), else to that parent. A cold deep link goes to the parent.
- While the sample bowler is current, the shell shows one line under the bar on `page` and `full` layouts except Home, with "Add yourself". `useSampleBowlerIds()` lives in `lib/bowler`.

## Tokens

- One theme, Paper, on `:root`. `data-theme="stage"` (or `ThemeScope theme="stage"`) flips the tokens for controls over video; `useTokens()` returns the stage set inside such a scope and the paper set elsewhere. Canvas and three.js read `useTokens()` (`overlay` holds the video-drawing colours, `stage3d` the 3D view); SVG uses `cssVar.*` and `dataVar.*`.
- Colours: `bg-surface-0..4`, `border-line-1..3`, `text-ink-1..4`, `bg-accent` (ink), `text-positive` (the one green: good verdicts and the bowling arm), `fill-glyph` (the triangle), `bg-video`/`text-video-ink`. Warning, negative and info are ink: meaning comes from the icon and the word. No hex values outside `index.css` and `ui/tokens.ts`.
- Type (Geist Sans and Geist Mono): `text-label` (mono, uppercase, 11 px, for eyebrows, field labels, tags, stamps), `text-caption`, `text-sm`, `text-base`, `text-lg`, `text-title`, `text-headline`, `text-display`, `text-display-xl`. Weights 400, `font-book` (450) and 500; `font-semibold` and `font-bold` resolve to 500.
- Shape: every radius name resolves to 6 px; `rounded-full` for pills. No drop shadows: `shadow-card` and `shadow-pop` are hairline rings, `shadow-ghost` is the ghost-button ring, `shadow-hover` the darker ring for clickable cards. `.card-surface`, `.pop-surface`, `.inverted` (ink card) and `.bg-hatch` are utilities.

## Primitives (`import { ... } from "../../ui"`)

- Actions: `Button` (primary is the one filled ink button per screen; secondary, ghost, danger; `pill`), `LinkButton`, `IconButton`, `IconLink`, `Segmented`, `Toggle`, `Switch`.
- Inputs: `Input`, `Textarea`, `Select`, `Combobox`, `Slider`, `NumberStepper`, `Checkbox`, `RadioGroup`. Short noun labels ("Date", "Balls bowled") are mono eyebrows; a label that is a question or longer than three words is set in Geist Sans as written. `labelStyle="eyebrow" | "sentence"` forces either. Segmented options, tabs and section tabs are at least 44 px on touch.
- Containers: `Card` (`inverted` for the single most important thing on a screen, at most one), `CardHeader`, `Section` (`eyebrow`), `Tabs` (underline), `Accordion`, `Disclosure` ("Evidence", "How this is measured", "More ways"). Use a `border-t border-line-1` hairline instead of a card inside a card.
- Page structure: `Eyebrow`, `PageHeader`, `PageTabs` (underline link tabs), `Steps` (01, 02 stamps), `Terminal` (running, done, pending, failed lines; the ticking `meta` is not announced), `Triangle` (prompt, playhead and disclosure marker; not the logo).
- Brand: `Logo` (the Seam mark; pass `label` when it stands alone), `APP_NAME`, and `drawLogo(ctx, x, y, size, ink, paper)` for canvas images such as share cards. `app/Wordmark` sets the mark beside the name. The geometry lives in `ui/Logo.tsx` and nowhere else; the spec is `docs/brand/README.md`.
- Overlays share one layer manager: `Menu`, `Popover`, `Tooltip` (ink), `Dialog`, `Sheet`. Feedback: `toast`, `Skeleton`, `Spinner`, `ProgressBar`, `EmptyState`, `ErrorState`. Identity: `Avatar`, `ArmBadge`, `Kbd`, `Tag` (mono pill).

## Honesty primitives

- `MetricValue`, `IntervalBar` (pass `status` so the range bar turns green only for Strong), `StatusBadge`, `ViewQuality`, `Refusal`, `ChangeBadge`. Never print a bare number or compute a status in the UI.
- `StatusBadge` shows a short word for the backend verdict (Strong, On track, Watch, Focus, No reference, Too uncertain, Not measured); its tooltip gives the backend's reason, or the word's `meaning` from `STATUS_STYLE` when there is none.

## Charts

Hairline grid, mono 11 px ticks, ink series. `TimeSeries` gives series that share a colour distinct dash patterns and draws a `highlight` series in green; `IntervalDots` draws the latest ball in green; reference bands are `bg-4` with a dashed edge; `KinematicLanes` marks peaks with the triangle; `StackedPhaseBar` uses an ink ramp.

## Keyboard, playback and data

Unchanged from v6: `useKeymap` from `lib/keymap`, `PlaybackProvider` and `usePlayback` from `lib/playback`, one client in `lib/api.ts` and one query hook per resource in `lib/queries`.
