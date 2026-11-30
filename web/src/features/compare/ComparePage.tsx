import { useMemo, type ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { COMPARE_MODES, COMPARE_SYNCS, href, setQuery, useQueryParam, type CompareMode, type CompareSync } from "../../app/router";
import { PlaybackProvider } from "../../lib/playback";
import { useResearchView } from "../../lib/prefs";
import { useArchetypes, useBowlers, useCompare, useDelivery, useLibrary } from "../../lib/queries";
import type { Archetype, CompareResponse, CompareSide, DeliveryDetail } from "../../lib/types";
import { ChangeBadge, Disclosure, ErrorState, IconButton, LinkButton, Select, Skeleton, Tabs } from "../../ui";
import { eventFramesOf } from "../workbench/WorkbenchContext";
import { BallPicker, SuggestMenu } from "./BallPicker";
import { CompareStage, PhaseTable, SYNC_LABEL, useTimings } from "./CompareStage";

export type CompareModeKey = CompareMode;

const MODE_LABEL: Record<CompareModeKey, string> = { side: "Side by side", overlay: "Overlay", "3d": "3D", numbers: "Numbers" };

export default function ComparePage() {
  usePageMeta({ title: "Compare", description: "Put two balls next to each other and see what really changed." });
  const [aId] = useQueryParam<string>("a", "");
  const [bId] = useQueryParam<string>("b", "");
  const [refId] = useQueryParam<string>("ref", "");
  const [modeParam, setMode] = useQueryParam<CompareMode>("mode", "side", COMPARE_MODES);
  const [sync, setSync] = useQueryParam<CompareSync>("sync", "ffc", COMPARE_SYNCS);

  const library = useLibrary({ limit: 200, include_samples: true });
  const bowlers = useBowlers();
  const a = useDelivery(aId || null);
  const b = useDelivery(bId || null);
  const armA = a.data?.fact_sheet?.bowling_arm === "left" ? "left" : "right";
  const archetypes = useArchetypes(armA);
  const refModel: Archetype | null = refId ? (archetypes.data?.archetypes.find((x) => x.id === refId) ?? null) : null;
  const cmp = useCompare(aId || null, bId && bId !== aId ? bId : null);

  const items = useMemo(() => library.data?.items ?? [], [library.data]);
  const aCard = items.find((x) => x.id === aId) ?? null;

  // Overlay and side by side need two clips; a reference model has only a 3D skeleton.
  const refOnly = !!refModel && !bId;
  const mode: CompareModeKey = refOnly && (modeParam === "side" || modeParam === "overlay") ? "3d" : modeParam;

  const pickA = (id: string) => setQuery({ a: id }, { replace: false });
  const pickB = (id: string) => setQuery({ b: id, ref: null }, { replace: false });
  const pickRef = (id: string) => setQuery({ ref: id, b: null }, { replace: false });
  const swap = () => setQuery({ a: bId || null, b: aId || null }, { replace: false });

  const pickers = (
    <div className="flex flex-col gap-3 md:flex-row md:items-end">
      <BallPicker
        side="A"
        value={aId || null}
        refId={null}
        items={items}
        sessions={library.data?.sessions ?? []}
        bowlers={bowlers.data ?? []}
        archetypes={[]}
        onPick={pickA}
        onClear={() => setQuery({ a: null }, { replace: false })}
      />
      <IconButton aria-label="Swap A and B" icon={<ArrowLeftRight size={16} strokeWidth={1.5} />} onClick={swap} disabled={!aId || !bId} className="self-center md:mb-0.5 md:self-end" />
      <BallPicker
        side="B"
        value={bId || null}
        refId={refId || null}
        items={items}
        sessions={library.data?.sessions ?? []}
        bowlers={bowlers.data ?? []}
        archetypes={archetypes.data?.archetypes ?? []}
        onPick={pickB}
        onPickRef={pickRef}
        onClear={() => setQuery({ b: null, ref: null }, { replace: false })}
      />
      <div className="md:mb-0.5">
        <SuggestMenu a={aCard} bId={bId || null} items={items} archetypes={archetypes.data?.archetypes ?? []} onPick={pickB} onPickRef={pickRef} />
      </div>
    </div>
  );

  const verdict = refModel && !bId ? (
    <p className="text-base text-ink-2">
      {refModel.disclaimer}
      {refModel.literature_source ? ` Source: ${refModel.literature_source}.` : ""}
    </p>
  ) : bId === aId ? (
    <p className="text-base text-ink-2">A and B are the same ball. Pick a different ball for B.</p>
  ) : cmp.data ? (
    <div className="flex flex-col gap-1">
      <p className="text-lg text-ink-1">{cmp.data.summary}</p>
      {cmp.data.caveat_plain ? <p className="text-sm text-ink-3">{cmp.data.caveat_plain}</p> : null}
    </div>
  ) : cmp.isError ? (
    <ErrorState compact error={cmp.error} onRetry={() => cmp.refetch()} />
  ) : (
    <Skeleton width={360} height={24} />
  );

  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      {!aId ? (
        <div className="flex max-w-3xl flex-col gap-6">
          <p className="max-w-[60ch] text-lg text-ink-2">
            Pick ball A, then ball B or a reference model. Both play on one clock, lined up at the moment you choose, and the numbers say what changed beyond the noise.
          </p>
          {pickers}
          <p className="text-sm text-ink-3">
            Or tick two balls on{" "}
            <a href={href.library({ view: "balls" })} className="text-ink-1 underline underline-offset-4">
              All balls
            </a>{" "}
            and press Compare.
          </p>
        </div>
      ) : (
        pickers
      )}

      {library.isError ? <ErrorState error={library.error} onRetry={() => library.refetch()} /> : null}

      {!aId ? null : a.isError ? (
        <ErrorState error={a.error} onRetry={() => a.refetch()} />
      ) : b.isError ? (
        <ErrorState error={b.error} onRetry={() => b.refetch()} />
      ) : !a.data || (bId && !b.data) ? (
        <Skeleton height={420} className="rounded-card" />
      ) : !a.data.telemetry ? (
        <NoTracking side="A" id={aId} />
      ) : bId && !b.data?.telemetry ? (
        <NoTracking side="B" id={bId} />
      ) : !bId && !refModel ? (
        <p className="text-base text-ink-2">Now pick ball B, or press Suggest for a ball from the same session, the previous ball or a reference model.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-line-1">
            <Tabs
              label="Compare mode"
              value={mode}
              onChange={(m) => setMode(m)}
              items={COMPARE_MODES.map((m) => ({ value: m, label: MODE_LABEL[m], disabled: refOnly && (m === "side" || m === "overlay") }))}
              className="-mb-px min-w-0 [&>[role=tablist]]:border-b-0"
            />
            {mode !== "numbers" ? (
              <div className="mb-2 flex items-center gap-2">
                <span className="text-sm text-ink-3" aria-hidden>
                  Line up at
                </span>
                <Select
                  label="Line up at"
                  hideLabel
                  value={sync}
                  onChange={(e) => setSync(e.target.value as CompareSync)}
                  options={COMPARE_SYNCS.map((s) => ({ value: s, label: SYNC_LABEL[s] }))}
                  containerClassName="w-48"
                />
              </div>
            ) : null}
          </div>

          {mode === "numbers" ? (
            <NumbersView a={a.data} b={b.data ?? null} refModel={refModel} bId={bId || null} cmp={cmp.data ?? null} cmpError={cmp.isError ? cmp.error : null} onRetry={() => cmp.refetch()} verdict={verdict} />
          ) : (
            <PlaybackProvider
              key={`${aId}|${bId}|${refId}`}
              numFrames={a.data.telemetry.num_frames}
              fps={a.data.telemetry.analysis_fps}
              // Real time per frame, as on the ball page: a slow-motion file's own timestamps run at playback speed.
              frameTimesMs={
                a.data.telemetry.time_rel_ffc_ms?.length === a.data.telemetry.num_frames ? a.data.telemetry.time_rel_ffc_ms : a.data.telemetry.frame_pts_ms
              }
              events={eventFramesOf(a.data)}
              initialFrame={eventFramesOf(a.data).ffc ?? 0}
            >
              <CompareStage a={a.data} b={b.data ?? null} refModel={refModel} mode={mode} setMode={(m) => setMode(m)} sync={sync} setSync={(s) => setSync(s)} verdict={verdict} />
            </PlaybackProvider>
          )}
        </>
      )}
    </div>
  );
}

