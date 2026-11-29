import { useEffect, useRef, useState } from "react";
import { MOTION } from "../tokens";

/**
 * Progress 0 to 1 for a 400 ms count-up on first mount (spec 6.3). Returns 1 immediately under reduced
 * motion or when disabled. Later value changes do not replay the animation.
 */
export function useCountUp(enabled: boolean): number {
  const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [p, setP] = useState(enabled && !reduce ? 0 : 1);
  const done = useRef(!enabled || reduce);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / MOTION.countUpMs);
      setP(1 - Math.pow(1 - t, 3));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      setP(1);
    };
  }, []);
  return p;
}
