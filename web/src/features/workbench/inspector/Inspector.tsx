/**
 * Inspector (v7 spec 5.2): Review, Numbers, Ball flight and Notes. Reads the workbench context; the tab is the
 * `tab` URL query (v6 names still open). Only the tab body scrolls. The R shortcut and the recording reset live
 * in the workbench layout so a voice-over survives the tablet sheet closing.
 */
import { useId } from "react";
import { FileWarning } from "lucide-react";
import { EmptyState, Tabs, cx } from "../../../ui";
import { useWorkbench, type InspectorTab } from "../WorkbenchContext";
import { BallTab } from "./BallTab";
import { NotesTab } from "./NotesTab";
import { NumbersTab } from "./NumbersTab";
import { useRecorder } from "./recorder";
import { ReviewTab } from "./ReviewTab";

const TABS: Array<{ value: InspectorTab; label: string }> = [
  { value: "review", label: "Review" },
  { value: "numbers", label: "Numbers" },
  { value: "flight", label: "Ball flight" },
  { value: "notes", label: "Notes" },
];

export function Inspector({ className }: { className?: string }) {
  const wb = useWorkbench();
  const { inspectorTab, setInspectorTab, usable, detail } = wb;
  const rec = useRecorder();
  const idBase = useId();

  const recordingDot =
    rec.phase === "recording" || rec.phase === "paused" ? (
      <span className="h-2 w-2 rounded-full bg-ink-1" aria-label={rec.phase === "recording" ? "Recording" : "Recording paused"} />
    ) : undefined;

  return (
    <div className={cx("flex h-full min-h-0 flex-col", className)}>
      <Tabs
        label="Inspector"
        value={inspectorTab}
        onChange={setInspectorTab}
        idBase={idBase}
        className="shrink-0 px-4"
        items={TABS.map((t) => ({ value: t.value, label: t.label, icon: t.value === "notes" ? recordingDot : undefined }))}
      />
      <div
        id={`${idBase}-panel-${inspectorTab}`}
        role="tabpanel"
        aria-labelledby={`${idBase}-tab-${inspectorTab}`}
        tabIndex={0}
        className={cx("flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pt-5 focus-visible:outline-none", inspectorTab === "review" ? "pb-0" : "pb-10")}
      >
        {!usable && inspectorTab === "numbers" ? (
          <EmptyState
            compact
            icon={<FileWarning size={20} strokeWidth={1.5} />}
            title="No measurements for this clip"
            body={detail.fact_sheet?.unusable_reason || "The ball could not be fully tracked, so nothing is measured. The Review tab says how to film it next time."}
          />
        ) : inspectorTab === "review" ? (
          <ReviewTab />
        ) : inspectorTab === "numbers" ? (
          <NumbersTab />
        ) : inspectorTab === "flight" ? (
          <BallTab />
        ) : (
          <NotesTab />
        )}
      </div>
    </div>
  );
}
