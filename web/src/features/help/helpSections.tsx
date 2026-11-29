/** Help sections: getting started, filming, the metric dictionary, honesty (with the field log), shortcuts and questions. */
import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Search } from "lucide-react";
import { href } from "../../app/router";
import type { FilmGuideSection } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { fuzzyFilter } from "../../lib/fuzzy";
import { formatDate, useFormat } from "../../lib/format";
import { keyCaps } from "../../lib/keymap";
import { openKeymapOverlay } from "../../lib/KeymapOverlay";
import { useDictionary, useFieldLog } from "../../lib/queries";
import { useResearchView } from "../../lib/prefs";
import type { MetricDictionaryEntry, MetricPhase } from "../../lib/types";
import { ICC_ELBOW_SENTENCE, PHASE_LABEL, PHASE_ORDER } from "../../lib/vocabulary";
import { Accordion, Button, Card, Disclosure, EmptyState, ErrorState, Input, LinkButton, Segmented, Skeleton, Tag, cx } from "../../ui";
import { TextLink } from "../home/homeCards";
import { useSampleBalls } from "../../lib/samples";

/**
 * The elbow-legality refusal: the fixed sentence word for word, then what it means in plain words and one next step.
 * No verdict and no hint of what an answer might be.
 */
export function ElbowAnswer({ className }: { className?: string }) {
  return (
    <div className={cx("flex flex-col gap-3", className)}>
      <p className="text-ink-1">{ICC_ELBOW_SENTENCE}</p>
      <p>
        In plain words: the International Cricket Council (ICC) rule is about how much the bowling elbow straightens in a split second, by a few degrees. A phone video
        cannot measure that. Only a testing lab with many high-speed cameras can, and only cricket&apos;s governing bodies can rule on an action.
      </p>
      <p>If an umpire or coach has raised it, ask your club or board about accredited testing.</p>
    </div>
  );
}

