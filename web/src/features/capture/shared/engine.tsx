import { Disclosure } from "../../../ui";
import { href } from "../../../app/router";
import { useEngineState } from "../../../app/EngineStatus";
import { useOverview } from "../../../lib/queries";

/** The server's code when a step needs the 3D pose engine and none is connected. */
export const ENGINE_ERROR_CODE = "engine_unavailable";

/** What a bowler reads whenever the missing engine is the reason. The server's own wording is for whoever set the studio up. */
export const ENGINE_PLAIN = "This computer has no analysis engine connected, so new videos cannot be measured here yet. Whoever set up the studio can connect one.";

export const linkClass = "text-ink-2 underline decoration-line-3 underline-offset-4 hover:text-ink-1 hover:decoration-ink-1";

/**
 * True when the studio says new video cannot be analysed (`can_analyse_new_video` false). Until the overview loads,
 * the polled engine state stands in, so the cards do not offer an upload that must fail.
 */
export function useAnalysisBlocked(): { blocked: boolean; technical: string[] } {
  const overview = useOverview();
  const { state, health } = useEngineState();
  const h = overview.data?.health;
  const blocked = h ? h.can_analyse_new_video === false : state === "cpu_only" || state === "engine_error";
  const technical = [h?.engine_label, h?.reason_plain, health?.gpu_worker.error, health ? `pose_engine: ${health.pose_engine}` : null].filter(
    (s): s is string => !!s
  );
  return { blocked, technical: [...new Set(technical)] };
}

/** The server's technical wording, folded away for the person who set the studio up. */
export function SetupDetails({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return (
    <Disclosure label="Details for the person who set this up" contentClassName="space-y-1 text-sm text-ink-3">
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
    </Disclosure>
  );
}

/** A failed step whose reason is the missing engine: the plain sentence, where to connect one, and the server's detail folded away. */
export function EngineFailure({ message, hint }: { message?: string | null; hint?: string | null }) {
  return (
    <div className="space-y-2">
      <p className="text-base text-ink-2">{ENGINE_PLAIN}</p>
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <a className={linkClass} href={href.settings("engine")}>
          How to connect an engine
        </a>
        <a className={linkClass} href={href.library()}>
          Open the sample balls
        </a>
      </p>
      <SetupDetails lines={[message, hint].filter((s): s is string => !!s)} />
    </div>
  );
}