function NoTracking({ side, id }: { side: "A" | "B"; id: string }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-base text-ink-2">Ball {side} has no tracking yet. The analysis is still running or did not finish. Pick another ball, or open this one to run it again.</p>
      <LinkButton href={href.ball(id)}>Open ball {side}</LinkButton>
    </div>
  );
}

function sideText(s: CompareSide): string {
  if (!s.value_text) return s.status_label ?? "Not measured";
  return s.range_text ? `${s.value_text} (${s.range_text})` : s.value_text;
}

function NumbersView({
  a,
  b,
  refModel,
  bId,
  cmp,
  cmpError,
  onRetry,
  verdict,
}: {
  a: DeliveryDetail;
  b: DeliveryDetail | null;
  refModel: Archetype | null;
  bId: string | null;
  cmp: CompareResponse | null;
  cmpError: unknown;
  onRetry: () => void;
  verdict: ReactNode;
}) {
  const research = useResearchView();
  const { phases } = useTimings(a, b, refModel);
  return (
    <div className="flex flex-col gap-6">
      {verdict}
      {bId && bId !== a.delivery.id ? (
        cmpError ? (
          <ErrorState compact error={cmpError} onRetry={onRetry} />
        ) : !cmp ? (
          <Skeleton height={240} className="rounded-card" />
        ) : (
          <DeltaTable data={cmp} a={a} b={b} />
        )
      ) : refModel ? (
        <p className="text-base text-ink-3">A reference model has no measured values with ranges, so only phase timing is compared.</p>
      ) : null}
      <Disclosure label="Phase durations">
        {phases.length ? (
          <PhaseTable phases={phases} research={research} />
        ) : (
          <p className="text-ink-3">The shared moments were not found on both clips, so phases cannot be compared.</p>
        )}
      </Disclosure>
    </div>
  );
}

