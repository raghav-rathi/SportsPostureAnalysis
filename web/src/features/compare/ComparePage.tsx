import { useMemo } from "react";
import { ArrowLeftRight, Columns2 } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { COMPARE_MODES, COMPARE_SYNCS, href, setQuery, useQueryParam, type CompareMode, type CompareSync } from "../../app/router";
import { PlaybackProvider } from "../../lib/playback";
import { useResearchView } from "../../lib/prefs";
import { useArchetypes, useBowlers, useCompare, useDelivery, useLibrary } from "../../lib/queries";
import type { Archetype, BallCard, CompareResponse, CompareSide, DeliveryDetail } from "../../lib/types";
import { ChangeBadge, EmptyState, ErrorState, IconButton, LinkButton, Section, Segmented, Skeleton } from "../../ui";
import { eventFramesOf } from "../workbench/WorkbenchContext";
import { BallPicker } from "./BallPicker";
import { CompareStage, PhaseTable, SYNC_LABEL, useTimings } from "./CompareStage";

export type CompareModeKey = CompareMode;

const MODE_LABEL: Record<CompareModeKey, string> = { side: "Side by side", overlay: "Overlay", "3d": "3D", numbers: "Numbers" };

export default function ComparePage() {
  usePageMeta({ title: "Compare" });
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

  const items = useMemo(() => library.data?.items ?? [], [library.data]);
  const card = (id: string): BallCard | null => items.find((x) => x.id === id) ?? null;

  // Overlay and side by side need two clips; a reference model has only a 3D skeleton.
  const mode: CompareModeKey = refModel && !bId && (modeParam === "side" || modeParam === "overlay") ? "3d" : modeParam;

  const pickA = (id: string) => setQuery({ a: id }, { replace: false });
  const pickB = (id: string) => setQuery({ b: id, ref: null }, { replace: false });
  const pickRef = (id: string) => setQuery({ ref: id, b: null }, { replace: false });
  const swap = () => setQuery({ a: bId || null, b: aId || null }, { replace: false });

  const modeOptions = COMPARE_MODES.map((m) => ({
    value: m,
    label: MODE_LABEL[m],
    disabled: !!refModel && !bId && (m === "side" || m === "overlay"),
  }));

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 px-4 py-5 md:px-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <BallPicker
          side="A"
          value={aId || null}
          refId={null}
          items={items}
          sessions={library.data?.sessions ?? []}
          bowlers={bowlers.data ?? []}
          archetypes={[]}
          other={bId ? card(bId) : null}
          onPick={pickA}
          onClear={() => setQuery({ a: null }, { replace: false })}
        />
        <IconButton aria-label="Swap A and B" icon={<ArrowLeftRight size={18} />} onClick={swap} disabled={!aId || !bId} className="self-center md:mt-7" />
        <BallPicker
          side="B"
          value={bId || null}
          refId={refId || null}
          items={items}
          sessions={library.data?.sessions ?? []}
          bowlers={bowlers.data ?? []}
          archetypes={archetypes.data?.archetypes ?? []}
          other={aId ? card(aId) : null}
          onPick={pickB}
          onPickRef={pickRef}
          onClear={() => setQuery({ b: null, ref: null }, { replace: false })}
        />
      </div>

      {library.isError ? <ErrorState error={library.error} onRetry={() => library.refetch()} /> : null}

      {!aId ? (
        <EmptyState
          icon={<Columns2 size={24} strokeWidth={1.75} />}
          title="Pick two balls to compare"
          body="Choose ball A, then ball B or a reference model. Both play on one clock, synced on front-foot landing, release or the time-warp."
          action={<LinkButton href={href.library({ view: "balls" })}>Open the library</LinkButton>}
        />
      ) : a.isError ? (
        <ErrorState error={a.error} onRetry={() => a.refetch()} />
      ) : b.isError ? (
        <ErrorState error={b.error} onRetry={() => b.refetch()} />
      ) : !a.data || (bId && !b.data) ? (
        <Skeleton height={420} />
      ) : !a.data.telemetry ? (
        <EmptyState title="Ball A has no tracking yet" body="Analysis is still running or did not finish. Pick another ball, or open this one to re-run it." action={<LinkButton href={href.ball(aId)}>Open ball A</LinkButton>} />
      ) : bId && !b.data?.telemetry ? (
        <EmptyState title="Ball B has no tracking yet" body="Analysis is still running or did not finish. Pick another ball for B." action={<LinkButton href={href.ball(bId)}>Open ball B</LinkButton>} />
      ) : !bId && !refModel ? (
        <EmptyState compact title="Now pick ball B" body="Use the picker above: a ball from the same session, the previous ball, the best ball for a metric, or a reference model." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Compare mode" value={mode} onChange={(m) => setMode(m)} options={modeOptions} />
            {mode !== "numbers" ? (
              <Segmented
                label="Sync"
                size="sm"
                value={sync}
                onChange={(s) => setSync(s)}
                options={COMPARE_SYNCS.map((s) => ({ value: s, label: SYNC_LABEL[s] }))}
              />
            ) : null}
          </div>
          {refModel ? (
            <p className="text-caption text-ink-3">
              {refModel.disclaimer}
              {refModel.literature_source ? ` Source: ${refModel.literature_source}.` : ""}
            </p>
          ) : null}

          {mode === "numbers" ? (
            <NumbersView a={a.data} b={b.data ?? null} refModel={refModel} aId={aId} bId={bId || null} />
          ) : (
            <PlaybackProvider
              key={`${aId}|${bId}|${refId}`}
              numFrames={a.data.telemetry.num_frames}
              fps={a.data.telemetry.analysis_fps}
              frameTimesMs={a.data.telemetry.frame_pts_ms}
              events={eventFramesOf(a.data)}
              initialFrame={eventFramesOf(a.data).ffc ?? 0}
            >
              <CompareStage a={a.data} b={b.data ?? null} refModel={refModel} mode={mode} setMode={(m) => setMode(m)} sync={sync} setSync={(s) => setSync(s)} />
            </PlaybackProvider>
          )}
        </>
      )}
    </div>
  );
}

