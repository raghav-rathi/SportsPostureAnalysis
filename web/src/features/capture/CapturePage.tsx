import { lazy, Suspense, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowRight, Film, History, Smartphone, Upload, UserPlus, Video } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { CAPTURE_MODES, href, navigate, useLocation, type CaptureMode } from "../../app/router";
import { AddBowlerDialog } from "../../app/AddBowlerDialog";
import { useEngineState, type EngineState } from "../../app/EngineStatus";
import { Button, Dialog, Disclosure, Eyebrow, LinkButton, Select, Skeleton, Triangle, buttonClass, cx } from "../../ui";
import { useCurrentBowler } from "../../lib/bowler";
import { useSampleBalls } from "../../lib/samples";
import { FilmGuide } from "./guide/FilmGuide";
import { FilmTips } from "./guide/FilmTips";
import { UploadClips } from "./upload/UploadClips";
import { NetSession } from "./net/NetSession";
import { TwoPhones } from "./dual/TwoPhones";
import { captureLeaveMessage, releaseCaptureLeaveGuard } from "./shared/leaveGuard";
import { ENGINE_PLAIN, SetupDetails, linkClass, useAnalysisBlocked } from "./shared/engine";

// Camera modes are split out so the camera code (and MediaPipe, which LiveCamera imports on demand) stays out of the other modes.
const LiveCamera = lazy(() => import("./live/LiveCamera"));
const DelayMode = lazy(() => import("./delay/DelayMode"));

type PanelMode = Exclude<CaptureMode, "guide">;

interface Choice {
  mode: PanelMode;
  title: string;
  body: string;
  icon: typeof Video;
}

/** The two obvious ways in. */
const CHOICES: Choice[] = [
  { mode: "upload", title: "Upload a clip", body: "A video you already filmed. One ball per clip works best.", icon: Upload },
  { mode: "live", title: "Record now", body: "Use this device's camera, with a framing check.", icon: Video },
];

/** Everything else, behind "More ways". */
const MORE: Choice[] = [
  { mode: "net", title: "Net session", body: "Find the balls in a long video.", icon: Film },
  { mode: "dual", title: "Two phones", body: "Side-on and behind together.", icon: Smartphone },
  { mode: "delay", title: "Delay mirror", body: "Watch yourself a few seconds later while you practise.", icon: History },
];

const TITLE: Record<PanelMode, string> = { upload: "Upload a clip", live: "Record now", net: "Net session", dual: "Two phones", delay: "Delay mirror" };
/** Panels that send new video to the pose engine. Without one they are shown but not offered. */
const NEEDS_ENGINE: Record<PanelMode, boolean> = { upload: true, live: true, net: true, dual: false, delay: false };
const ADD_BOWLER = "__add";

/** A plain left click, which the page handles itself so the leave guard can ask first. */
const plainClick = (e: MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);

const READY_STAMP: Partial<Record<EngineState, string>> = {
  gpu_ready: "GPU engine ready",
  gpu_busy: "GPU engine busy. New clips wait in the queue",
  warming: "GPU engine warming up. The first clip takes longer",
  checking: "Checking the engine",
};

/**
 * When new video can be analysed: one mono stamp. When it cannot: the plain reason, what still works, and the
 * page's one filled button, "Open a sample ball". The server's technical wording sits behind a disclosure.
 */