function DeltaTable({ data, a, b }: { data: CompareResponse; a: DeliveryDetail; b: DeliveryDetail | null }) {
  // Checkpoint rows first (the summary is built from them), then the extended rows they don't cover.
  const cpUnit = new Map([...(b?.story?.checkpoints ?? []), ...(a.story?.checkpoints ?? [])].map((c) => [c.id, c.unit]));
  const rows = [
    ...data.rows.map((r) => ({ key: `cp:${r.checkpoint_id}`, title: r.title, unit: cpUnit.get(r.checkpoint_id) ?? "", a: r.a, b: r.b, change: r.change, plain: r.difference_plain })),
    ...(data.extended_rows ?? []).map((r) => ({ key: r.metric_key, title: r.title, unit: r.unit, a: r.a, b: r.b, change: r.change, plain: r.difference_plain })),
  ];
  const measured = rows.filter((r) => r.a.value_text || r.b.value_text);
  const unmeasured = rows.filter((r) => !r.a.value_text && !r.b.value_text);
  return (
    <div className="flex flex-col gap-4">
      <div className="-mx-gutter overflow-x-auto px-gutter md:mx-0 md:px-0">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-label text-ink-3">
              <th className="py-2 pr-4 font-normal">Measure</th>
              <th className="py-2 pr-4 font-normal">A</th>
              <th className="py-2 pr-4 font-normal">B</th>
              <th className="py-2 font-normal">B against A</th>
            </tr>
          </thead>
          <tbody>
            {measured.map((r) => (
              <tr key={r.key} className="border-t border-line-1 align-top">
                <td className="py-3 pr-4 text-ink-1">{r.title}</td>
                <td className="py-3 pr-4 tabular text-ink-2">{sideText(r.a)}</td>
                <td className="py-3 pr-4 tabular text-ink-2">{sideText(r.b)}</td>
                <td className="py-3">
                  {r.change ? <ChangeBadge change={r.change} unit={r.unit} size="sm" /> : null}
                  {/* The badge already says "no detectable change"; other verdicts keep the backend's reason. */}
                  {r.plain && r.change?.verdict !== "no_change" ? <p className="mt-1 text-caption text-ink-3">{r.plain}</p> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {unmeasured.length ? (
        <Disclosure label={`${unmeasured.length} more not measured on either ball`}>
          <ul className="flex flex-col divide-y divide-line-1 text-sm">
            {unmeasured.map((r) => (
              <li key={r.key} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2">
                <span className="text-ink-1">{r.title}</span>
                <span className="text-ink-3">{r.plain || sideText(r.a)}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}
