import { useEffect } from "react";
import { setLeaveGuard } from "../../../app/router";

let message: string | null = null;

/** The question to ask before leaving the current capture mode, or null when nothing would be lost. */
export function captureLeaveMessage(): string | null {
  return message;
}

/** Drop the guard after the user already chose to discard in the app's own dialog, so leaving does not ask twice. */
export function releaseCaptureLeaveGuard(): void {
  message = null;
  setLeaveGuard(null);
}

/**
 * While `msg` is set, switching capture mode asks first, and so do Back, links and closing the tab, so an unsent
 * recording is not thrown away by accident.
 */
export function useCaptureLeaveGuard(msg: string | null) {
  useEffect(() => {
    if (!msg) return;
    message = msg;
    setLeaveGuard(() => message);
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      if (message === msg) releaseCaptureLeaveGuard();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [msg]);
}
