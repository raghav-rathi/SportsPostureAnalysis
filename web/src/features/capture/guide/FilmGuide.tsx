import { useEffect, useMemo, type ReactNode } from "react";
import { Check, ExternalLink, Minus } from "lucide-react";
import { Accordion, Card, Checkbox, ErrorState, LinkButton, Skeleton, Tag, cx } from "../../../ui";
import { href, useLocation } from "../../../app/router";
import { useDictionary } from "../../../lib/queries";
import { persistedStore } from "../../../lib/storage";
import type { BallView, MetricDictionaryEntry } from "../../../lib/types";
import { BehindElevation, BehindPlan, ConeLayout, SideOnElevation, SideOnPlan, TwoPhonePlan } from "./SetupDiagrams";

/** Anchor ids. Other screens link to `#/capture?mode=guide#side-on` or `?section=side_on`. */
const SECTION_TO_ANCHOR: Record<string, string> = {
  side_on: "side-on",
  behind: "behind",
  front_on: "behind",
  dual: "two-phones",
  fps: "slow-motion",
  calibration: "no-stumps",
  framing: "checklist",
  lighting: "checklist",
};

const NAV: Array<{ id: string; label: string }> = [
  { id: "side-on", label: "Side-on phone" },
  { id: "behind", label: "Behind phone" },
  { id: "slow-motion", label: "Slow motion" },
  { id: "checklist", label: "Checklist" },
  { id: "unlocks", label: "What each setup unlocks" },
  { id: "junior", label: "Junior pitches" },
  { id: "no-stumps", label: "No stumps" },
  { id: "two-phones", label: "Two phones" },
];

const guideHref = (anchor: string) => `${href.filmGuide()}#${anchor}`;

