import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Bell, Download, Ellipsis, Pause, Play, Plus, SkipBack, SkipForward, Trash2, Upload, Video } from "lucide-react";
import { useKeymap } from "../../lib/keymap";
import { openKeymapOverlay } from "../../lib/KeymapOverlay";
import { PlaybackProvider, PLAYBACK_RATES, usePlayback, usePlaybackKeys, type PlaybackRate } from "../../lib/playback";
import { formatSignedMs } from "../../lib/format";
import { setResearchView, useResearchView } from "../../lib/prefs";
import { eventChip } from "../../lib/vocabulary";
import {
  Accordion,
  Disclosure,
  Eyebrow,
  PageHeader,
  PageTabs,
  Steps,
  Terminal,
  Triangle,
  ArmBadge,
  Avatar,
  Button,
  Card,
  CardHeader,
  ChangeBadge,
  Checkbox,
  Combobox,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  IntervalBar,
  IntervalDots,
  KinematicLanes,
  Kbd,
  LinkButton,
  Menu,
  MetricValue,
  NumberStepper,
  PitchMap,
  Popover,
  ProgressBar,
  RadioGroup,
  Refusal,
  ScatterEllipse,
  Section,
  Segmented,
  Select,
  Sheet,
  Skeleton,
  Slider,
  SmallMultiples,
  Spinner,
  StackedPhaseBar,
  StatusBadge,
  Switch,
  Tabs,
  Tag,
  Textarea,
  ThemeScope,
  TimeSeries,
  Toggle,
  Tooltip,
  ViewQuality,
  toast,
  type SeriesColour,
} from "../../ui";
import { ApiError } from "../../lib/api";
import { usePageMeta } from "../pageMeta";
import { href } from "../router";
import { FpsPrompt } from "../../features/capture/shared/FpsPrompt";
import {
  ballDots,
  bounces,
  kneeSeries,
  lanesOverlap,
  lanesResolved,
  metricBoundLower,
  metricBoundUpper,
  metricKnee,
  metricNoInterval,
  metricSideLean,
  metricSpeed,
  metricStrong,
  metricSuppressed,
  phaseReference,
  phases,
  releaseCloud,
  sparkValues,
  trunkSeries,
} from "./galleryData";
import type { VerdictStatus } from "../../lib/types";

const STATUSES: VerdictStatus[] = ["strong", "on_track", "watch", "focus", "no_reference", "uncertain", "not_visible"];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-b border-line-1 py-4 last:border-0 md:flex-row md:items-start md:gap-6">
      <div className="w-40 shrink-0 pt-2 text-label text-ink-3">{label}</div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

function Swatch({ name, cssVar }: { name: string; cssVar: string }) {
  return (
    <div className="flex w-28 flex-col gap-1.5">
      <span className="h-12 rounded-card shadow-card" style={{ background: `var(${cssVar})` }} />
      <span className="font-mono text-[11px] text-ink-3">{name}</span>
    </div>
  );
}

/** The stage scope over a dark photo-like ground: what controls and drawings over video look like (spec 3.2). */
function StageStrip() {
  return (
    <div
      className="relative overflow-hidden rounded-card bg-video p-6"
      style={{
        backgroundImage:
          "radial-gradient(ellipse at 25% 15%, color-mix(in srgb, var(--on-video) 22%, transparent), transparent 55%), radial-gradient(ellipse at 80% 90%, color-mix(in srgb, var(--on-video) 10%, transparent), transparent 50%)",
      }}
    >
      <ThemeScope theme="stage" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2 rounded-control bg-surface-0 p-1.5">
          <Segmented size="sm" label="Stage mode" value="video" onChange={() => undefined} options={[{ value: "video", label: "Video" }, { value: "3d", label: "3D" }, { value: "both", label: "Both" }]} />
          <Toggle size="sm" pressed onPressedChange={() => undefined}>
            Skeleton
          </Toggle>
          <Toggle size="sm" pressed={false} onPressedChange={() => undefined}>
            Trails
          </Toggle>
          <Button size="sm" variant="ghost">
            Draw
          </Button>
          <IconButton size="sm" aria-label="Pause" icon={<Pause size={16} strokeWidth={1.5} />} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm">
            Primary on video
          </Button>
          <Button size="sm">Secondary</Button>
          <StatusBadge status="strong" />
          <StatusBadge status="on_track" />
          <StatusBadge status="uncertain" />
          <Triangle size={12} direction="down" label="Playhead" />
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <span className="text-ink-1">Ink 1</span>
          <span className="text-ink-2">Ink 2</span>
          <span className="text-ink-3">Ink 3</span>
          <span className="text-ink-4">Ink 4</span>
          <span className="text-positive">Bowling arm</span>
          {(["legs", "arm", "lead", "ghost"] as SeriesColour[]).map((c) => (
            <span key={c} title={c} className="h-4 w-4 rounded-full" style={{ background: `var(--data-${c})` }} />
          ))}
        </div>
      </ThemeScope>
    </div>
  );
}

