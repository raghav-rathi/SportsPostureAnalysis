# Studio v6 frontend foundation

A short guide for wave-2 feature agents. The contract is `docs/studio_v6_product_spec.md` (sections 5, 6, 9, 10, 12 and 15). Build features under `web/src/features/<area>/`. Import only from `ui`, `lib` and `app`; never from the v5 folders (`views`, `workbench`, `components`, `api.ts`, `types.ts`, `theme.ts`, `router.ts`, `store.ts`).

Open `#/dev/ui` (not in the nav) to see every primitive and chart in every state.

## Pages, routes and the shell

- Each route page is a default export at the path in `app/routes.tsx`. Replace the shell file in place; keep the file name.
- Set the title and breadcrumbs with `usePageMeta({ title, crumbs?, back?, documentTitle? })` from `app/pageMeta`. The shell shows the title in the top bar (desktop) or header (phone) as the page `<h1>`, and sets `document.title` to "<title> · SPA". Do not render a second page `<h1>`; start your content at `<h2>` (`Section` does this).
- Layouts are set in `app/routes.tsx`: `page` (max 1440 px with gutters), `full` (compare), `fixed` (workbench: `100dvh`, no page scroll; the page fills the main area and manages its own scrolling), `bare` (share and report; the report is forced to Daylight).
- Links are real anchors. Build every href with `href.*` from `app/router` (`href.ball(id, { t, tab, mode })`, `href.compare({ a, b, sync })`, `href.filmGuide("behind")`, `href.workload({ log: true })` for `#/workload#log`).
- Query state: `useQueryParam("tab", "summary", BALL_TABS)` returns `[value, set]` and keeps the URL in sync (replace by default). `useQueryInt("t")` for frames. `useRoute()` gives `{ name, params, location: { query, anchor } }`.
- Current bowler: `useCurrentBowler()` from `lib/bowler` returns `{ bowler, bowlerId, bowlers, setBowlerId }`. It is stored in `localStorage` as `spa.v6.bowler`.
- Phones: pages already get bottom padding for the tab bar (`pb-tabbar`). Never add floating buttons.

## Tokens

- Colours come from CSS variables in `src/index.css`. Use the Tailwind names: `bg-surface-0..4`, `border-line-1..3`, `text-ink-1..4`, `bg-accent`, `text-accent-ink`, `text-accent-line`, `bg-accent-soft`, `text-positive|warning|negative|info`, `text-status-on-track`, `text-status-focus`, and the data roles `text-data-legs|trunk|arm|wrist|lead|head|com|ball|ghost|draw`. Opacity modifiers work (`bg-negative/10`).
- No raw hex in components. Canvas and three.js read values from `useTokens()` (theme-aware, re-renders on theme change) in `ui/tokens.ts`; SVG can use `cssVar.*` and `dataVar.*` strings (`var(--...)`).
- Type: `text-caption`, `text-label` (uppercase eyebrow, one per card at most), `text-sm`, `text-base`, `text-lg`, `text-title`, `text-headline`, `text-display`, `text-display-xl` (one per screen). Numbers: add `tabular` (MetricValue, charts and `<td>` already do).
- Radii `rounded-chip|control|card|sheet|full`; shadows `shadow-card|pop`; motion `duration-fast|base|slow` with `ease-std`. Reduced motion zeroes the durations.
- Accent is only for the primary button, playhead, active nav, selection, focus ring and key highlights. Never a status colour.
- `ThemeScope` forces a theme on a subtree. `useTheme`, `setTheme` and `useResearchView` live in `lib/prefs`.

## Primitives (`import { ... } from "../../ui"`)

- Actions: `Button` (primary, secondary, ghost, danger; sm, md, lg; `loading`), `LinkButton` (navigation stays an `<a>`), `IconButton` and `IconLink` (`aria-label` is required by type), `ButtonGroup`, `Segmented`, `Toggle`, `Switch`.
- Inputs: `Input`, `Textarea`, `Select` (native; use `placeholder` for an empty first option), `Combobox`, `Slider`, `NumberStepper` (`allowEmpty` for optional values such as RPE), `Checkbox`, `RadioGroup`. Every input takes a `label` (use `hideLabel` to keep it for screen readers only), `hint` and `error`.
- Containers: `Card`, `CardHeader`, `CardBody`, `Panel`, `Section`, `Divider`, `Tabs` (roving tabindex; bind `value` to `useQueryParam`), `Accordion`.
- Overlays share one layer manager: outside press and Escape close the top layer, focus returns to the trigger, `Dialog` and `Sheet` trap focus and make the rest of the page inert. `Menu` and `Popover` take a `trigger={(props) => <Button {...props}>...</Button>}` render prop; spread the props onto a button. `Tooltip` wraps one focusable element.
- Feedback: `toast({ title, description?, tone?, action? })` from anywhere. Use `action: { label: "Undo", onClick }` for undo, and `action: { label: "Download", href, download }` for finished exports (no popups after an await). Also `Skeleton`, `Spinner`, `ProgressBar`, `EmptyState` (icon, title, body, one action) and `ErrorState` (pass the thrown `error`; it shows plain words and a retry).
- Identity: `Avatar`, `ArmBadge`, `Kbd` (hidden on coarse pointers), `Tag`.
- Targets are at least 44 px on coarse pointers (`min-h-target`/`min-w-target`). Keep using the primitives and you get this for free.

## Honesty primitives (spec 9)

