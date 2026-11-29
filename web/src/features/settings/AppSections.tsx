/** Device-level settings: units, appearance and research view, engine status, about. */
import { RefreshCw } from "lucide-react";
import { useEngineState, ENGINE_COPY } from "../../app/EngineStatus";
import { href } from "../../app/router";
import { useHealth } from "../../lib/queries";
import { THEMES, THEME_LABELS, setResearchView, setTheme, setUnits, useResearchView, useTheme, useUnits, type ThemeName } from "../../lib/prefs";
import { ICC_ELBOW_SENTENCE } from "../../lib/vocabulary";
import { Button, ErrorState, Segmented, Skeleton, Switch, ThemeScope, cx } from "../../ui";
import { SettingsCard } from "./SettingsCard";

export function UnitsSection() {
  const units = useUnits();
  return (
    <SettingsCard title="Units" description="Numbers are stored in metric and converted for display, ranges included.">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-base text-ink-1">Speed</span>
          <Segmented
            label="Speed unit"
            value={units.speed}
            onChange={(speed) => setUnits({ speed })}
            options={[
              { value: "kmh", label: "km/h" },
              { value: "mph", label: "mph" },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-base text-ink-1">Length</span>
          <Segmented
            label="Length unit"
            value={units.length}
            onChange={(length) => setUnits({ length })}
            options={[
              { value: "m", label: "metres" },
              { value: "ft", label: "feet" },
            ]}
          />
        </div>
      </div>
    </SettingsCard>
  );
}

const THEME_NOTE: Record<ThemeName, string> = {
  floodlight: "Dark. Video and overlays stand out most.",
  daylight: "Light. Reports always print in this theme.",
  outdoor: "High contrast and larger text for bright sun.",
};

export function AppearanceSection() {
  const theme = useTheme();
  const research = useResearchView();
  return (
    <div className="flex flex-col gap-4">
      <SettingsCard title="Appearance">
        <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={theme === t}
              onClick={() => setTheme(t)}
              className={cx(
                "flex flex-col overflow-hidden rounded-card border text-left transition-colors duration-fast ease-std",
                theme === t ? "border-accent-line ring-1 ring-accent-line" : "border-line-2 hover:border-line-3"
              )}
            >
              <ThemeScope theme={t}>
                <div className="flex h-24 flex-col gap-2 bg-surface-1 p-3" aria-hidden>
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-accent" />
                    <span className="h-2 w-16 rounded-full bg-ink-1" />
                  </div>
                  <div className="flex flex-1 gap-2">
                    <span className="flex-1 rounded-chip border border-line-1 bg-surface-2" />
                    <span className="w-10 rounded-chip bg-surface-3" />
                  </div>
                </div>
              </ThemeScope>
              <div className="flex flex-col gap-0.5 p-3">
                <span className="text-base font-medium text-ink-1">{THEME_LABELS[t]}</span>
                <span className="text-sm text-ink-3">{THEME_NOTE[t]}</span>
              </div>
            </button>
          ))}
        </div>
      </SettingsCard>
      <SettingsCard title="Research view">
        <Switch
          checked={research}
          onChange={setResearchView}
          label="Show research detail"
          description="Event acronyms (BFC, FFC, UAH, BR, FT), raw metric keys, frame numbers, sign conventions and citations."
        />
      </SettingsCard>
    </div>
  );
}