/** The tab already names the section, so the heading is for screen readers and the lead line carries the page. */
function SectionTitle({ id, title, lead }: { id: string; title: string; lead?: ReactNode }) {
  return (
    <div className="mb-6">
      <h2 id={id} className="sr-only">
        {title}
      </h2>
      {lead ? <p className="max-w-[64ch] text-lg text-ink-2">{lead}</p> : null}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Getting started
// ─────────────────────────────────────────────────────────────────────────────

export function StartSection() {
  const samples = useSampleBalls();
  const steps: Array<{ stamp: string; title: string; body: string; links: Array<{ label: string; href: string }> }> = [
    {
      stamp: "01 Film",
      title: "Film one ball",
      body: "Stand the phone side-on, level with the popping crease and about 10 metres away. Keep the whole bowler in frame from the last strides to the follow-through.",
      links: [
        { label: "How to film", href: href.help("filming") },
        { label: "Analyse a ball", href: href.capture() },
      ],
    },
    {
      stamp: "02 Review",
      title: "Step through the review",
      body: "The studio finds the key moments. The review shows each one on your video, with the number, its likely range and what to look for.",
      links: samples.reviewId ? [{ label: "See a sample review", href: href.ball(samples.reviewId) }] : [],
    },
    {
      stamp: "03 Improve",
      title: "Work on one thing",
      body: "Pick one part of your action as your focus, practise the drill for it this week, then film again from the same spot to see what changed.",
      links: [
        { label: "Open Improve", href: href.improve() },
        { label: "Learn the action", href: href.learn() },
      ],
    },
  ];
  return (
    <section aria-labelledby="start-title">
      <SectionTitle id="start-title" title="Getting started" lead="Three steps from your first clip to your first drill. Everything stays on this computer." />
      <ol className="grid gap-8 md:grid-cols-3 md:gap-6">
        {steps.map((s) => (
          <li key={s.stamp} className="flex flex-col gap-3 border-t border-line-1 pt-5">
            <span className="text-label text-ink-1">{s.stamp}</span>
            <h3 className="text-lg font-medium text-ink-1">{s.title}</h3>
            <p className="text-base text-ink-2">{s.body}</p>
            <div className="mt-auto flex flex-wrap gap-x-5">
              {s.links.map((l) => (
                <TextLink key={l.label} href={l.href}>
                  {l.label}
                </TextLink>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Filming
// ─────────────────────────────────────────────────────────────────────────────

const FILM: Array<{ section: FilmGuideSection; title: string; body: string }> = [
  { section: "side_on", title: "Side-on", body: "Level with the popping crease, about 10 metres away at hip height. Best for the body: knee, trunk, stride, run-up and timing." },
  { section: "behind", title: "Behind the bowler", body: "In line with middle stump, both sets of stumps in view. Adds arm angle, line, length and ball speed." },
  { section: "dual", title: "Two phones", body: "Side-on and behind together on the same ball, joined into one 3D body." },
  { section: "fps", title: "Frame rate", body: "Slow motion at 120 frames a second or more for timing and arm speed. 60 is enough for line and length." },
  { section: "calibration", title: "Stumps and creases", body: "Keep the stumps and creases in view, or put cones at measured distances where there are no stumps." },
  { section: "framing", title: "Framing", body: "The whole bowler in frame from back-foot landing to follow-through. Lock the phone: no zoom, no panning." },
  { section: "lighting", title: "Light", body: "Bright, even light keeps the body sharp. Do not film into the sun." },
];

export function FilmingSection() {
  return (
    <section aria-labelledby="film-title">
      <SectionTitle id="film-title" title="How to film" lead="How you film decides what can be measured. Every clip gets a capture check before any number appears." />
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {FILM.map((f) => (
          <li key={f.section}>
            <Card interactive className="h-full">
              <a href={href.filmGuide(f.section)} className="flex h-full flex-col gap-2">
                <span className="flex items-center justify-between gap-2 text-lg text-ink-1">
                  {f.title}
                  <ArrowRight size={16} strokeWidth={1.5} className="shrink-0 text-ink-4" aria-hidden />
                </span>
                <span className="text-base text-ink-2">{f.body}</span>
              </a>
            </Card>
          </li>
        ))}
      </ul>
      <div className="mt-6">
        <LinkButton href={href.filmGuide()} variant="secondary">
          Open the full film guide
        </LinkButton>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Metric dictionary
// ─────────────────────────────────────────────────────────────────────────────

export function MetricsSection() {
  const dict = useDictionary();
  const research = useResearchView();
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    // An older key for the same quantity is listed only in the research view.
    const list = (dict.data ?? []).filter((e) => research || !e.superseded_by);
    const filtered = q.trim() ? fuzzyFilter(list, q, (e) => [e.plain_label, e.label, e.key, e.definition], 200) : list;
    const by = new Map<MetricPhase, MetricDictionaryEntry[]>();
    for (const e of filtered) {
      const arr = by.get(e.phase) ?? [];
      arr.push(e);
      by.set(e.phase, arr);
    }
    return PHASE_ORDER.filter((p) => by.has(p)).map((p) => ({ phase: p, items: q.trim() ? by.get(p)! : [...by.get(p)!].sort((a, b) => a.plain_label.localeCompare(b.plain_label)) }));
  }, [dict.data, q, research]);
  const count = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <section aria-labelledby="metrics-title" className="flex flex-col gap-8">
      <div>
        <SectionTitle id="metrics-title" title="What the numbers mean" lead="Every number the studio can measure, in plain words. Open one to see how to read it." />
        <div className="flex flex-wrap items-center gap-3">
          <Input
            label="Search the numbers"
            hideLabel
            type="search"
            placeholder="Search, like front knee or release"
            icon={<Search size={16} strokeWidth={1.5} />}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            containerClassName="min-w-0 flex-1 basis-72 max-w-xl"
          />
          <span className="text-label text-ink-3 tabular" aria-live="polite">
            {dict.data ? `${count} of ${dict.data.length}` : ""}
          </span>
        </div>
      </div>
      {dict.isLoading ? (
        <Skeleton lines={10} />
      ) : dict.isError ? (
        <ErrorState error={dict.error} onRetry={() => dict.refetch()} />
      ) : count === 0 ? (
        <EmptyState compact title="Nothing matches" body="Try a plainer word, such as knee, trunk, arm or speed." action={<Button onClick={() => setQ("")}>Clear the search</Button>} />
      ) : (
        groups.map((g) => (
          <section key={g.phase} aria-labelledby={`ph-${g.phase}`}>
            <h3 id={`ph-${g.phase}`} className="mb-2 flex items-baseline gap-2 text-label text-ink-1">
              {PHASE_LABEL[g.phase]} <span className="text-ink-4 tabular">{g.items.length}</span>
            </h3>
            <ul className="flex flex-col border-t border-line-1">
              {g.items.map((e) => (
                <li key={e.key} className="border-b border-line-1">
                  <a
                    href={href.metric(e.key)}
                    className="group grid min-h-target gap-x-6 gap-y-0.5 py-3 transition-colors duration-fast ease-std hover:bg-accent-soft md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] md:px-2"
                  >
                    <span className="text-base text-ink-1 group-hover:underline">{e.plain_label}</span>
                    <span className="truncate text-sm text-ink-3">
                      {research ? <code className="mr-2 font-mono text-caption">{e.key}</code> : null}
                      {e.definition}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Honesty
// ─────────────────────────────────────────────────────────────────────────────

function Block({ id, title, lead, more, moreLabel = "How this is measured", children }: { id: string; title: string; lead: ReactNode; more?: ReactNode; moreLabel?: string; children?: ReactNode }) {
  return (
    <Card as="section" aria-labelledby={`${id}-t`} id={id} className="flex flex-col gap-3 md:p-6">
      <h3 id={`${id}-t`} className="text-title text-ink-1">
        {title}
      </h3>
      <div className="flex max-w-[72ch] flex-col gap-3 text-base text-ink-2">{lead}</div>
      {children}
      {more ? (
        <Disclosure label={moreLabel}>
          <div className="flex max-w-[72ch] flex-col gap-3">{more}</div>
        </Disclosure>
      ) : null}
    </Card>
  );
}

export function HonestySection() {
  return (
    <section aria-labelledby="honesty-title" className="flex flex-col gap-4">
      <SectionTitle id="honesty-title" title="How honest the numbers are" lead="One phone cannot measure everything. Here is what the studio does about it." />
      <Block
        id="ranges"
        title="Every number has a likely range"
        lead={
          <p>
            A number reads like <span className="text-ink-1">41°, likely 27 to 65°</span>. The true value sits inside that range 95 times in 100. When no range can be worked out,
            the number is not shown and you get the reason and how to fix it instead.
          </p>
        }
        more={
          <>
            <p>
              The range adds up what can go wrong: the pose model, the camera angle, frame timing, the pitch calibration, and an accuracy limit taken from studies that
              checked video against lab motion capture (for example about 8° for the knee and 18 to 29° for the trunk and shoulders).
            </p>
            <p>One phone is never more accurate than the three-camera lab setups those limits come from, so single-phone ranges are at least that wide.</p>
            <p className="text-sm text-ink-3">Source: Abraham, Feros and Fox (2025).</p>
          </>
        }
      />
      <Block
        id="change"
        title="When a change counts"
        lead={<p>A change between two balls counts only when it is bigger than both of their ranges. Otherwise it reads &quot;No detectable change&quot;.</p>}
        more={
          <>
            <p>
              Two balls filmed in the same session from the same camera share most of their error, so it cancels when you compare them. Those comparisons can show smaller
              changes. Balls from different days, places or camera positions keep the full range on both sides.
            </p>
            <p>{CHANGE_RULE_PLAIN}</p>
            <p>
              Status words such as Strong, Watch or Focus appear only when the range clears a published reference. A range that straddles it reads &quot;Too
              uncertain&quot;, and a number with no published reference reads &quot;No reference&quot;.
            </p>
          </>
        }
      />
      <Block
        id="refusals"
        title="What the studio will not do"
        lead={<ElbowAnswer />}
        moreLabel="Other things it will not do"
        more={
          <>
            <p>
              <span className="font-medium text-ink-1">No injury verdicts.</span> Joint angles from video have not been shown to predict injury in one bowler, so there is no
              diagnosis and no injury risk score. When a bowler reports pain, every training prompt stops and the studio suggests seeing a physiotherapist or doctor.
            </p>
            <p>
              <span className="font-medium text-ink-1">No 0 to 100 scores.</span> One score mixes numbers with very different ranges and hides which are uncertain. You see
              each number with its own range instead.
            </p>
            <p>
              <span className="font-medium text-ink-1">No streaks and no junior leaderboards.</span> Rest days are part of bowling well. The studio counts rest days kept and
              drills done, never days in a row.
            </p>
          </>
        }
      />
      <Block
        id="speed"
        title="How ball speed is measured"
        lead={<p>Speed comes from the moment of release and the bounce you tap, timed by the clip&apos;s own frames. It is not shown when its range would be wider than 8 km/h either way.</p>}
        more={
          <>
            <p>
              Release time and position come from the body at release. The bounce comes from your tap on the bounce frame in Ball flight. Average speed is the distance over
              the flight time; release speed adds a drag correction for a cricket ball, with the drag range carried in the range.
            </p>
            <p>Speed is also not shown when the pitch is not calibrated, when the clip is not filmed from behind or front-on, or when frames are held or repeated.</p>
            <p className="text-sm text-ink-3">
              The studio does not fit a 3D path through many ball detections. That keeps the method clear of the approach claimed in US patent 11,615,540 B2. This is a risk
              note, not legal advice.
            </p>
          </>
        }
      />
      <FieldLog />
    </section>
  );
}

const CHANGE_RULE_PLAIN = "In numbers: the gap must be larger than 1.96 times the square root of the two ranges' variances added together.";

function FieldLog() {
  const { bowler, bowlerId } = useCurrentBowler();
  const [scope, setScope] = useState<"bowler" | "all">("bowler");
  const log = useFieldLog(scope === "bowler" ? bowlerId : null);
  const fmt = useFormat();
  const kmh = (v: number | null) => (v === null ? "not enough readings" : fmt.value(v, "km/h"));
  const d = log.data;
  return (
    <Block
      id="field-log"
      title="Our speed against your radar"
      lead={<p>Enter a radar or speed-gun reading in a ball&apos;s Ball flight and it shows here next to our measurement. It is the honest check of how close the video gets on your setup.</p>}
    >
      {bowler ? (
        <Segmented
          label="Whose readings"
          size="sm"
          value={scope}
          onChange={setScope}
          options={[
            { value: "bowler", label: bowler.name },
            { value: "all", label: "All bowlers" },
          ]}
          className="self-start"
        />
      ) : null}
      {log.isLoading ? (
        <Skeleton lines={3} />
      ) : log.isError || !d ? (
        <ErrorState error={log.error} onRetry={() => log.refetch()} compact />
      ) : d.n === 0 ? (
        <p className="text-base text-ink-3">No ball has both a measured speed and a radar reading yet. Add a reading in Ball flight on any ball with a measured speed.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 border-t border-line-1 sm:grid-cols-5">
            {[
              ["Balls", String(d.n)],
              ["Bias", d.bias_kmh === null ? "not enough readings" : `${d.bias_kmh > 0 ? "+" : ""}${kmh(d.bias_kmh)}`],
              ["Average miss", kmh(d.mae_kmh)],
              ["Spread", kmh(d.sd_kmh)],
              ["Radar range", d.min_kmh !== null && d.max_kmh !== null ? `${kmh(d.min_kmh)} to ${kmh(d.max_kmh)}` : "not enough readings"],
            ].map(([k, v]) => (
              <div key={k} className="border-b border-line-1 py-3 pr-3">
                <dt className="text-label text-ink-3">{k}</dt>
                <dd className="mt-1 text-base font-book text-ink-1 tabular">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-ink-3">Bias is our speed minus the radar, averaged. A positive bias means the video reads faster than your radar.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-label text-ink-3">
                <tr className="border-b border-line-1">
                  <th className="py-2 pr-3 font-normal">Ball</th>
                  <th className="py-2 pr-3 font-normal">Ours</th>
                  <th className="py-2 pr-3 font-normal">Radar</th>
                  <th className="py-2 font-normal">Radar inside our range</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => {
                  const ours = fmt.metric({ ...r.ours, unit: "km/h" });
                  return (
                    <tr key={r.delivery_id} className="border-b border-line-1">
                      <td className="py-2 pr-3">
                        <a href={href.ball(r.delivery_id, { tab: "ball" })} className="text-ink-1 hover:underline">
                          {r.label}
                        </a>
                        <div className="text-caption text-ink-3">{formatDate(r.created_at)}</div>
                      </td>
                      <td className="py-2 pr-3 text-ink-1">{ours ? ours.sentence : "not shown"}</td>
                      <td className="py-2 pr-3 text-ink-1">
                        {fmt.value(r.radar_kmh, "km/h")}
                        {r.device ? <div className="text-caption text-ink-3">{r.device}</div> : null}
                      </td>
                      <td className="py-2">{r.within_interval ? <Tag tone="positive">Yes</Tag> : <Tag>No</Tag>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Shortcuts
// ─────────────────────────────────────────────────────────────────────────────

const SHORTCUTS: Array<{ group: string; rows: Array<[string[], string]> }> = [
  {
    group: "Anywhere",
    rows: [
      [["mod+k"], "Open the command palette"],
      [["?"], "Show the shortcuts for this screen"],
      [["escape"], "Close a menu, dialog or sheet"],
    ],
  },
  {
    group: "Ball review",
    rows: [
      [["n", "p"], "Next or previous review step"],
      [["space"], "Play or pause"],
      [["arrowleft", "arrowright"], "Step one frame"],
      [[",", "."], "Step one frame"],
      [["shift+arrowleft", "shift+arrowright"], "Step five frames"],
      [["j", "k", "l"], "Shuttle back, stop, forward"],
      [["[", "]"], "Previous or next key moment"],
      [["alt+1", "alt+5"], "Jump to back-foot landing through to follow-through"],
      [["i", "o"], "Loop in, loop out"],
      [["alt+i"], "Clear the loop"],
      [["home", "end"], "Start or end of the loop or clip"],
      [["t"], "Set the time origin at the playhead"],
    ],
  },
  {
    group: "Ball tools",
    rows: [
      [["g"], "Show or hide the skeleton"],
      [["z"], "Magnifier"],
      [["1", "9"], "Drawing tools"],
      [["shift+p"], "Pin new drawings to all frames"],
      [["+", "-"], "Zoom"],
      [["r"], "Record a voice-over"],
    ],
  },
  {
    group: "Compare",
    rows: [
      [["o"], "Overlay on or off"],
      [["m"], "Mirror"],
      [["y"], "Link playback"],
      [["w"], "Time-warp"],
    ],
  },
];

function Caps({ spec }: { spec: string }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {keyCaps(spec).map((c, i) => (
        <kbd key={i} className="inline-flex h-6 min-w-6 items-center justify-center rounded-chip bg-surface-2 px-1.5 font-mono text-caption text-ink-1 shadow-ghost">
          {c}
        </kbd>
      ))}
    </span>
  );
}

export function ShortcutsSection() {
  return (
    <section aria-labelledby="keys-title">
      <SectionTitle
        id="keys-title"
        title="Shortcuts"
        lead="Shortcuts never fire while you type in a field. On the ball screen, click the video first so it has the keys."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {SHORTCUTS.map((g) => (
          <Card as="section" key={g.group} aria-label={g.group}>
            <h3 className="mb-2 text-label text-ink-3">{g.group}</h3>
            <dl className="flex flex-col divide-y divide-line-1">
              {g.rows.map(([keys, what]) => (
                <div key={what + keys.join()} className="flex items-center justify-between gap-4 py-2">
                  <dt className="text-base text-ink-2">{what}</dt>
                  <dd className="flex shrink-0 items-center gap-1.5 text-caption text-ink-3">
                    {keys.map((k, i) => (
                      <span key={k} className="inline-flex items-center gap-1.5">
                        {i > 0 ? (keys.length === 2 && /\d$/.test(keys[0]) ? "to" : "or") : null}
                        <Caps spec={k} />
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        ))}
      </div>
      <div className="mt-6">
        <Button onClick={openKeymapOverlay}>Show shortcuts for this screen</Button>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Questions
// ─────────────────────────────────────────────────────────────────────────────

const FAQ: Array<{ q: string; a: ReactNode }> = [
  {
    q: "Why is a number missing on my ball?",
    a: "The studio only shows a number when it can also work out its range. A side-on clip cannot see the arm angle at release, a clip slower than 120 frames a second cannot time the arm, and a pitch without stumps or cones in view cannot give distances. The note in its place says which, with a link to fix it next time.",
  },
  {
    q: "Why is the range so wide?",
    a: "One phone sees the body from one side, so depth is a guess with real error. Filming closer, in slow motion, with the stumps and creases in view, or adding a second phone behind the bowler all make it narrower.",
  },
  {
    q: "Can it tell me if my action is legal?",
    a: <ElbowAnswer />,
  },
  {
    q: "How accurate is the ball speed?",
    a: "Each speed comes with its own range, and speeds less certain than 8 km/h either way are not shown. To see how close it gets on your setup, enter a few radar readings and check them under How honest the numbers are.",
  },
  {
    q: "Does my video leave this computer?",
    a: "No. The studio runs on this computer, keeps no usage data and needs no account. The only outside request is the framing model that Live camera loads, and that screen says so.",
  },
  {
    q: "How many balls should a junior bowl?",
    a: "Bowling load shows the England and Wales Cricket Board and Cricket Australia guidance for the bowler's age group, with sources and dates. Log balls after each session and the studio counts days, spells and rest days against those rules.",
  },
  {
    q: "What does a sample ball mean?",
    a: "Samples come with the studio so you can look around before filming. They are labelled Sample everywhere, never carry a real player's name, and never count toward your numbers.",
  },
  {
    q: "I deleted a ball by mistake.",
    a: (
      <>
        Deleted balls and sessions stay in{" "}
        <a className="text-ink-1 underline underline-offset-4" href={href.settings("deleted")}>
          Recently deleted
        </a>{" "}
        for 30 days. Restore them from there.
      </>
    ),
  },
];

export function FaqSection() {
  return (
    <section aria-labelledby="faq-title">
      <SectionTitle id="faq-title" title="Questions" />
      <Accordion className="max-w-3xl" items={FAQ.map((f, i) => ({ id: `faq-${i}`, title: f.q, content: <div className="text-base text-ink-2">{f.a}</div> }))} />
    </section>
  );
}