function Transport() {
  const p = usePlayback();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <IconButton aria-label="Back 1 frame" icon={<SkipBack size={18} strokeWidth={1.75} />} onClick={() => p.step(-1)} />
        <IconButton
          variant="primary"
          aria-label={p.playing ? "Pause" : "Play"}
          icon={p.playing ? <Pause size={18} strokeWidth={2} /> : <Play size={18} strokeWidth={2} />}
          onClick={p.togglePlay}
        />
        <IconButton aria-label="Forward 1 frame" icon={<SkipForward size={18} strokeWidth={1.75} />} onClick={() => p.step(1)} />
        <Segmented
          size="sm"
          label="Speed"
          value={String(p.rate)}
          onChange={(v) => p.setRate(Number(v) as PlaybackRate)}
          options={PLAYBACK_RATES.map((r) => ({ value: String(r), label: `${r}×` }))}
        />
        {(["bfc", "ffc", "br"] as const).map((k) => (
          <Button key={k} size="sm" variant="ghost" onClick={() => p.seekToEvent(k)}>
            {eventChip(k, false)}
          </Button>
        ))}
        <span className="ml-auto font-mono text-sm tabular text-ink-2">
          {formatSignedMs(p.msFromOrigin)} from release · frame {p.frame}
        </span>
      </div>
      <input
        type="range"
        aria-label="Playhead"
        min={0}
        max={p.numFrames - 1}
        value={p.frame}
        onChange={(e) => p.seek(Number(e.target.value))}
        className="spa-range w-full"
        style={{ ["--fill" as string]: `${(p.frame / (p.numFrames - 1)) * 100}%` }}
      />
      <TimeSeries
        ariaLabel="Front knee angle over the delivery stride, sample data"
        height={160}
        series={[{ id: "knee", label: "Front knee", colour: "legs", points: kneeSeries }]}
        unit="°"
        xFormat={(v) => `${v > 0 ? "+" : ""}${Math.round(v)}`}
        events={[{ x: -160, label: "BFC" }, { x: -100, label: "FFC" }, { x: 0, label: "BR" }]}
        playhead={-200 + (p.frame / (p.numFrames - 1)) * 360}
        onSeek={(x) => p.seek(Math.round(((x + 200) / 360) * (p.numFrames - 1)))}
        legend={false}
      />
    </div>
  );
}

function PlaybackDemo() {
  const region = useRef<HTMLDivElement>(null);
  return (
    <PlaybackProvider numFrames={90} fps={240} events={{ bfc: 10, ffc: 30, uah: 44, br: 55, ft: 80 }}>
      <RegionKeys region={region} />
      <div ref={region} className="card-surface p-4 outline-none focus-visible:ring-2 focus-visible:ring-focus">
        <p className="mb-3 text-sm text-ink-3">
          Click inside this box, then use Space, the arrow keys, J K L, [ ] or Alt+1 to Alt+5. Keys never fire while a button or field has focus.
        </p>
        <Transport />
      </div>
    </PlaybackProvider>
  );
}

function RegionKeys({ region }: { region: RefObject<HTMLDivElement> }) {
  usePlaybackKeys(region);
  return null;
}