function sideText(s: CompareSide): string {
  if (!s.value_text) return s.status_label ?? "Not measured";
  return s.range_text ? `${s.value_text} (${s.range_text})` : s.value_text;
}

function NumbersView({ a, b, refModel, aId, bId }: { a: DeliveryDetail; b: DeliveryDetail | null; refModel: Archetype | null; aId: string; bId: string | null }) {
  const research = useResearchView();
  const { phases } = useTimings(a, b, refModel);
  const cmp = useCompare(aId, bId);
  return (
    <div className="flex flex-col gap-6">
      <Section title="Phase durations" description={refModel ? "Ball A against the reference model's phase timing." : "How long each phase took on each ball."} level={3}>
        {phases.length ? <PhaseTable phases={phases} research={research} /> : <p className="text-ink-3">The shared events were not detected on both clips, so phases cannot be compared.</p>}
      </Section>
      {bId === aId ? (
        <p className="text-ink-3">A and B are the same ball. Pick a different ball for B to compare measured values.</p>
      ) : bId ? (
        <Section title="Measured differences" description="A change counts only when it is bigger than the noise on both balls." level={3}>
          {cmp.isError ? <ErrorState compact error={cmp.error} onRetry={() => cmp.refetch()} /> : !cmp.data ? <Skeleton height={240} /> : <DeltaTable data={cmp.data} a={a} b={b} />}
        </Section>
      ) : (
        <p className="text-ink-3">A reference model has no measured values with ranges, so only phase timing is compared.</p>
      )}
    </div>
  );
}

function DeltaTable({ data, a, b }: { data: CompareResponse; a: DeliveryDetail; b: DeliveryDetail | null }) {
  // Checkpoint rows first (the summary above is built from them), then the extended rows they don't cover.
  const cpUnit = new Map([...(b?.story?.checkpoints ?? []), ...(a.story?.checkpoints ?? [])].map((c) => [c.id, c.unit]));
  const checkpointRows = data.rows.map((r) => ({ key: `cp:${r.checkpoint_id}`, title: r.title, unit: cpUnit.get(r.checkpoint_id) ?? "", a: r.a, b: r.b, change: r.change, plain: r.difference_plain }));
  const extendedRows = (data.extended_rows ?? []).map((r) => ({ key: r.metric_key, title: r.title, unit: r.unit, a: r.a, b: r.b, change: r.change, plain: r.difference_plain }));
  const rows = [...checkpointRows, ...extendedRows];
  return (
    <div className="flex flex-col gap-2">
      <p className="text-ink-2">{data.summary}</p>
      {data.caveat_plain ? <p className="text-caption text-ink-3">{data.caveat_plain}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-left text-caption text-ink-3">
              <th className="py-1 font-medium">Measure</th>
              <th className="py-1 font-medium">A</th>
              <th className="py-1 font-medium">B</th>
              <th className="py-1 font-medium">B against A</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line-1 align-top">
                <td className="py-2 text-ink-1">{r.title}</td>
                <td className="py-2 tabular">{sideText(r.a)}</td>
                <td className="py-2 tabular">{sideText(r.b)}</td>
                <td className="py-2">
                  {r.change ? (
                    <ChangeBadge change={r.change} unit={r.unit} size="sm" />
                  ) : (
                    <ChangeBadge current={r.b.value != null ? { value: r.b.value, ci_low: r.b.ci_low ?? null, ci_high: r.b.ci_high ?? null } : null} previous={r.a.value != null ? { value: r.a.value, ci_low: r.a.ci_low ?? null, ci_high: r.a.ci_high ?? null } : null} unit={r.unit} size="sm" />
                  )}
                  <p className="mt-1 text-caption text-ink-3">{r.plain}</p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
