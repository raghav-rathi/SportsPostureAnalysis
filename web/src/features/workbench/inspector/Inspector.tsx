/**
 * Inspector (spec 8.4): Summary, Metrics, Moments, Ball and Notes. Reads the workbench context; the tab is the
 * `tab` URL query. Only the tab body scrolls. R toggles a voice-over lesson from anywhere on the workbench.
 */
import { useEffect, useId } from "react";
import { useKeymap } from "../../../lib/keymap";
import { EmptyState, Tabs, cx } from "../../../ui";
import { FileWarning } from "lucide-react";
import { useWorkbench, type InspectorTab } from "../WorkbenchContext";
import { BallTab } from "./BallTab";
import { MetricsTab } from "./MetricsTab";
import { Kinogram, KeyPositions } from "./Moments";
import { NotesTab } from "./NotesTab";
import { Block, Note } from "./parts";
import { resetRecording, toggleLessonRecording, useRecorder } from "./recorder";
import { SummaryTab } from "./SummaryTab";

const TABS: Array<{ value: InspectorTab; label: string }> = [
  { value: "summary", label: "Summary" },
  { value: "metrics", label: "Metrics" },
  { value: "moments", label: "Moments" },
  { value: "ball", label: "Ball" },
  { value: "notes", label: "Notes" },
];

export function Inspector({ className }: { className?: string }) {
  const wb = useWorkbench();
  const { inspectorTab, setInspectorTab, usable, detail } = wb;
  const rec = useRecorder();
  const idBase = useId();

  // A recording never outlives the ball it belongs to.
  useEffect(() => () => resetRecording(), [wb.id]);

  useKeymap([
    {
      keys: "r",
      description: rec.phase === "recording" ? "Pause the voice-over" : "Record a voice-over",
      group: "Notes",
      run: () => {
        if (inspectorTab !== "notes") setInspectorTab("notes");
        toggleLessonRecording();
      },
    },
  ]);

  const recordingDot =
    rec.phase === "recording" || rec.phase === "paused" ? (
      <span className="h-2 w-2 rounded-full bg-negative" aria-label={rec.phase === "recording" ? "Recording" : "Recording paused"} />
    ) : undefined;

  const unusable = !usable && (inspectorTab === "metrics" || inspectorTab === "moments");
  return (
    <div className={cx("flex h-full min-h-0 flex-col", className)}>
      <Tabs
        label="Inspector"
        value={inspectorTab}
        onChange={setInspectorTab}
        idBase={idBase}
        fill
        className="shrink-0 bg-surface-1 px-2"
        items={TABS.map((t) => ({ value: t.value, label: t.label, icon: t.value === "notes" ? recordingDot : undefined }))}
      />
      <div id={`${idBase}-panel-${inspectorTab}`} role="tabpanel" aria-labelledby={`${idBase}-tab-${inspectorTab}`} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-10 pt-5 focus-visible:outline-none">
        {unusable ? (
          <EmptyState
            compact
            icon={<FileWarning size={20} strokeWidth={1.75} />}
            title="No measurements for this clip"
            body={detail.fact_sheet?.unusable_reason || "The ball could not be fully tracked, so nothing is measured. The Summary tab says how to film it next time."}
          />
        ) : inspectorTab === "summary" ? (
          <SummaryTab />
        ) : inspectorTab === "metrics" ? (
          <MetricsTab />
        ) : inspectorTab === "moments" ? (
          <MomentsTab />
        ) : inspectorTab === "ball" ? (
          <BallTab />
        ) : (
          <NotesTab />
        )}
      </div>
    </div>
  );
}

function MomentsTab() {
  const { setMode, mode } = useWorkbench();
  return (
    <div className="flex flex-col gap-8">
      <Block title="Key positions" aside={mode !== "moments" ? <button type="button" onClick={() => setMode("moments")} className="min-h-target text-sm font-medium text-accent-line underline-offset-4 hover:underline">Open large</button> : null}>
        <KeyPositions />
        <Note>Each tile sits on the detected frame. When two events land on the same frame, the tile carries both names.</Note>
      </Block>
      <Block title="Kinogram">
        <Kinogram columns={2} />
      </Block>
    </div>
  );
}
