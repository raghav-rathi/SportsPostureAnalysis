import { useState } from "react";
import { useCurrentBowler, useSampleBowlerIds } from "../lib/bowler";
import { cx } from "../ui";
import { AddBowlerDialog } from "./AddBowlerDialog";

/**
 * One slim line under the bar while the sample bowler is current, so a newcomer can tell what is theirs.
 * The shell shows it on page and full layouts except Home; never on bare pages or the ball page.
 */
export function SampleNotice({ wide }: { wide: boolean }) {
  const { bowler } = useCurrentBowler();
  const { isSample } = useSampleBowlerIds();
  const [adding, setAdding] = useState(false);
  if (!bowler || !isSample(bowler)) return null;
  return (
    <div className="border-b border-line-1">
      <p className={cx("mx-auto flex min-h-[36px] w-full flex-wrap items-center gap-x-2 px-gutter py-1.5 text-sm text-ink-3", !wide && "max-w-content")}>
        <span>Sample bowler. These balls come with the studio.</span>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex min-h-target items-center text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1"
        >
          Add yourself
        </button>
      </p>
      <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