function EngineLine({ blocked, technical, primary }: { blocked: boolean; technical: string[]; primary: boolean }) {
  const { state } = useEngineState();
  const samples = useSampleBalls();
  if (state === "offline") {
    return (
      <div role="status" className="max-w-[72ch] rounded-control border border-line-2 bg-surface-2 px-4 py-3">
        <p className="text-base font-medium text-ink-1">The studio is not answering</p>
        <p className="mt-0.5 text-sm text-ink-2">Check that the studio is still running on this computer, then reload this page.</p>
      </div>
    );
  }
  if (blocked) {
    return (
      <div role="status" className="max-w-[72ch] space-y-3 rounded-control border border-line-2 bg-surface-2 px-4 py-4 md:px-5">
        <div>
          <p className="text-base text-ink-1">{ENGINE_PLAIN}</p>
          <p className="mt-1 text-sm text-ink-2">The delay mirror and the filming guide still work.</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <LinkButton variant={primary ? "primary" : "secondary"} href={samples.reviewId ? href.ball(samples.reviewId) : href.library()} iconAfter={<ArrowRight size={16} strokeWidth={1.5} />}>
            Open a sample ball
          </LinkButton>
          <a className={cx("text-sm", linkClass)} href={href.settings("engine")}>
            How to connect an engine
          </a>
          <a className={cx("text-sm", linkClass)} href={href.capture({ mode: "delay" })}>
            Use the delay mirror
          </a>
          <a className={cx("text-sm", linkClass)} href={href.filmGuide()}>
            The filming guide
          </a>
        </div>
        <SetupDetails lines={technical} />
      </div>
    );
  }
  const stamp = READY_STAMP[state];
  if (!stamp) return null;
  return (
    <p role="status" className="flex items-center gap-2 text-label text-ink-3">
      <span className={cx("h-1.5 w-1.5 rounded-full", state === "checking" ? "bg-line-3" : "bg-positive")} aria-hidden />
      {stamp}
    </p>
  );
}

