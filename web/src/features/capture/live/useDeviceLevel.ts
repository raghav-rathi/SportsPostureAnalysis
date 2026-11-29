import { useEffect, useState } from "react";

/** Screen-relative roll in degrees from DeviceOrientation; null when the phone lies flat. */
function screenRoll(e: DeviceOrientationEvent): number | null {
  if (e.beta == null || e.gamma == null) return null;
  const b = (e.beta * Math.PI) / 180;
  const g = (e.gamma * Math.PI) / 180;
  // World "up" in device axes (W3C Z-X'-Y'' convention), rotated into screen axes.
  const ux = -Math.sin(g) * Math.cos(b);
  const uy = Math.sin(b);
  const angle = ((typeof screen !== "undefined" && screen.orientation?.angle) || 0) * (Math.PI / 180);
  const up = ux * Math.sin(angle) + uy * Math.cos(angle);
  const right = ux * Math.cos(angle) - uy * Math.sin(angle);
  if (Math.hypot(up, right) < 0.35) return null;
  return (Math.atan2(right, up) * 180) / Math.PI;
}

/** iOS asks for motion permission from a user action; call this inside a click handler. */
export function requestOrientationPermission(): void {
  const D = typeof DeviceOrientationEvent !== "undefined" ? (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }) : null;
  D?.requestPermission?.().catch(() => undefined);
}

/** Roll from the phone's own sensor. Stays null (and the gauge stays hidden) until real readings arrive. */
export function useDeviceLevel(active: boolean): number | null {
  const [roll, setRoll] = useState<number | null>(null);
  useEffect(() => {
    if (!active || typeof window === "undefined" || !("DeviceOrientationEvent" in window)) return;
    let last = 0;
    const on = (e: DeviceOrientationEvent) => {
      const now = performance.now();
      if (now - last < 100) return;
      last = now;
      setRoll(screenRoll(e));
    };
    window.addEventListener("deviceorientation", on);
    return () => {
      window.removeEventListener("deviceorientation", on);
      setRoll(null);
    };
  }, [active]);
  return roll;
}
