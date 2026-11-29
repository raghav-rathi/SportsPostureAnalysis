/**
 * Suspense fallback for the lazy 3D viewer. No three.js imports, so it ships with the host page.
 */
import { Spinner } from "../../ui";

export function PitchViewerLoading({ height, compact }: { height?: number | string; compact?: boolean }) {
  return (
    <div
      className="relative grid place-items-center overflow-hidden rounded-card border border-line-1 bg-surface-1"
      style={{ height: height ?? "100%" }}
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-col items-center gap-3 text-ink-3">
        <Spinner size={compact ? 18 : 22} />
        {!compact && <span className="text-sm">Loading 3D view</span>}
      </div>
    </div>
  );
}

export default PitchViewerLoading;