export default function DevGalleryPage() {
  usePageMeta({
    title: "UI gallery",
    eyebrow: "Studio v7 Paper",
    description: "Every primitive and chart with sample data, in one paper column. For QA only; not linked from the navigation.",
  });
  const research = useResearchView();
  const [stepAt, setStepAt] = useState(1);
  const [seg, setSeg] = useState<"video" | "split" | "3d">("video");
  const [pressed, setPressed] = useState(true);
  const [sw, setSw] = useState(false);
  const [text, setText] = useState("");
  const [combo, setCombo] = useState<string | null>("b2");
  const [slider, setSlider] = useState(60);
  const [stepper, setStepper] = useState<number | null>(24);
  const [checks, setChecks] = useState({ a: true, b: false });
  const [radio, setRadio] = useState<"right" | "left">("right");
  const [tab, setTab] = useState<"summary" | "metrics" | "moments">("summary");
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState<"bottom" | "right" | null>(null);
  const [tags, setTags] = useState(["stock", "nets", "yorker"]);
  useKeymap([{ keys: "g", run: () => toast({ title: "G pressed (page binding)" }), description: "Gallery test key", group: "UI gallery" }]);

  return (
    <div className="flex flex-col gap-16">
      <div className="flex flex-wrap items-center gap-4">
        <Switch label="Research view" checked={research} onChange={setResearchView} className="w-72" />
        <Button variant="ghost" onClick={openKeymapOverlay} iconAfter={<Kbd keys="?" />}>
          Keyboard shortcuts
        </Button>
      </div>

      <Section title="Stage scope" eyebrow="Over video" description="data-theme=stage flips the tokens for controls drawn on a dark photo.">
        <StageStrip />
      </Section>

      <Section title="Page structure" eyebrow="New in v7">
        <div className="flex flex-col gap-6">
          <Card>
            <PageHeader
              level={2}
              eyebrow="Learn the action"
              title="The fast-bowling action, one moment at a time"
              description="Five moments, each with what to look for and a drill. Your own frame sits beside the reference figure."
              actions={<Button>Open the lesson</Button>}
            />
            <PageTabs
              className="mt-8"
              label="Gallery tabs"
              items={[
                { id: "plan", label: "Plan", href: "#/dev/ui", current: true },
                { id: "learn", label: "Learn the action", href: "#/dev/ui", current: false },
                { id: "drills", label: "Drills", href: "#/dev/ui", current: false },
              ]}
            />
          </Card>
          <Card inverted>
            <Steps
              label="Your next step"
              current={["film", "review", "practise", "retest"][stepAt]}
              steps={[
                { id: "film", label: "Film", done: stepAt > 0 },
                { id: "review", label: "Review", done: stepAt > 1 },
                { id: "practise", label: "Practise", done: stepAt > 2 },
                { id: "retest", label: "Retest" },
              ]}
            />
            <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h3 className="text-title text-ink-1">Review your latest ball</h3>
                <p className="mt-1 text-base text-ink-2">The inverted card holds the single most important thing on a screen.</p>
              </div>
              <Button variant="primary" onClick={() => setStepAt((s) => (s + 1) % 4)}>
                Next stage
              </Button>
            </div>
          </Card>
          <Card>
            <Row label="Eyebrow, triangle">
              <Eyebrow>Sunday 29 Nov · Asha</Eyebrow>
              <Eyebrow strong>Above a page title</Eyebrow>
              <Triangle size={8} />
              <Triangle size={12} direction="right" />
              <Triangle size={18} direction="down" />
              <Triangle size={24} direction={30} label="Rotated triangle" />
            </Row>
            <Row label="Steps">
              <Steps
                label="Analysis steps"
                current="review"
                steps={[
                  { id: "film", label: "Film", done: true },
                  { id: "review", label: "Review" },
                  { id: "improve", label: "Improve" },
                ]}
              />
            </Row>
            <Row label="Disclosure">
              <div className="flex flex-col gap-1">
                <Disclosure label="Evidence">
                  Worthington et al. (2013) measured 20 elite male bowlers. The range is wide, so a single ball rarely settles a verdict.
                </Disclosure>
                <Disclosure label="How this is measured" defaultOpen>
                  The knee angle at front-foot landing, from the side-on camera, with the frame-timing error added to the range.
                </Disclosure>
              </div>
            </Row>
            <Row label="Terminal">
              <Terminal
                className="w-full max-w-lg"
                label="Analysis progress"
                title="Analysis"
                lines={[
                  { id: "1", text: "Clip received, 240 fps, 3.1 s", state: "done", meta: "0.4 s" },
                  { id: "2", text: "Finding the bowler", state: "done", meta: "2.1 s" },
                  { id: "3", text: "Tracking 744 frames", state: "running", meta: "61%" },
                  { id: "4", text: "Finding the key moments", state: "pending" },
                  { id: "5", text: "Ball tracking failed: no ball visible", state: "failed" },
                ]}
              />
            </Row>
          </Card>
        </div>
      </Section>

      <Section title="Tokens">
        <Card>
          <Row label="Surfaces">
            {["0", "1", "2", "3", "4"].map((n) => (
              <Swatch key={n} name={`bg-${n}`} cssVar={`--bg-${n}`} />
            ))}
          </Row>
          <Row label="Lines and inks">
            {["line-1", "line-2", "line-3", "ink-1", "ink-2", "ink-3", "ink-4"].map((n) => (
              <Swatch key={n} name={n} cssVar={`--${n}`} />
            ))}
          </Row>
          <Row label="Accent and status">
            {["accent", "accent-line", "accent-soft", "focus", "info", "positive", "warning", "negative", "status-on-track", "status-focus"].map((n) => (
              <Swatch key={n} name={n} cssVar={`--${n}`} />
            ))}
          </Row>
          <Row label="Data colours">
            {["legs", "trunk", "arm", "wrist", "lead", "head", "com", "ball", "ghost", "draw"].map((n) => (
              <Swatch key={n} name={n} cssVar={`--data-${n}`} />
            ))}
          </Row>
          <Row label="Type scale">
            <div className="flex flex-col gap-2">
              <span className="text-display-xl">128</span>
              <span className="text-display">41°</span>
              <span className="text-headline">Page headline</span>
              <span className="text-title">Section title</span>
              <span className="text-lg">Card title</span>
              <span className="text-base">Body text at the base size, with tabular numbers 0123456789.</span>
              <span className="text-sm">Dense list text</span>
              <span className="text-caption text-ink-3">Caption and axis labels</span>
              <span className="text-label text-ink-3">Eyebrow label</span>
              <span className="font-mono text-sm">00:03.42 · frame 128</span>
            </div>
          </Row>
        </Card>
      </Section>

      <Section title="Actions">
        <Card>
          <Row label="Button variants">
            <Button variant="primary" icon={<Plus size={16} strokeWidth={1.5} />}>
              Analyse a ball
            </Button>
            <Button>Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger" icon={<Trash2 size={16} strokeWidth={1.5} />}>
              Delete
            </Button>
            <LinkButton href={href.capture()} variant="secondary">
              Link button
            </LinkButton>
            <LinkButton href={href.capture()} variant="primary" size="sm" pill>
              Pill
            </LinkButton>
          </Row>
          <Row label="Sizes and states">
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
            <Button variant="primary" loading>
              Saving
            </Button>
            <Button disabled>Disabled</Button>
          </Row>
          <Row label="Icon buttons">
            <IconButton aria-label="Upload" icon={<Upload size={18} strokeWidth={1.75} />} />
            <IconButton aria-label="Film" variant="secondary" icon={<Video size={18} strokeWidth={1.75} />} />
            <IconButton aria-label="Add" variant="primary" icon={<Plus size={18} strokeWidth={2} />} />
            <IconButton aria-label="Notifications" aria-pressed icon={<Bell size={18} strokeWidth={1.75} />} />
            <IconButton aria-label="Loading" loading icon={<Bell size={18} />} />
          </Row>
          <Row label="Segmented">
            <Segmented label="Stage mode" value={seg} onChange={setSeg} options={[{ value: "video", label: "Video" }, { value: "split", label: "Video + 3D" }, { value: "3d", label: "3D" }]} />
          </Row>
          <Row label="Toggle, switch">
            <Toggle pressed={pressed} onPressedChange={setPressed}>
              Skeleton
            </Toggle>
            <Toggle pressed={!pressed} onPressedChange={(v) => setPressed(!v)} size="sm">
              Trails
            </Toggle>
            <Switch label="Hide names on shares" description="On by default for juniors." checked={sw} onChange={setSw} className="w-80" />
          </Row>
        </Card>
      </Section>

      <Section title="Inputs">
        <Card className="grid gap-5 md:grid-cols-2">
          <Input label="Label" placeholder="Ball 3" value={text} onChange={(e) => setText(e.target.value)} hint="Shown in the library and the report." />
          <Input label="Height" value="300" onChange={() => undefined} error="Enter a height between 100 and 230 cm." />
          <Textarea label="Coach note" placeholder="What to look for at front-foot landing" />
          <Select
            label="View"
            placeholder="Pick a view"
            options={[
              { value: "side_on", label: "Side-on" },
              { value: "behind", label: "Behind the bowler" },
              { value: "front_on", label: "Front-on" },
            ]}
            defaultValue=""
          />
          <Combobox
            label="Ball B"
            value={combo}
            onChange={setCombo}
            options={[
              { value: "b1", label: "Ball 1", description: "25 Nov nets · side-on", group: "Same session" },
              { value: "b2", label: "Ball 2", description: "25 Nov nets · side-on", group: "Same session" },
              { value: "b3", label: "Ball 7", description: "18 Nov nets · side-on", group: "Earlier" },
              { value: "ref", label: "Side-on reference model", description: "Reference model, not a real player", group: "References" },
            ]}
          />
          <Slider label="Ghost opacity" value={slider} onChange={setSlider} formatValue={(v) => `${v}%`} />
          <NumberStepper label="Balls bowled" value={stepper} onChange={setStepper} min={0} max={500} unit="balls" />
          <NumberStepper label="Effort (RPE, optional)" value={null} onChange={() => undefined} min={1} max={10} allowEmpty hint="Leave empty if not sure." />
          <div className="flex flex-col">
            <Checkbox label="Count toward this week" checked={checks.a} onChange={(v) => setChecks((c) => ({ ...c, a: v }))} />
            <Checkbox label="Include notes in the share" description="Coach notes become visible to anyone with the link." checked={checks.b} onChange={(v) => setChecks((c) => ({ ...c, b: v }))} />
            <Checkbox label="Select all" checked={false} indeterminate onChange={() => undefined} />
            <Checkbox label="Disabled" checked disabled onChange={() => undefined} />
          </div>
          <RadioGroup
            label="Bowling arm"
            value={radio}
            onChange={setRadio}
            options={[
              { value: "right", label: "Right-arm" },
              { value: "left", label: "Left-arm", description: "Mirror is offered in Compare when arms differ." },
            ]}
          />
        </Card>
      </Section>

      <Section title="Containers">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader eyebrow="This week" title="Balls against the guideline" subtitle="Under 15 · ECB 2025" actions={<Button size="sm" variant="ghost">Open</Button>} />
            <p className="text-base text-ink-2">Cards are white with a hairline ring. One eyebrow at most per card; no card inside a card.</p>
          </Card>
          <Card>
            <Tabs
              label="Inspector"
              value={tab}
              onChange={setTab}
              items={[
                { value: "summary", label: "Summary" },
                { value: "metrics", label: "Metrics", count: 24 },
                { value: "moments", label: "Moments" },
              ]}
              panelClassName="pt-4 text-base text-ink-2"
            >
              {tab === "summary" ? "Summary panel content." : tab === "metrics" ? "Metrics panel content." : "Moments panel content."}
            </Tabs>
            <Accordion
              className="mt-5"
              defaultOpen={["a"]}
              items={[
                { id: "a", title: "Run-up", meta: "2 metrics", content: "Run-up speed and stride rhythm." },
                { id: "b", title: "Front-foot landing", meta: "5 metrics", content: "Front knee, trunk lean and alignment." },
                { id: "c", title: "Release", meta: "4 metrics", content: "Arm angle and release height." },
              ]}
            />
          </Card>
        </div>
      </Section>

      <Section title="Overlays" description="Shared layer manager: outside press, Escape, focus return, arrow keys, focus trap and inert background.">
        <Card>
          <Row label="Menu, popover, tooltip">
            <Menu
              label="More actions"
              trigger={(props) => <IconButton {...props} aria-label="More actions" variant="secondary" icon={<Ellipsis size={18} strokeWidth={1.75} />} />}
              items={[
                { id: "a", label: "Compare with previous", onSelect: () => toast({ title: "Compare chosen" }) },
                { id: "b", label: "Export CSV", icon: <Download size={16} strokeWidth={1.75} />, href: "#/dev/ui", hint: "CSV" },
                { type: "separator", id: "s" },
                { id: "c", label: "Delete ball", danger: true, icon: <Trash2 size={16} strokeWidth={1.75} />, onSelect: () => toast({ title: "Ball deleted", action: { label: "Undo", onClick: () => toast({ title: "Restored", tone: "success" }) } }) },
              ]}
            />
            <Popover label="About this number" trigger={(props) => <Button {...props}>Info popover</Button>}>
              <p className="text-base text-ink-2">Definition, convention for this arm, interval method and source appear here.</p>
            </Popover>
            <Tooltip content="Tooltips show on hover and keyboard focus.">
              <Button variant="ghost">Hover me</Button>
            </Tooltip>
          </Row>
          <Row label="Dialog, sheets">
            <Button onClick={() => setDialog(true)}>Open dialog</Button>
            <Button onClick={() => setSheet("bottom")}>Bottom sheet</Button>
            <Button onClick={() => setSheet("right")}>Right sheet</Button>
          </Row>
        </Card>
        <Dialog
          open={dialog}
          onClose={() => setDialog(false)}
          title="Delete this ball?"
          description="It moves to Recently deleted for 30 days."
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialog(false)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => setDialog(false)}>
                Delete
              </Button>
            </>
          }
        >
          <Input label="Reason (optional)" />
        </Dialog>
        <Sheet open={sheet !== null} side={sheet ?? "bottom"} onClose={() => setSheet(null)} title="Tools">
          <p className="text-base text-ink-2">Drawing tools live here on phones. Drag the handle down or press Escape to close.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm">Line</Button>
            <Button size="sm">Angle</Button>
            <Button size="sm">Circle</Button>
          </div>
        </Sheet>
      </Section>

      <Section title="Feedback">
        <Card>
          <Row label="Toasts">
            <Button onClick={() => toast({ title: "Saved" })}>Neutral</Button>
            <Button onClick={() => toast({ title: "Metrics updated with your event edits", tone: "success" })}>Success</Button>
            <Button onClick={() => toast({ title: "Logged 24 balls", action: { label: "Undo", onClick: () => toast({ title: "Log removed" }) } })}>With undo</Button>
            <Button onClick={() => toast({ title: "Reel ready", tone: "info", action: { label: "Download", href: "#/dev/ui", download: "reel.mp4" } })}>Export ready</Button>
            <Button onClick={() => toast({ title: "Upload failed", description: "The studio could not read that file type. Export it as MP4 and try again.", tone: "error" })}>Error</Button>
          </Row>
          <Row label="Loading">
            <Spinner label="Loading" />
            <Skeleton width={160} />
            <Skeleton width={36} height={36} round />
            <div className="w-64">
              <Skeleton lines={3} />
            </div>
          </Row>
          <Row label="Progress">
            <ProgressBar value={0.42} label="Uploading clip" showLabel className="w-64" />
            <ProgressBar label="Analysing" showLabel className="w-64" />
          </Row>
        </Card>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Card>
            <EmptyState compact icon={<Video size={20} strokeWidth={1.5} />} title="No balls yet" body="Film a few balls at the nets, then add them here." action={<Button variant="primary">Analyse a ball</Button>} />
          </Card>
          <Card>
            <ErrorState compact error={new ApiError(503, { code: "engine_unavailable", message: "The analysis engine is not available right now.", hint: "Start the GPU worker and try again." })} onRetry={() => undefined} />
          </Card>
        </div>
      </Section>

      <Section title="Identity">
        <Card>
          <Row label="Avatar, arm badge">
            <Avatar name="Sam Patel" size="sm" />
            <Avatar name="Sam Patel" />
            <Avatar name="Jo" size="lg" />
            <ArmBadge arm="right" />
            <ArmBadge arm="left" />
          </Row>
          <Row label="Keys">
            <Kbd keys="mod+k" />
            <Kbd keys="space" />
            <Kbd keys="shift+arrowleft" />
            <Kbd keys="alt+4" />
            <Kbd keys="?" />
          </Row>
          <Row label="Tags">
            {tags.map((t) => (
              <Tag key={t} onRemove={() => setTags((x) => x.filter((y) => y !== t))} removeLabel={`Remove tag ${t}`}>
                {t}
              </Tag>
            ))}
            <Tag tone="sample">Sample</Tag>
            <Tag tone="accent">Selected</Tag>
            <Tag tone="info">Calibrated</Tag>
            <Tag tone="warning">Held frames</Tag>
            <Tag tone="negative">Unusable</Tag>
          </Row>
        </Card>
      </Section>

      <Section title="Data honesty primitives" description="No bare numbers: every value carries its range, or a refusal says why and how to fix it.">
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <MetricValue metric={metricSpeed} variant="hero" xl label="Ball speed" />
          </Card>
          <Card>
            <MetricValue metric={metricKnee} variant="tile" showStatus showQuality />
          </Card>
          <Card>
            <MetricValue metric={metricSideLean} variant="tile" showStatus showQuality />
          </Card>
          <Card>
            <MetricValue metric={metricSuppressed} variant="tile" unlockSection="behind" unlockHint="Film from behind the bowler." />
          </Card>
          <Card>
            <MetricValue metric={metricNoInterval} variant="tile" />
          </Card>
          <Card>
            <MetricValue
              metric={{ value: 1.8, ci_low: 0, ci_high: 2.9, unit: "cm", plain_label: "Release spread" }}
              oneSided="upper"
              variant="tile"
              footer={<span className="text-sm text-ink-3">At or below measurement noise.</span>}
            />
          </Card>
          <Card>
            <MetricValue metric={metricBoundLower} variant="tile" />
          </Card>
        </div>
        <Card className="mt-4">
          <Row label="Rows">
            <div className="flex w-full flex-col divide-y divide-line-1">
              <MetricValue metric={metricKnee} variant="row" showStatus />
              <MetricValue metric={metricStrong} variant="row" showStatus />
              <MetricValue metric={metricSuppressed} variant="row" unlockSection="behind" />
              <MetricValue metric={metricBoundLower} variant="row" />
              <MetricValue metric={metricBoundUpper} variant="row" />
            </div>
          </Row>
          <Row label="Interval bars">
            <div className="flex w-full max-w-md flex-col gap-3">
              <IntervalBar value={158} ci_low={149} ci_high={167} unit="deg" domain={[120, 185]} label="Front knee" reference={{ lo: 148.5, hi: 186, cohort: "Elite male, n=20 (sample band)", source: "Gallery sample, not a citation", n: 20 }} />
              <IntervalBar value={21} ci_low={4} ci_high={37} unit="deg" domain={[0, 60]} label="Side lean" />
              <IntervalBar value={0.4} ci_low={-0.3} ci_high={1.2} unit="m" domain={[0, 1]} label="Clamped both ends" />
              <IntervalBar value={null} ci_low={0} ci_high={2.9} unit="cm" domain={[0, 10]} oneSided="upper" label="Release spread" />
              {[
                { m: metricBoundLower, domain: [120, 185] as [number, number], label: "Bound at least (front knee)" },
                { m: metricBoundUpper, domain: [0, 20] as [number, number], label: "Bound at most (elbow flare)" },
              ].map(({ m, domain, label }) => (
                <IntervalBar key={m.key} value={m.value} ci_low={m.ci_low} ci_high={m.ci_high} bound={m.bound} bound_value={m.bound_value} unit={m.unit} domain={domain} label={label} />
              ))}
            </div>
          </Row>
          <Row label="Frame-rate prompt">
            <FpsPrompt
              deliveryId="gallery_sample"
              question={{ message: "This looks like slow motion. What frame rate was it filmed at?", choices: [120, 240], likely: [240], analysedAt: 30 }}
              className="w-full max-w-xl"
            />
          </Row>
          <Row label="Status ramp">
            {STATUSES.map((s) => (
              <StatusBadge key={s} status={s} reason={`Backend reason for ${s}.`} />
            ))}
          </Row>
          <Row label="View quality">
            {(["clear", "fair", "rough", "unusable"] as const).map((g) => (
              <ViewQuality key={g} grade={g} legend />
            ))}
            {(["high", "moderate", "low", "unmeasurable", "refused"] as const).map((g) => (
              <ViewQuality key={g} grade={g} />
            ))}
          </Row>
          <Row label="Change badge">
            <ChangeBadge current={{ value: 41, ci_low: 37, ci_high: 45 }} previous={{ value: 35, ci_low: 32, ci_high: 38 }} unit="deg" />
            <ChangeBadge current={{ value: 31, ci_low: 28, ci_high: 34 }} previous={{ value: 36, ci_low: 33, ci_high: 39 }} unit="deg" />
            <ChangeBadge current={{ value: 41, ci_low: 27, ci_high: 55 }} previous={{ value: 35, ci_low: 22, ci_high: 48 }} unit="deg" />
            <ChangeBadge current={{ value: 41, ci_low: null, ci_high: null }} previous={{ value: 35, ci_low: 22, ci_high: 48 }} unit="deg" />
            <ChangeBadge unit="km/h" change={{ delta: 4.2, ci_low: 1.1, ci_high: 7.3, verdict: "changed_up" }} />
          </Row>
          <Row label="Refusal">
            <div className="flex w-full flex-col gap-3">
              <Refusal reason="Ball speed needs a calibrated view from behind the bowler." unlockHint="Film from behind at 60 fps or more with both sets of stumps in view." unlockSection="behind" />
              <Refusal variant="inline" reason="Order not resolvable at 25 fps." unlockSection="fps" />
            </div>
          </Row>
        </Card>
      </Section>

      <Section title="Charts" description="Custom SVG on d3-scale and d3-shape. Sample data.">
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader title="TimeSeries" subtitle="Lines with a likely-range band, events and playhead" />
            <TimeSeries
              ariaLabel="Front knee and trunk forward lean over the stride, sample data"
              series={[
                { id: "knee", label: "Front knee", colour: "legs", points: kneeSeries },
                { id: "trunk", label: "Trunk forward lean", colour: "trunk", points: trunkSeries, dashed: true },
              ]}
              unit="°"
              xLabel="ms from release"
              xFormat={(v) => `${v > 0 ? "+" : ""}${Math.round(v)}`}
              events={[{ x: -160, label: "BFC" }, { x: -100, label: "FFC" }, { x: 0, label: "BR" }]}
              playhead={-40}
            />
          </Card>
          <Card>
            <CardHeader title="IntervalDots" subtitle="Per-ball dots with whiskers, baseline and reference bands" />
            <IntervalDots
              ariaLabel="Shoulder counter-rotation per ball, sample data"
              points={ballDots}
              unit="°"
              xLabel="Ball in session"
              baseline={{ lo: 30, hi: 35, label: "Your baseline (last 10 balls)" }}
              reference={{ lo: 26, hi: 40, label: "Sample reference band" }}
              means={[{ x0: 1, x1: 6, value: 33 }, { x0: 7, x1: 12, value: 31.5 }]}
            />
          </Card>
          <Card>
            <CardHeader title="ScatterEllipse" subtitle="Release points with per-ball and session 95% ellipses" />
            <ScatterEllipse
              ariaLabel="Release point cloud, sample data"
              points={releaseCloud}
              group={{ cx: 0.32, cy: 2.14, ellipse: { semi_major: 0.09, semi_minor: 0.05, angle_deg: 20 }, label: "Session 95%" }}
              xLabel="Side of middle stump (m)"
              yLabel="Height (m)"
            />
          </Card>
          <Card>
            <CardHeader title="PitchMap" subtitle="To scale (Laws 7 and 8), batter's half" />
            <PitchMap ariaLabel="Bounce points, sample data" points={bounces} height={380} />
          </Card>
          <Card>
            <CardHeader title="StackedPhaseBar" subtitle="Against Felton et al. 2019 (male)" />
            <StackedPhaseBar
              ariaLabel="Phase durations, sample ball"
              phases={phases}
              reference={phaseReference}
              referenceLabel="Reference: Felton et al. (2019), J Sports Sci 37(6): 192 ± 31 ms and 103 ± 11 ms, male fast bowlers."
            />
          </Card>
          <Card>
            <CardHeader title="KinematicLanes" subtitle="Peak timing; never scored" />
            <div className="flex flex-col gap-6">
              <KinematicLanes ariaLabel="Peak timing, resolved order, sample" lanes={lanesResolved} xDomain={[-140, 30]} events={[{ x: 0, label: "BR" }]} fps={240} playhead={-30} />
              <KinematicLanes ariaLabel="Peak timing, overlapping ranges, sample" lanes={lanesOverlap} xDomain={[-140, 30]} fps={240} />
              <KinematicLanes ariaLabel="Peak timing at 25 fps, sample" lanes={lanesResolved} xDomain={[-140, 30]} fps={25} />
            </div>
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader title="SmallMultiples" subtitle="Equal panels for comparing numbers side by side" />
            <SmallMultiples
              panels={[
                { id: "s1", title: "Ball speed", subtitle: "km/h", aside: <ChangeBadge size="sm" unit="km/h" change={{ delta: 3, ci_low: 0.5, ci_high: 5.5, verdict: "changed_up" }} />, content: <TimeSeries ariaLabel="Ball speed by session, sample" height={110} legend={false} unit=" km/h" series={[{ id: "speed", label: "Ball speed", colour: "ink", points: sparkValues.map((y, i) => ({ x: i + 1, y })) }]} /> },
                { id: "s2", title: "Front knee at release", subtitle: "degrees", aside: <ChangeBadge size="sm" unit="deg" change={{ delta: -1, ci_low: -6, ci_high: 4, verdict: "no_change" }} />, content: <TimeSeries ariaLabel="Front knee by session, sample" height={110} legend={false} unit="°" series={[{ id: "knee", label: "Front knee", colour: "ink", points: [158, 160, 157, 161, 159, 162, 158].map((y, i) => ({ x: i + 1, y, sigma: 4 })) }]} /> },
              ]}
            />
          </Card>
        </div>
      </Section>

      <Section title="Playback clock and keymap" description="One clock, scoped keys, and the ? overlay.">
        <PlaybackDemo />
      </Section>
    </div>
  );
}
