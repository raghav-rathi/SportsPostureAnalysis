import { useEffect } from "react";

let message: string | null = null;

/** The question to ask before leaving the current capture mode, or null when nothing would be lost. */
export function captureLeaveMessage(): string | null {
  return message;
}

/**
 * While `msg` is set, switching capture mode asks first and closing the tab warns, so an unsent recording
 * is not thrown away by accident.
 */
export function useCaptureLeaveGuard(msg: string | null) {
  useEffect(() => {
    if (!msg) return;
    message = msg;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      if (message === msg) message = null;
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [msg]);
}