- `MetricValue metric={estimate} variant="hero|tile|row"`. It prints the value, unit and "likely 27 to 65°" in `ink-2`. It refuses to print a bare number: a suppressed metric, a refused view or a missing interval renders a `Refusal` with the reason. Pass `unlockSection` (a film guide section) and `unlockHint` for "How to unlock". A metric with a backend `bound` ("lower" or "upper") and `bound_value` reads "at least X" or "at most X" with no point value; `oneSided="upper"` forces "at most X" for spreads at or below the noise floor. `showStatus` shows the backend `verdict`; never compute a status in the UI.
- `IntervalBar` takes `domain` (the physical bounds the interval is clamped to), an optional `reference` band (cohort, source and n in a tooltip), `bound` plus `bound_value` from the metric, and `oneSided`. One-sided bars run open to the domain edge with no point tick.
- `StatusBadge status reason`: colour plus icon plus word.
- `ViewQuality grade`: four bars plus the word, for capture grades and per-metric observability.
- `ChangeBadge current previous unit` applies |a - b| > 1.96 sqrt(sa² + sb²). If the server already sent a `change` (compare, baseline, retest), pass `change` instead.
- Words to use, and the ICC sentence, come from `lib/vocabulary` (`eventLabel`, `VIEW_LABEL`, `GRADE_LABEL`, `PHASE_LABEL`, `LENGTH_ZONES`, `ICC_ELBOW_SENTENCE`, `useVocabulary()` for research-view acronyms).
- Formatting comes from `lib/format`: `useFormat()` gives `metric`, `interval`, `delta` and `value` bound to the user's units (km/h or mph, m or ft), plus `formatDate`, `formatDateLong`, `formatRelative`, `isoLocalDate` (local day, never UTC) and `formatSignedMs`. `formatMetric` returns `primary` (the big text, "41°" or "At least 160°") and `secondary` (the range, empty for one-sided readings); render those rather than `valueWithUnit` plus `interval`. `oneSidedOf(m)` is the one rule for one-sided readings.

## Charts

All SVG on d3, sized to their container, 12 px axis text, themed through CSS variables: `ChartFrame` (scales, axes, gridlines, event lines, playhead, press-and-drag seek), `TimeSeries` (lines with a likely-range band; null y leaves a gap), `IntervalDots`, `SmallMultiples`, `Sparkline`, `ScatterEllipse` (equal aspect, true ellipses), `PitchMap` (to scale per Laws 7 and 8, broadcast length bands), `StackedPhaseBar` (ms or %, with a reference row), `KinematicLanes` (states "Order not resolvable" or "Needs 120 fps or more"; never scored). Give every chart an `ariaLabel`.

## Keyboard

- One registry: `useKeymap(bindings, { region?, fallback?, enabled? })` from `lib/keymap`. A binding is `{ keys: "space" | ["arrowleft", ","] | "shift+arrowleft" | "alt+1" | "mod+k", run, description, group }`.
- Bindings never fire while focus is in a field, button, link, tab, slider, menu item, option, radio, checkbox, switch or contentEditable. Only `global: true` bindings (modifier shortcuts) do.
- Scope page keys to a region ref (the workbench stage). Clicking a non-focusable part of the region focuses it. `fallback: true` lets the region take keys when nothing has focus (page load).
- Every registered binding shows in the `?` overlay automatically (`openKeymapOverlay()` opens it).

## Playback (the one clock)

- Wrap a ball view in `PlaybackProvider` from `lib/playback` with `numFrames`, `fps`, `frameTimesMs` (telemetry `frame_pts_ms`), `events` (`{ bfc, ffc, uah, br, ft }` analysis frames), `initialFrame` and `onSettledFrame` (write `t` to the URL).
- `usePlayback()` re-renders every frame: `frame`, `playing`, `rate`, `loopRange`, `msFromOrigin` (for "+12 ms from release"), `frameTimeMs(f)` and every control. `usePlaybackControls()` is stable for buttons, and canvas code can read `frameRef` or `subscribeFrame`.
- Controls: `togglePlay`, `step(±n)`, `seek(f)`, `seekToEvent("br")`, `prevEvent`, `nextEvent`, `loopIn`, `loopOut`, `clearLoop`, `goStart`, `goEnd`, `shuttle(-1 | 0 | 1)`, `setRate`, `setOrigin`.
- `usePlaybackKeys(regionRef)` registers the spec 8.5 transport keys on that region. Feature keys (G, Z, 1 to 9, P, + and -, R) are registered by the feature with `useKeymap`.

## Data

- `lib/types.ts` holds every response type (spec 10, checked against `server/routes_v6.py` and `server/app.py`). There is no `any`.
- `lib/api.ts` is the only client. Never call `fetch` in features. Errors are `ApiError` with plain `message`, `hint`, `code`, `status` and `fields`; use `errorMessage(err)` or `ErrorState`. State-changing calls carry the install token automatically. Uploads use `api.uploads.*`, which report progress and return 202 `{ job_id }`; poll with `useJob(jobId)` and read results with `uploadJobResult`, `scanJobResult` or `batchJobResult`.
- `lib/queries` has one TanStack Query hook per resource, with stale times set: `useOverview`, `useHealth`, `useBowlers`, `useBowler`, `useProgress`, `useLibrary`, `useSessionSummary`, `useDelivery`, `useBaseline`, `useBallSuggest`, `useWorkload`, `usePlan`, `useDrills`, `useSquad`, `useDictionary`, `useArchetypes`, `useCompare`, `useJob`, `useDeleted`, `useFieldLog`, `useSharedBall`. Mutation hooks (`usePatchDelivery`, `useDeleteDelivery` plus `useRestoreDelivery` for Undo, `useRecompute`, `useEditEvents`, `useMarkBall`, `useSetRadar`, `useLogWorkload` plus `useDeleteWorkload` for Undo, `useUpdatePlan`, `useCreateBowler` and others) invalidate the lists they affect.