export function EngineSection() {
  const q = useHealth();
  const { state } = useEngineState();
  const copy = ENGINE_COPY[state];
  const h = q.data;
  const rows: Array<[string, string]> = h
    ? [
        ["Pose engine", h.pose_engine === "remote_gpu_worker" ? "GPU worker" : h.pose_engine === "local_nlf_model" ? "Local model on this computer" : "None (review only)"],
        ["GPU worker", h.gpu_worker.configured ? String(h.gpu_worker.status ?? "unknown") : "Not configured"],
        ...(h.gpu_worker.gpu?.device_name ? ([["Device", h.gpu_worker.gpu.device_name]] as Array<[string, string]>) : []),
        ...(typeof h.gpu_worker.queue_depth === "number" ? ([["Clips waiting", String(h.gpu_worker.queue_depth)]] as Array<[string, string]>) : []),
        ["Studio version", h.version],
      ]
    : [];
  return (
    <SettingsCard
      title="Engine"
      description="The pose engine turns video into a 3D body. Without it you can still review saved balls and samples."
      actions={
        <Button size="sm" variant="ghost" loading={q.isFetching} onClick={() => q.refetch()} icon={<RefreshCw size={14} strokeWidth={1.75} />}>
          Check again
        </Button>
      }
    >
      {q.isLoading ? (
        <Skeleton lines={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} title="Cannot reach the studio" onRetry={() => q.refetch()} compact />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3 rounded-control border border-line-1 bg-surface-1 p-4">
            <span className={cx("h-2.5 w-2.5 shrink-0 rounded-full", copy.dot)} aria-hidden />
            <div>
              <div className="text-base font-medium text-ink-1">{copy.label}</div>
              <div className="text-sm text-ink-3">{copy.detail}</div>
            </div>
          </div>
          {h?.gpu_worker.error ? <p className="text-sm text-negative">{h.gpu_worker.error}</p> : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-base">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-3">{k}</dt>
                <dd className="text-ink-1 tabular">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </SettingsCard>
  );
}

const LICENCES: Array<[string, string]> = [
  ["NLF pose model weights (isarandi/nlf, NeurIPS 2024)", "CC-BY-NC-4.0: non-commercial use only. 3D pose data extracted with these weights inherits the licence, and exports say so. Swap the weights before any commercial use."],
  ["MediaPipe Pose Landmarker Lite", "Apache 2.0. Loaded only in Live camera, for framing hints."],
  ["React, TanStack Query, three.js, React Three Fiber, drei", "MIT"],
  ["d3-scale, d3-shape, lucide icons", "ISC"],
  ["Inter and JetBrains Mono fonts", "SIL Open Font License 1.1, bundled locally"],
];

const GUARDRAILS = [
  ICC_ELBOW_SENTENCE,
  "No medical diagnosis and no injury risk scores. A pain report stops every performance nudge and suggests seeing a physio or doctor.",
  "No 0 to 100 composite scores, no streaks and no junior leaderboards.",
  "Every number shows its likely range, or a plain reason why it is not shown and how to unlock it.",
  "Status words such as Strong or Watch appear only when the range clears a sourced reference.",
];

export function AboutSection() {
  const h = useHealth();
  return (
    <div className="flex flex-col gap-4">
      <SettingsCard title="About" description="SportsPostureAnalysis Studio: fast-bowling video analysis that runs on your own computer.">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-base">
          <dt className="text-ink-3">Version</dt>
          <dd className="text-ink-1 tabular">{h.data?.version ?? "Unknown while the studio is offline"}</dd>
          <dt className="text-ink-3">Data</dt>
          <dd className="text-ink-1">Stored on this computer only. No account, no analytics, no third-party requests outside Live camera.</dd>
        </dl>
      </SettingsCard>
      <SettingsCard title="What the studio refuses to do" description={<>The reasons are on the <a className="text-accent-line hover:underline" href={href.help("honesty")}>Honesty page</a>.</>}>
        <ul className="flex flex-col gap-2 text-base text-ink-2">
          {GUARDRAILS.map((g) => (
            <li key={g} className="flex gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden />
              <span>{g}</span>
            </li>
          ))}
        </ul>
      </SettingsCard>
      <SettingsCard title="Licences">
        <dl className="flex flex-col divide-y divide-line-1">
          {LICENCES.map(([what, lic]) => (
            <div key={what} className="flex flex-col gap-0.5 py-3 sm:flex-row sm:gap-6">
              <dt className="text-base text-ink-1 sm:w-1/2">{what}</dt>
              <dd className="text-sm text-ink-2 sm:w-1/2">{lic}</dd>
            </div>
          ))}
        </dl>
      </SettingsCard>
    </div>
  );
}
