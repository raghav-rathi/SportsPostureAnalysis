import { lazy, Suspense, useState } from "react";
import { BookOpen, Film, History, Smartphone, Upload, Video } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { CAPTURE_MODES, href, navigate, useQueryParam, type CaptureMode } from "../../app/router";
import { Button, Dialog, Segmented, Skeleton, cx } from "../../ui";
import { useBreakpoint } from "../../lib/media";
import { FilmGuide } from "./guide/FilmGuide";
import { UploadClips } from "./upload/UploadClips";
import { NetSession } from "./net/NetSession";
import { TwoPhones } from "./dual/TwoPhones";
import { captureLeaveMessage, releaseCaptureLeaveGuard } from "./shared/leaveGuard";

// Camera modes are split out so the camera code (and MediaPipe, which LiveCamera imports on demand) stays out of the other modes.
const LiveCamera = lazy(() => import("./live/LiveCamera"));
const DelayMode = lazy(() => import("./delay/DelayMode"));

const MODES: Record<CaptureMode, { label: string; blurb: string; icon: typeof Video; title: string }> = {
  guide: { label: "Film guide", blurb: "Where the phones go", icon: BookOpen, title: "Film guide" },
  live: { label: "Live camera", blurb: "Frame and record here", icon: Video, title: "Live camera" },
  delay: { label: "Delay", blurb: "Watch yourself seconds later", icon: History, title: "Delay mode" },
  upload: { label: "Upload clips", blurb: "Clips you already filmed", icon: Upload, title: "Upload clips" },
  net: { label: "Net session", blurb: "Find balls in a long video", icon: Film, title: "Net session" },
  dual: { label: "Two phones", blurb: "Fuse side-on and behind", icon: Smartphone, title: "Two phones" },
};

function ModePicker({ mode, onChange }: { mode: CaptureMode; onChange: (m: CaptureMode) => void }) {
  const bp = useBreakpoint();
  if (bp !== "phone") {
    return (
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <Segmented<CaptureMode>
          label="Capture mode"
          value={mode}
          onChange={onChange}
          options={CAPTURE_MODES.map((m) => {
            const Icon = MODES[m].icon;
            return { value: m, label: MODES[m].label, icon: <Icon size={16} strokeWidth={1.75} /> };
          })}
        />
      </div>
    );
  }
  return (
    <nav aria-label="Capture mode" className="grid grid-cols-2 gap-2">
      {CAPTURE_MODES.map((m) => {
        const Icon = MODES[m].icon;
        const on = m === mode;
        return (
          <a
            key={m}
            href={href.capture({ mode: m })}
            aria-current={on ? "page" : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onChange(m);
            }}
            className={cx(
              "flex min-h-[72px] items-start gap-3 rounded-card border p-3 transition-colors duration-fast ease-std",
              on ? "border-accent-line bg-accent-soft" : "border-line-1 bg-surface-2 active:bg-surface-3"
            )}
          >
            <Icon size={20} strokeWidth={1.75} className={on ? "mt-0.5 shrink-0 text-accent-line" : "mt-0.5 shrink-0 text-ink-2"} aria-hidden />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-ink-1">{MODES[m].label}</span>
              <span className="block text-caption text-ink-3">{MODES[m].blurb}</span>
            </span>
          </a>
        );
      })}
    </nav>
  );
}

export default function CapturePage() {
  const [mode] = useQueryParam<CaptureMode>("mode", "upload", CAPTURE_MODES);
  usePageMeta({ title: "New analysis", documentTitle: `${MODES[mode].title} · New analysis` });

  // A new history entry per mode, so Back returns to the last one. Leaving the guide drops its section and anchor.
  const go = (m: CaptureMode) => navigate(href.capture({ mode: m }));
  // A mode with an unsent recording asks before it is thrown away.
  const [pending, setPending] = useState<{ mode: CaptureMode; message: string } | null>(null);
  const change = (m: CaptureMode) => {
    const message = m === mode ? null : captureLeaveMessage();
    if (message) setPending({ mode: m, message });
    else go(m);
  };

  return (
    <div className="space-y-6 pb-8 md:space-y-8">
      <ModePicker mode={mode} onChange={change} />
      <div key={mode}>
        {mode === "guide" ? <FilmGuide /> : null}
        {mode === "upload" ? <UploadClips /> : null}
        {mode === "net" ? <NetSession /> : null}
        {mode === "dual" ? <TwoPhones /> : null}
        {mode === "live" || mode === "delay" ? (
          <Suspense fallback={<Skeleton height={480} className="w-full rounded-sheet" />}>{mode === "live" ? <LiveCamera /> : <DelayMode />}</Suspense>
        ) : null}
      </div>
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
                const m = pending?.mode;
                setPending(null);
                if (m) {
                  releaseCaptureLeaveGuard();
                  go(m);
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