function Step({ n, id, title, actions, children }: { n: number; id: string; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className="scroll-mt-24">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <Eyebrow className="mb-3">
            <span className="tabular">{String(n).padStart(2, "0")}</span>
          </Eyebrow>
          <h2 id={`${id}-title`} className="text-title text-ink-1">
            {title}
          </h2>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-base">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * A large choice card. `primary` draws its call to action as the page's one filled button (the upload card on the
 * landing view). `blocked`: the studio cannot analyse new video, so the card is shown but its action is not offered.
 */
function ChoiceCard({ choice, mode, compact, primary, blocked, onPick }: { choice: Choice; mode: PanelMode | null; compact: boolean; primary: boolean; blocked: boolean; onPick: (m: PanelMode, e: MouseEvent) => void }) {
  const Icon = choice.icon;
  const on = choice.mode === mode;
  if (blocked) {
    return (
      <div aria-disabled="true" className={cx("card-surface flex min-w-0", compact ? "items-center gap-3 px-4 py-3" : "flex-col gap-4 p-5 md:min-h-[176px] md:p-6")}>
        <Icon size={compact ? 18 : 24} strokeWidth={1.5} className="shrink-0 text-ink-4" aria-hidden />
        <span className={cx("min-w-0", compact ? "flex-1" : "flex flex-1 flex-col")}>
          <span className={cx("block text-ink-3", compact ? "text-base font-medium" : "text-title")}>{choice.title}</span>
          {compact ? null : <span className="mt-1 block max-w-[40ch] text-base text-ink-4">{choice.body}</span>}
        </span>
        <span className="text-sm text-ink-3">Needs the analysis engine</span>
      </div>
    );
  }
  return (
    <a
      href={href.capture({ mode: choice.mode })}
      aria-current={on ? "page" : undefined}
      onClick={(e) => onPick(choice.mode, e)}
      className={cx(
        "card-surface group flex min-w-0 transition-shadow duration-fast ease-std hover:shadow-hover",
        compact ? "items-center gap-3 px-4 py-3" : "flex-col gap-4 p-5 md:min-h-[176px] md:p-6",
        on && "shadow-[0_0_0_1px_var(--ink-1)] hover:shadow-[0_0_0_1px_var(--ink-1)]"
      )}
    >
      <Icon size={compact ? 18 : 24} strokeWidth={1.5} className="shrink-0 text-ink-1" aria-hidden />
      <span className={cx("min-w-0", compact ? "flex-1" : "flex flex-1 flex-col")}>
        <span className={cx("block text-ink-1", compact ? "text-base font-medium" : "text-title")}>{choice.title}</span>
        {compact ? null : <span className="mt-1 block max-w-[40ch] text-base text-ink-3">{choice.body}</span>}
      </span>
      {compact ? (
        on ? (
          <Triangle size={8} direction="down" />
        ) : null
      ) : (
        <span className={primary ? buttonClass("primary", "md", "self-start group-hover:bg-accent/85") : "inline-flex min-h-target items-center gap-1.5 self-start text-base text-ink-2 group-hover:text-ink-1"}>
          {choice.mode === "upload" ? "Choose a video" : "Start the camera"}
          <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
        </span>
      )}
    </a>
  );
}

function Panel({ mode }: { mode: PanelMode }) {
  switch (mode) {
    case "upload":
      return <UploadClips />;
    case "net":
      return <NetSession />;
    case "dual":
      return <TwoPhones />;
    case "live":
    case "delay":
      return <Suspense fallback={<Skeleton height={480} className="w-full rounded-sheet" />}>{mode === "live" ? <LiveCamera /> : <DelayMode />}</Suspense>;
  }
}

function FilmGuidePage() {
  usePageMeta({
    title: "How to film",
    description: "Where the phone goes, which settings to use, and what each setup lets the studio measure.",
    crumbs: [{ label: "Analyse a ball", href: href.capture() }],
  });
  return (
    <div className="pb-8">
      <FilmGuide />
    </div>
  );
}

export default function CapturePage() {
  const { query } = useLocation();
  const raw = query.get("mode");
  const mode = raw && (CAPTURE_MODES as readonly string[]).includes(raw) ? (raw as CaptureMode) : null;
  return mode === "guide" ? <FilmGuidePage /> : <AnalysePage mode={mode} />;
}

function AnalysePage({ mode: requested }: { mode: PanelMode | null }) {
  const { blocked, technical } = useAnalysisBlocked();
  // Without an engine, a link to a panel that sends video lands on the choices instead, so no upload is attempted.
  const mode = requested && blocked && NEEDS_ENGINE[requested] ? null : requested;
  usePageMeta({
    title: "Analyse a ball",
    description: "Add one ball, and the studio measures the action and shows you what to work on.",
    documentTitle: mode ? `${TITLE[mode]} · Analyse a ball` : "Analyse a ball",
  });
  const { bowler, bowlers, isLoading, setBowlerId } = useCurrentBowler();
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState(false);
  const inMore = MORE.some((c) => c.mode === mode);
  // Open when a "More ways" panel is selected (by a click or a `?mode=` link); the user can still close it.
  const [moreOpen, setMoreOpen] = useState(inMore);
  useEffect(() => {
    if (inMore) setMoreOpen(true);
  }, [inMore, mode]);
  // A panel with an unsent recording asks before it is thrown away.
  const [pending, setPending] = useState<{ to: string; message: string } | null>(null);

  // A new history entry per panel, so Back returns to the last one.
  const go = (to: string) => {
    const message = captureLeaveMessage();
    if (message) setPending({ to, message });
    else navigate(to);
  };
  const pick = (m: PanelMode, e: MouseEvent) => {
    if (!plainClick(e)) return;
    e.preventDefault();
    if (m !== mode) go(href.capture({ mode: m }));
  };

  const showWho = !isLoading && (bowlers.length !== 1 || choosing);
  const panelOpen = mode !== null;
  const showTips = mode === null || mode === "upload" || mode === "live";
  let n = 0;

  const bowlerLine =
    !showWho && bowler ? (
      <>
        <span className="text-ink-2">
          For <span className="text-ink-1">{bowler.name}</span>
        </span>
        <button type="button" className={cx("min-h-target", linkClass)} onClick={() => setChoosing(true)}>
          Change
        </button>
      </>
    ) : null;

  return (
    <div className="space-y-12 pb-8 md:space-y-16">
      {/* With a panel open, the panel holds the one filled button. */}
      <EngineLine blocked={blocked} technical={technical} primary={!mode} />

      {isLoading ? <Skeleton height={72} className="w-full max-w-md rounded-card" /> : null}

      {showWho ? (
        <Step n={++n} id="who" title="Who is bowling?">
          {bowlers.length === 0 ? (
            <div className="flex max-w-[72ch] flex-wrap items-center gap-4">
              <p className="min-w-[14rem] flex-1 text-base text-ink-2">Every ball belongs to a bowler, so the studio knows the bowling arm and the pitch length.</p>
              <Button variant={blocked ? "secondary" : "primary"} icon={<UserPlus size={16} strokeWidth={1.5} />} onClick={() => setAdding(true)}>
                Add a bowler
              </Button>
            </div>
          ) : (
            <Select
              label="Bowler"
              hideLabel
              containerClassName="max-w-sm"
              value={bowler?.id ?? ""}
              onChange={(e) => {
                if (e.target.value === ADD_BOWLER) setAdding(true);
                else setBowlerId(e.target.value);
              }}
              options={[
                ...bowlers.map((b) => ({ value: b.id, label: `${b.name} (${b.bowling_arm === "left" ? "left" : "right"} arm)` })),
                { value: ADD_BOWLER, label: "Add a bowler…" },
              ]}
            />
          )}
        </Step>
      ) : null}

      <Step
        n={++n}
        id="add"
        title="Add the ball"
        actions={
          <>
            {bowlerLine}
            {mode ? (
              <a
                href={href.capture()}
                className={cx("min-h-target inline-flex items-center", linkClass)}
                onClick={(e) => {
                  if (!plainClick(e)) return;
                  e.preventDefault();
                  go(href.capture());
                }}
              >
                Close {TITLE[mode].toLowerCase()}
              </a>
            ) : null}
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {CHOICES.map((c) => (
            <ChoiceCard key={c.mode} choice={c} mode={mode} compact={panelOpen} blocked={blocked && NEEDS_ENGINE[c.mode]} primary={c.mode === "upload" && bowlers.length > 0} onPick={pick} />
          ))}
        </div>
        <Disclosure label="More ways" open={moreOpen} onOpenChange={setMoreOpen} className="mt-3" contentClassName="pl-0 pt-1">
          <ul className="max-w-[72ch] divide-y divide-line-1 border-y border-line-1">
            {MORE.map((c) => {
              const Icon = c.icon;
              const on = c.mode === mode;
              const off = blocked && NEEDS_ENGINE[c.mode];
              return (
                <li key={c.mode}>
                  {off ? (
                    <div aria-disabled="true" className="flex min-h-[56px] items-center gap-3 px-1 py-2.5">
                      <Icon size={16} strokeWidth={1.5} className="shrink-0 text-ink-4" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block text-base text-ink-3">{c.title}</span>
                        <span className="block text-sm text-ink-3">Needs the analysis engine</span>
                      </span>
                    </div>
                  ) : (
                    <a
                      href={href.capture({ mode: c.mode })}
                      aria-current={on ? "page" : undefined}
                      onClick={(e) => pick(c.mode, e)}
                      className="group flex min-h-[56px] items-center gap-3 px-1 py-2.5 transition-colors duration-fast ease-std hover:bg-surface-4"
                    >
                      <Icon size={16} strokeWidth={1.5} className={on ? "shrink-0 text-ink-1" : "shrink-0 text-ink-3"} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className={cx("block text-base", on ? "font-medium text-ink-1" : "text-ink-1")}>{c.title}</span>
                        <span className="block text-sm text-ink-3">{c.body}</span>
                      </span>
                      {on ? <Triangle size={8} direction="down" /> : <ArrowRight size={14} strokeWidth={1.5} className="shrink-0 text-ink-4 group-hover:text-ink-2" aria-hidden />}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </Disclosure>

        {mode ? (
          <div key={mode} className="mt-8 border-t border-line-1 pt-8" role="region" aria-label={TITLE[mode]}>
            <Panel mode={mode} />
          </div>
        ) : null}
      </Step>

      {showTips ? (
        <Step n={++n} id="tips" title="Before you film">
          <FilmTips />
        </Step>
      ) : null}

      <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
      <Dialog
        open={!!pending}
        onClose={() => setPending(null)}
        size="sm"
        title="Leave without sending?"
        description={pending?.message}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              Stay here
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const to = pending?.to;
                setPending(null);
                if (to) {
                  releaseCaptureLeaveGuard();
                  navigate(to);
                }
              }}
            >
              Discard and leave
            </Button>
          </>
        }
      />
    </div>
  );
}
