import { useWorkbench } from "../WorkbenchContext";
import { Kinogram, KeyPositions } from "./Moments";

/** Stage Moments mode (spec 8.4.3): large key positions plus the eight-frame kinogram. A click seeks. */
export function MomentsStage() {
  const { usable, detail } = useWorkbench();
  if (!usable || !detail.telemetry) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <p className="max-w-sm text-base text-ink-2">Key positions need a fully tracked ball. This clip could not be analysed, so there are none to show.</p>
      </div>
    );
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-8 p-4 md:p-6">
        <section aria-labelledby="ms-key" className="flex flex-col gap-3">
          <h2 id="ms-key" className="text-title text-ink-1">
            Key positions
          </h2>
          <KeyPositions size="lg" />
        </section>
        <section aria-labelledby="ms-kino" className="flex flex-col gap-3">
          <div>
            <h2 id="ms-kino" className="text-title text-ink-1">
              Kinogram
            </h2>
            <p className="text-sm text-ink-3">Eight frames across the delivery stride. Nudge any cell one frame either way; key events stay at their detected frames.</p>
          </div>
          <Kinogram columns={4} />
        </section>
      </div>
    </div>
  );
}
