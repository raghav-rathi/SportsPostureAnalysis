import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";

export type Placement = "bottom-start" | "bottom-end" | "bottom" | "top-start" | "top-end" | "top" | "right-start" | "left-start";

const PAD = 8;

/**
 * Position a fixed floating element next to its anchor, flipping to the other side when there is no room
 * and clamping inside the viewport. Recomputes on scroll, resize and size changes.
 */
export function useAnchoredPosition(
  anchor: RefObject<HTMLElement>,
  floating: RefObject<HTMLElement>,
  open: boolean,
  { placement = "bottom-start", offset = 6, matchWidth = false }: { placement?: Placement; offset?: number; matchWidth?: boolean } = {}
): { style: CSSProperties; side: "top" | "bottom" | "left" | "right" } {
  const [state, setState] = useState<{ style: CSSProperties; side: "top" | "bottom" | "left" | "right" }>({
    style: { position: "fixed", top: -9999, left: -9999 },
    side: "bottom",
  });

  const update = useCallback(() => {
    const a = anchor.current;
    const f = floating.current;
    if (!a || !f) return;
    const r = a.getBoundingClientRect();
    const fw = matchWidth ? Math.max(r.width, f.offsetWidth) : f.offsetWidth;
    const fh = f.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const [main, align = "center"] = placement.split("-") as ["top" | "bottom" | "left" | "right", ("start" | "end" | "center")?];

    let side = main;
    let top = 0;
    let left = 0;
    let maxHeight: number | undefined;

    if (main === "bottom" || main === "top") {
      const below = vh - r.bottom - offset - PAD;
      const above = r.top - offset - PAD;
      side = main === "bottom" ? (fh > below && above > below ? "top" : "bottom") : fh > above && below > above ? "bottom" : "top";
      top = side === "bottom" ? r.bottom + offset : r.top - offset - Math.min(fh, above);
      maxHeight = side === "bottom" ? below : above;
      left = align === "start" ? r.left : align === "end" ? r.right - fw : r.left + r.width / 2 - fw / 2;
      left = Math.min(Math.max(PAD, left), vw - fw - PAD);
    } else {
      const right = vw - r.right - offset - PAD;
      const leftRoom = r.left - offset - PAD;
      side = main === "right" ? (fw > right && leftRoom > right ? "left" : "right") : fw > leftRoom && right > leftRoom ? "right" : "left";
      left = side === "right" ? r.right + offset : r.left - offset - fw;
      top = Math.min(Math.max(PAD, r.top), vh - fh - PAD);
      maxHeight = vh - 2 * PAD;
    }

    setState({
      side,
      style: {
        position: "fixed",
        top: Math.round(top),
        left: Math.round(left),
        maxHeight: maxHeight !== undefined ? Math.max(120, Math.floor(maxHeight)) : undefined,
        minWidth: matchWidth ? Math.round(r.width) : undefined,
      },
    });
  }, [anchor, floating, placement, offset, matchWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    update();
    const onChange = () => update();
    window.addEventListener("resize", onChange);
    window.addEventListener("scroll", onChange, true);
    const ro = new ResizeObserver(onChange);
    if (floating.current) ro.observe(floating.current);
    if (anchor.current) ro.observe(anchor.current);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange, true);
      ro.disconnect();
    };
  }, [open, update, anchor, floating]);

  return state;
}
