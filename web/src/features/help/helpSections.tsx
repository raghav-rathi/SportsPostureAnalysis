/** Help sections: metric dictionary list, shortcuts, filming, honesty (with the field log) and FAQ. */
import { useMemo, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { href } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { fuzzyFilter } from "../../lib/fuzzy";
import { formatDate, useFormat } from "../../lib/format";
import { keyCaps } from "../../lib/keymap";
import { openKeymapOverlay } from "../../lib/KeymapOverlay";
import { useDictionary, useFieldLog } from "../../lib/queries";
import { useResearchView } from "../../lib/prefs";
import type { FilmGuideSection } from "../../app/router";
import type { MetricDictionaryEntry, MetricPhase } from "../../lib/types";
import { ICC_ELBOW_SENTENCE, PHASE_LABEL, PHASE_ORDER, VIEW_LABEL } from "../../lib/vocabulary";
import { Accordion, Button, CHANGE_RULE, EmptyState, ErrorState, Input, LinkButton, Segmented, Skeleton, Tag } from "../../ui";

// ─────────────────────────────────────────────────────────────────────────────
// Metric dictionary
// ─────────────────────────────────────────────────────────────────────────────

export function MetricsSection() {
  const dict = useDictionary();
  const research = useResearchView();
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const list = dict.data ?? [];
    const filtered = q.trim() ? fuzzyFilter(list, q, (e) => [e.plain_label, e.label, e.key, e.definition], 200) : list;
    const by = new Map<MetricPhase, MetricDictionaryEntry[]>();
    for (const e of filtered) {
      const arr = by.get(e.phase) ?? [];
      arr.push(e);
      by.set(e.phase, arr);
    }
    return PHASE_ORDER.filter((p) => by.has(p)).map((p) => ({ phase: p, items: q.trim() ? by.get(p)! : [...by.get(p)!].sort((a, b) => a.plain_label.localeCompare(b.plain_label)) }));
  }, [dict.data, q]);
  const count = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          label="Search metrics"
          hideLabel
          type="search"
          placeholder="Search by name, like front knee or release"
          icon={<Search size={16} strokeWidth={1.75} />}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          containerClassName="min-w-0 flex-1 basis-72"
        />
        <span className="text-sm text-ink-3 tabular" aria-live="polite">
          {dict.data ? `${count} of ${dict.data.length} metrics` : ""}
        </span>
      </div>
      {dict.isLoading ? (
        <Skeleton lines={10} />
      ) : dict.isError ? (
        <ErrorState error={dict.error} onRetry={() => dict.refetch()} />
      ) : count === 0 ? (
        <EmptyState compact title="No metric matches" body="Try a plainer word, such as knee, trunk, arm or speed." action={<Button onClick={() => setQ("")}>Clear search</Button>} />
      ) : (
        groups.map((g) => (
          <section key={g.phase} aria-labelledby={`ph-${g.phase}`}>
            <h3 id={`ph-${g.phase}`} className="mb-2 text-lg text-ink-1">
              {PHASE_LABEL[g.phase]} <span className="text-sm text-ink-3 tabular">{g.items.length}</span>
            </h3>
            <ul className="card-surface flex flex-col divide-y divide-line-1 overflow-hidden">
              {g.items.map((e) => (
                <li key={e.key}>
                  <a href={href.metric(e.key)} className="flex min-h-target items-center gap-3 px-4 py-3 transition-colors duration-fast ease-std hover:bg-surface-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-base text-ink-1">{e.plain_label}</div>
                      <div className="truncate text-sm text-ink-3">
                        {research ? <code className="mr-2 font-mono text-caption">{e.key}</code> : null}
                        {e.views.length ? e.views.map((v) => VIEW_LABEL[v] ?? v).join(", ") : "Not measurable from one phone"}
                        {e.reference ? "" : " · no validated reference"}
                      </div>
                    </div>
                    <ChevronRight size={16} strokeWidth={1.75} className="shrink-0 text-ink-4" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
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
    group: "Ball playback",
    rows: [
      [["space"], "Play or pause"],
      [["arrowleft", "arrowright"], "Step one frame"],
      [[",", "."], "Step one frame"],
      [["shift+arrowleft", "shift+arrowright"], "Step five frames"],
      [["j", "k", "l"], "Shuttle back, stop, forward"],
      [["[", "]"], "Previous or next event"],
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
      [["p"], "Pin drawings"],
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
        <kbd key={i} className="inline-flex h-6 min-w-6 items-center justify-center rounded-[5px] border border-line-2 bg-surface-3 px-1.5 font-mono text-caption text-ink-1">
          {c}
        </kbd>
      ))}
    </span>
  );
}

export function ShortcutsSection() {
  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-[64ch] text-base text-ink-2">
        Shortcuts never fire while you type in a field or have a button focused. On the ball screen, click the video first so it has the keys.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {SHORTCUTS.map((g) => (
          <section key={g.group} className="card-surface p-5" aria-label={g.group}>
            <h3 className="mb-3 text-lg text-ink-1">{g.group}</h3>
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
          </section>
        ))}
      </div>
      <div>
        <Button onClick={openKeymapOverlay}>Show shortcuts for this screen</Button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Filming
// ─────────────────────────────────────────────────────────────────────────────

const FILM: Array<{ section: FilmGuideSection; title: string; body: string }> = [
  { section: "side_on", title: "Side-on", body: "Square of the popping crease, about 10 m away at hip height. Best for the body: knee, trunk, stride, run-up and timing." },
  { section: "behind", title: "Behind the bowler", body: "In line with middle stump, both sets of stumps in view. Unlocks arm angle, line, length and ball speed." },
  { section: "dual", title: "Two phones", body: "Side-on and behind together on the same ball, fused in 3D." },
  { section: "fps", title: "Frame rate", body: "120 fps or more for timing and arm speed. 60 fps is enough for line and length." },
  { section: "calibration", title: "Calibration", body: "Keep the stumps and creases in view, or place cones at measured distances on pitches without stumps." },
  { section: "framing", title: "Framing", body: "Whole bowler in frame from back-foot landing to follow-through. Lock the phone; no zoom, no panning." },
  { section: "lighting", title: "Light", body: "Bright, even light keeps the body sharp. Avoid filming into the sun." },
];

export function FilmingSection() {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[64ch] text-base text-ink-2">Capture quality decides what can be measured. Every clip gets a capture check before any number appears.</p>
        <LinkButton href={href.filmGuide()} variant="primary">
          Open the film guide
        </LinkButton>
      </div>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {FILM.map((f) => (
          <li key={f.section}>
            <a href={href.filmGuide(f.section)} className="card-surface flex h-full flex-col gap-1 p-5 transition-colors duration-fast ease-std hover:border-line-3">
              <span className="flex items-center justify-between text-lg text-ink-1">
                {f.title}
                <ChevronRight size={16} strokeWidth={1.75} className="text-ink-4" aria-hidden />
              </span>
              <span className="text-base text-ink-2">{f.body}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Honesty
// ─────────────────────────────────────────────────────────────────────────────

function Block({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-t`} className="card-surface flex flex-col gap-3 p-5 md:p-6">
      <h3 id={`${id}-t`} className="text-title text-ink-1">
        {title}
      </h3>
      <div className="flex max-w-[72ch] flex-col gap-3 text-base text-ink-2">{children}</div>
    </section>
  );
}

export function HonestySection() {
  return (
    <div className="flex flex-col gap-4">
      <Block id="ranges" title="How ranges work">
        <p>
          Every number comes with a likely range, such as <span className="text-ink-1">41°, likely 27 to 65°</span>. The true value sits inside that range 95 times in
          100. The range adds up what can go wrong: the pose model, the camera angle, frame timing, the pitch calibration, and an accuracy floor taken from studies that
          checked video against lab motion capture (for example about 8° for the knee and 18 to 29° for the trunk and shoulders, Abraham, Feros and Fox 2025).
        </p>
        <p>One phone is never more accurate than the three-camera lab setups those floors come from, so single-phone ranges are at least that wide.</p>
        <p>
          When a range cannot be worked out, the number is not shown. You get the reason instead, and a link to the part of the film guide that fixes it.
        </p>
      </Block>
      <Block id="change" title="Same setup or a different setup">
        <p>
          Two balls filmed in the same session from the same camera share most of their error, so it cancels when you compare them. Those comparisons use only the
          clip-specific part of the range and can show smaller changes.
        </p>
        <p>
          Balls from different days, places or camera positions keep the full range on both sides, so a change has to be bigger to count. Drift within a session never
          pools balls from different cameras.
        </p>
        <p className="text-ink-1">{CHANGE_RULE} Otherwise it reads "No detectable change".</p>
        <p>
          Status words such as Strong, Watch or Focus appear only when the range clears a sourced threshold. A range that straddles it reads "Too uncertain to call", and a
          metric with no validated reference reads "Measured, no validated reference".
        </p>
      </Block>
      <Block id="refusals" title="What the studio refuses to do, and why">
        <div className="rounded-control border border-line-2 bg-surface-1 p-4 text-ink-1">{ICC_ELBOW_SENTENCE}</div>
        <p>
          <span className="font-medium text-ink-1">No injury verdicts.</span> Video joint angles have not been shown to predict injury in a single bowler, so there is no
          diagnosis and no injury risk score. When a bowler reports pain, every performance nudge stops and the studio suggests seeing a physio or doctor.
        </p>
        <p>
          <span className="font-medium text-ink-1">No 0 to 100 scores.</span> A single score mixes numbers with very different ranges and hides which ones are
          uncertain. You see each number with its own range instead.
        </p>
        <p>
          <span className="font-medium text-ink-1">No streaks and no junior leaderboards.</span> Rest days are part of bowling well. The studio counts rest days kept and
          drills done, never days in a row.
        </p>
      </Block>
      <Block id="speed" title="How ball speed is measured">
        <p>
          Release time and position come from the body at release. The bounce comes from your tap on the bounce frame on the Ball tab. Flight time comes from the clip's own
          frame times. Average speed is the distance over that time; release speed adds a drag correction for a cricket ball, with the drag range carried in the
          uncertainty.
        </p>
        <p>
          Speed is refused when the pitch is not calibrated, when the clip is not filmed from behind or front-on, when frames are held or repeated, or when the range would
          be wider than plus or minus 8 km/h.
        </p>
        <p className="text-sm text-ink-3">
          The studio does not fit a 3D path through many ball detections. That keeps the method clear of the approach claimed in US patent 11,615,540 B2. This is a risk
          note, not legal advice.
        </p>
      </Block>
      <FieldLog />
    </div>
  );
}

function FieldLog() {
  const { bowler, bowlerId } = useCurrentBowler();
  const [scope, setScope] = useState<"bowler" | "all">("bowler");
  const log = useFieldLog(scope === "bowler" ? bowlerId : null);
  const fmt = useFormat();
  const kmh = (v: number | null) => (v === null ? "not enough readings" : fmt.value(v, "km/h"));
  const d = log.data;
  return (
    <Block id="field-log" title="Field log: our speed against your radar">
      <p>
        Enter a radar or speed-gun reading on a ball's Ball tab and it is logged here next to our measurement. This is the honest check of how close the video gets on your
        own setup.
      </p>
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
        <p className="rounded-control border border-dashed border-line-2 p-4 text-ink-3">
          No balls have both a measured speed and a radar reading yet, so there is nothing to compare.
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              ["Balls", String(d.n)],
              ["Bias", d.bias_kmh === null ? "not enough readings" : `${d.bias_kmh > 0 ? "+" : ""}${kmh(d.bias_kmh)}`],
              ["Mean error", kmh(d.mae_kmh)],
              ["Spread (SD)", kmh(d.sd_kmh)],
              ["Radar range", d.min_kmh !== null && d.max_kmh !== null ? `${kmh(d.min_kmh)} to ${kmh(d.max_kmh)}` : "not enough readings"],
            ].map(([k, v]) => (
              <div key={k} className="rounded-control border border-line-1 bg-surface-1 p-3">
                <dt className="text-caption text-ink-3">{k}</dt>
                <dd className="mt-1 text-base font-medium text-ink-1 tabular">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-ink-3">Bias is our speed minus the radar, averaged. A positive bias means the video reads faster than your radar.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-caption text-ink-3">
                <tr className="border-b border-line-1">
                  <th className="py-2 pr-3 font-medium">Ball</th>
                  <th className="py-2 pr-3 font-medium">Ours</th>
                  <th className="py-2 pr-3 font-medium">Radar</th>
                  <th className="py-2 font-medium">Radar inside our range</th>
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
// FAQ
// ─────────────────────────────────────────────────────────────────────────────

const FAQ: Array<{ q: string; a: React.ReactNode }> = [
  {
    q: "Why is a number missing on my ball?",
    a: "The studio only shows a number when it can also work out its range. A side-on clip cannot see arm angle at release, a clip below 120 fps cannot time the arm, and an uncalibrated pitch cannot give distances. The note in its place says which, with a link to fix it next time.",
  },
  {
    q: "Why is the range so wide?",
    a: "One phone sees the body from one side, so depth is a guess with real error. Filming closer, at a higher frame rate, with the stumps and creases in view, or adding a second phone behind the bowler all narrow it.",
  },
  {
    q: "Can it tell me if my action is legal?",
    a: ICC_ELBOW_SENTENCE,
  },
  {
    q: "How accurate is the ball speed?",
    a: "Each speed comes with its own range, and speeds wider than plus or minus 8 km/h are not shown. To see how close it gets on your setup, enter a few radar readings and check the field log on the Honesty page.",
  },
  {
    q: "Does my video leave this computer?",
    a: "No. The studio runs locally, keeps no analytics and needs no account. The only outside request is the framing model that Live camera loads, and that screen says so.",
  },
  {
    q: "How many balls should a junior bowl?",
    a: "Workload shows the ECB and Cricket Australia junior guidance for the bowler's age band, with sources and dates. Log balls after each session; the studio counts days, spells and rest days against those rules.",
  },
  {
    q: "What does a sample ball mean?",
    a: "Samples ship with the studio so you can explore before filming. They are labelled Sample everywhere, never carry a real player's name, and never count toward your numbers.",
  },
  {
    q: "I deleted a ball by mistake.",
    a: (
      <>
        Deleted balls and sessions stay in{" "}
        <a className="text-accent-line hover:underline" href={href.settings("deleted")}>
          Recently deleted
        </a>{" "}
        for 30 days. Restore them from there.
      </>
    ),
  },
];

export function FaqSection() {
  return (
    <Accordion
      className="max-w-3xl"
      items={FAQ.map((f, i) => ({ id: `faq-${i}`, title: f.q, content: <div className="text-base text-ink-2">{f.a}</div> }))}
    />
  );
}