function GuideSection({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24">
      <h2 id={`${id}-title`} className="text-title text-ink-1">
        {title}
      </h2>
      {lead ? <p className="mt-1 max-w-[72ch] text-base text-ink-2">{lead}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Legend({ items }: { items: Array<{ title: string; body: string }> }) {
  return (
    <ol className="grid gap-x-8 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
      {items.map((it, i) => (
        <li key={it.title} className="flex gap-3">
          <span className="tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent font-mono text-[12px] text-accent-ink" aria-hidden>
            {i + 1}
          </span>
          <div>
            <p className="text-base font-medium text-ink-1">{it.title}</p>
            <p className="mt-0.5 text-base text-ink-2">{it.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const SIDE_ON_LEGEND = [
  { title: "Square to the crease, 8 to 12 m away", body: "Stand the phone level with the popping crease, looking straight across the pitch. Closer than 8 m bends the body with perspective; further than 12 m makes the bowler small." },
  { title: "Bowler in the middle at landing", body: "Frame so the front foot lands near the centre of the picture. You need the last two strides, the delivery stride and the follow-through." },
  { title: "Whole action in frame", body: "Feet to the raised hand at release, with space either side. If the bowler leaves the frame, the studio cannot measure that part." },
  { title: "Tripod at hip height, about 1 m", body: "Landscape and level. A tripod, a fence post or a bag on a chair all work; the phone must not move during the ball." },
  { title: "120 to 240 fps, 1x lens", body: "Use slow motion. Keep the main 1x lens, no zoom, and lock focus and exposure on the crease before the bowler runs in." },
];

const BEHIND_LEGEND = [
  { title: "Behind the run-up, on the middle-stump line", body: "12 to 25 m back from the bowler's stumps, so the bowler runs away from the phone and stays out of its way." },
  { title: "Whole pitch in frame", body: "Both sets of stumps and the creases should be visible. The studio needs the far stumps for line and length and the near creases for scale." },
  { title: "Raised to 1.5 to 2 m", body: "Higher looks over the bowler's head at the pitch, so the bounce is clear. A tall tripod or a step works." },
  { title: "60 fps or more", body: "The ball moves about 0.6 m between frames at 130 km/h and 60 fps, so faster is better. Use the main lens or an optical zoom lens, never digital zoom." },
];

const CHECKLIST: Array<{ id: string; label: string; detail: string }> = [
  { id: "steady", label: "The phone is on a tripod or something solid", detail: "It must not pan, zoom or wobble during the ball." },
  { id: "level", label: "Landscape and level", detail: "The level gauge in Record now helps when your phone reports its tilt." },
  { id: "fps", label: "Slow motion is on", detail: "120 or 240 fps for the side-on phone, 60 fps or more for the behind phone." },
  { id: "lens", label: "Main 1x lens, focus and exposure locked", detail: "On iPhone, press and hold on the crease until the lock label shows at the top." },
  { id: "frame", label: "The whole action is in frame", detail: "From the last two strides to the follow-through, feet to raised hand." },
  { id: "marks", label: "Stumps and creases are visible", detail: "Or cones at measured distances; see No stumps below." },
  { id: "light", label: "The light is behind you or overhead", detail: "Do not film into the sun or a bright window; the bowler turns into a silhouette." },
  { id: "alone", label: "Only the bowler is in the run-up", detail: "Other people in the frame can be tracked by mistake." },
  { id: "file", label: "Send the original file", detail: "Use AirDrop, a cable or Share as file. Messaging apps shrink video and drop the slow motion." },
];

const checklistStore = persistedStore<string[]>(
  "spa.v6.filmChecklist",
  [],
  (raw) => {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  },
  (v) => JSON.stringify(v)
);

/** ECB Recommended Junior Formats, U9 to U17 (December 2018), "new pitch length (2019 and beyond)". */
const JUNIOR_PITCHES: Array<{ age: string; yards: string; note?: string }> = [
  { age: "Under 9", yards: "15", note: "Shorter than the studio can calibrate (16 yards). Mark 16 yards with cones for filming." },
  { age: "Under 10", yards: "17" },
  { age: "Under 11", yards: "17" },
  { age: "Under 12", yards: "18" },
  { age: "Under 13", yards: "19" },
  { age: "Under 14", yards: "21", note: "20 yards for girls" },
  { age: "Under 15", yards: "22", note: "20 yards for girls" },
  { age: "Under 17", yards: "22" },
];
const ECB_JUNIOR_URL =
  "https://www.wiltshirecricket.co.uk/uploads/assets/0354191d-a2ad-4b6f-b1232f66c44c89bc/ECB-Recommended-Junior-Formats-U9-U17-FINAL-Issued-December-2018.pdf";

/** A short list of the measurements people ask about first; the full list sits in the accordion. */
const HEADLINE_KEYS = [
  "front_knee_ffc_deg",
  "trunk_flexion_br_deg",
  "stride_length_pct_stature",
  "runup_speed_mps",
  "bfc_to_ffc_ms",
  "release_extension_m",
  "release_hand_height_m",
  "front_heel_crease_margin_cm",
  "arm_angle_release_deg",
  "release_side_m",
  "hip_shoulder_sep_bfc_deg",
  "shoulder_counter_rotation_deg",
  "ball_speed_kmh",
  "ball_length_from_stumps_m",
  "ball_line_from_middle_m",
];

const SETUP_COLUMNS: Array<{ label: string; views: BallView[] }> = [
  { label: "Side-on", views: ["side_on"] },
  { label: "Behind or front-on", views: ["behind", "front_on"] },
  { label: "Two phones", views: ["fused"] },
];

const METRIC_UNITS: Record<string, true> = { m: true, cm: true, "m/s": true, "km/h": true, kph: true };

function needs(e: MetricDictionaryEntry): string {
  const parts: string[] = [];
  if (e.min_fps && e.min_fps >= 50) parts.push(`${Math.round(e.min_fps)} fps or more`);
  if (METRIC_UNITS[e.unit.trim()]) parts.push("calibration");
  return parts.join(", ");
}

function UnlockTable({ entries }: { entries: MetricDictionaryEntry[] }) {
  return (
    <div className="overflow-x-auto rounded-card border border-line-1">
      <table className="w-full min-w-[560px] border-collapse text-left">
        <thead>
          <tr className="border-b border-line-1 bg-surface-1">
            <th scope="col" className="px-4 py-3 text-label text-ink-3">
              Measurement
            </th>
            {SETUP_COLUMNS.map((c) => (
              <th key={c.label} scope="col" className="px-3 py-3 text-center text-label text-ink-3">
                {c.label}
              </th>
            ))}
            <th scope="col" className="px-4 py-3 text-label text-ink-3">
              Also needs
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.key} className="border-b border-line-1 last:border-0">
              <th scope="row" className="px-4 py-2.5 text-base font-normal text-ink-1">
                <a href={href.metric(e.key)} className="underline decoration-line-3 underline-offset-4 hover:decoration-ink-1">
                  {e.plain_label}
                </a>
              </th>
              {SETUP_COLUMNS.map((c) => {
                const ok = c.views.some((v) => e.views.includes(v));
                return (
                  <td key={c.label} className="px-3 py-2.5 text-center">
                    {ok ? (
                      <Check size={16} strokeWidth={2} className="inline text-positive" aria-label="Yes" />
                    ) : (
                      <Minus size={16} strokeWidth={1.75} className="inline text-ink-4" aria-label="No" />
                    )}
                  </td>
                );
              })}
              <td className="px-4 py-2.5 text-sm text-ink-3">{needs(e) || "nothing extra"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Unlocks() {
  const q = useDictionary();
  const { headline, rest } = useMemo(() => {
    // The ICC elbow verdict is refused for good and never listed as something a setup unlocks.
    const all = (q.data ?? []).filter((e) => e.views.length > 0 && !e.key.startsWith("icc_"));
    const byKey = new Map(all.map((e) => [e.key, e]));
    const head = HEADLINE_KEYS.map((k) => byKey.get(k)).filter((e): e is MetricDictionaryEntry => !!e);
    const headSet = new Set(head.map((e) => e.key));
    return { headline: head, rest: all.filter((e) => !headSet.has(e.key)) };
  }, [q.data]);

  if (q.isLoading) return <Skeleton height={320} className="w-full rounded-card" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} compact />;
  return (
    <div className="space-y-4">
      <UnlockTable entries={headline} />
      {rest.length ? (
        <Accordion
          items={[
            {
              id: "all",
              title: `Every other measurement (${rest.length})`,
              content: <UnlockTable entries={rest} />,
            },
          ]}
        />
      ) : null}
      <p className="text-sm text-ink-3">
        From the metric dictionary. A tick means the view can see the movement; each ball still shows a range, or says why it was not measured.
      </p>
    </div>
  );
}

function Checklist() {
  const done = checklistStore.use();
  const set = new Set(done);
  const toggle = (id: string, on: boolean) => checklistStore.set(on ? [...set, id] : done.filter((x) => x !== id));
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="tabular text-sm text-ink-3">
          {set.size} of {CHECKLIST.length} ready
        </p>
        <button type="button" className="min-h-target text-sm text-ink-3 hover:text-ink-1 disabled:opacity-50" disabled={set.size === 0} onClick={() => checklistStore.set([])}>
          Clear ticks
        </button>
      </div>
      <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2">
        {CHECKLIST.map((c) => (
          <li key={c.id}>
            <Checkbox checked={set.has(c.id)} onChange={(on) => toggle(c.id, on)} label={c.label} description={c.detail} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function FilmGuide() {
  const { query, anchor } = useLocation();
  const section = query.get("section");
  const target = anchor ?? (section ? SECTION_TO_ANCHOR[section] ?? null : null);

  useEffect(() => {
    if (!target) return;
    const t = window.setTimeout(() => document.getElementById(target)?.scrollIntoView({ block: "start" }), 60);
    return () => window.clearTimeout(t);
  }, [target]);

  return (
    <div className="space-y-12">
      <nav aria-label="Film guide sections" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {NAV.map((n) => (
          <a
            key={n.id}
            href={guideHref(n.id)}
            aria-current={target === n.id ? "location" : undefined}
            className={cx(
              "inline-flex min-h-target shrink-0 items-center rounded-full border px-3 text-sm transition-colors duration-fast ease-std md:min-h-0 md:py-1.5",
              target === n.id ? "border-accent-line bg-accent-soft text-ink-1" : "border-line-2 text-ink-2 hover:border-line-3 hover:text-ink-1"
            )}
          >
            {n.label}
          </a>
        ))}
      </nav>

      <GuideSection
        id="side-on"
        title="Side-on phone: the body"
        lead="This phone measures the body: front knee, trunk, stride, timing and run-up speed. It is the one setup to start with."
      >
        <Card className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <Tag tone="accent">120 to 240 fps</Tag>
            <Tag>8 to 12 m away</Tag>
            <Tag>Hip height, about 1 m</Tag>
            <Tag>Landscape on a tripod</Tag>
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <SideOnPlan />
            <SideOnElevation />
          </div>
          <Legend items={SIDE_ON_LEGEND} />
        </Card>
      </GuideSection>

      <GuideSection
        id="behind"
        title="Behind phone: the ball and the arm"
        lead="This phone sees the arm angle at release, where the release point sits across the pitch, and with a tap on the bounce, ball speed, line and length. Front-on from the batter's end works the same way."
      >
        <Card className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <Tag tone="accent">60 fps or more</Tag>
            <Tag>12 to 25 m behind the stumps</Tag>
            <Tag>1.5 to 2 m high</Tag>
            <Tag>Both sets of stumps in view</Tag>
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <BehindPlan />
            <BehindElevation />
          </div>
          <Legend items={BEHIND_LEGEND} />
        </Card>
      </GuideSection>

      <GuideSection
        id="slow-motion"
        title="Slow motion"
        lead="Release takes a few thousandths of a second. At 30 fps one frame lasts 33 ms, so the arm moves a long way between frames and timings get wide ranges or are not shown."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <h3 className="text-lg text-ink-1">iPhone</h3>
            <p className="mt-2 text-base text-ink-2">Settings, Camera, Record Slo-mo: choose 1080p at 240 fps (or 120 fps in low light). Film in the Slo-mo mode, then send the original with AirDrop or the Files app.</p>
          </Card>
          <Card>
            <h3 className="text-lg text-ink-1">Android</h3>
            <p className="mt-2 text-base text-ink-2">Use Slow motion, or Pro video at 120 fps or more if your phone offers it. Some phones save slow motion as a normal 30 fps file: when you upload, type the real capture rate into the fps box.</p>
          </Card>
        </div>
        <p className="mt-3 text-sm text-ink-3">When a file says it was filmed in slow motion, the studio reads the capture rate and asks you to confirm it after the analysis.</p>
      </GuideSection>

      <GuideSection id="checklist" title="Before you film" lead="Run through this at the nets. Ticks stay on this device.">
        <Checklist />
      </GuideSection>

      <GuideSection id="unlocks" title="What each setup unlocks" lead="One phone sees part of the action. Which part depends on where it stands.">
        <Unlocks />
      </GuideSection>

      <GuideSection
        id="junior"
        title="Junior pitch lengths"
        lead="Speeds, stride and ball length depend on the real pitch length, so tell the studio which one you bowl on. Set it per bowler in Settings or per clip when you upload."
      >
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="overflow-hidden rounded-card border border-line-1">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-line-1 bg-surface-1">
                  <th scope="col" className="px-4 py-3 text-label text-ink-3">
                    Age group
                  </th>
                  <th scope="col" className="px-4 py-3 text-label text-ink-3">
                    Pitch length
                  </th>
                </tr>
              </thead>
              <tbody>
                {JUNIOR_PITCHES.map((r) => (
                  <tr key={r.age} className="border-b border-line-1 last:border-0">
                    <th scope="row" className="px-4 py-2.5 text-base font-normal text-ink-1">
                      {r.age}
                    </th>
                    <td className="px-4 py-2.5 text-base text-ink-1">
                      <span className="tabular">{r.yards} yards</span>
                      {r.note ? <span className="block text-sm text-ink-3">{r.note}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-3 text-base text-ink-2">
            <p>
              These are the lengths the England and Wales Cricket Board recommends for junior cricket, from December 2018. Other boards publish their own; use the length you actually bowl on.
            </p>
            <p>The studio accepts 16 to 22 yards. A full pitch is 22 yards (20.12 m) from stumps to stumps.</p>
            <a href={ECB_JUNIOR_URL} target="_blank" rel="noreferrer" className="inline-flex min-h-target items-center gap-1.5 text-ink-1 underline decoration-line-3 underline-offset-4 hover:decoration-ink-1">
              Recommended junior formats (PDF) <ExternalLink size={14} strokeWidth={1.5} aria-hidden />
            </a>
            <div>
              <LinkButton href={href.settings("pitch")} variant="secondary">
                Set the bowler's pitch length
              </LinkButton>
            </div>
          </div>
        </div>
      </GuideSection>

      <GuideSection
        id="no-stumps"
        title="No stumps? Use cones"
        lead="The studio turns pixels into metres from points it knows the size of. Stumps and creases are best; five cones at measured spots work too."
      >
        <Card className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <ConeLayout />
            <ol className="list-decimal space-y-3 pl-5 text-base text-ink-2 marker:text-ink-3">
              <li>Pick the spot where the middle stump would be. Cones 1 and 2 go 1.32 m either side of it, square to the pitch: that is the bowling crease.</li>
              <li>Cones 3 and 4 go 1.22 m further down the pitch, also 1.32 m either side of the middle line: that is the popping crease.</li>
              <li>Cone 5 marks the far middle stump, at your pitch length from the near middle-stump spot.</li>
              <li>Measure with a tape, not paces. A 10 cm error in 2.64 m is close to a 4% error in every distance.</li>
              <li>After the analysis, choose Calibrate this camera and tap the cones as the matching crease corners and stump base.</li>
            </ol>
          </div>
          <p className="text-sm text-ink-3">Calibration unlocks real distances and speeds: stride length, release point, run-up speed, the front-foot margin and, from behind, ball speed and length.</p>
        </Card>
      </GuideSection>

      <GuideSection
        id="two-phones"
        title="Two phones"
        lead="Film the same ball side-on and from behind at once. The studio lines the two clips up and builds one 3D action, which measures what neither phone can alone."
      >
        <Card className="space-y-4">
          <div className="max-w-3xl">
            <TwoPhonePlan />
          </div>
          <p className="text-base text-ink-2">Start both recordings before the run-up and stop after the follow-through. Upload both clips into the same session, then fuse them.</p>
          <div>
            <LinkButton href={href.capture({ mode: "dual" })} variant="secondary">
              Fuse two clips
            </LinkButton>
          </div>
        </Card>
      </GuideSection>
    </div>
  );
}
