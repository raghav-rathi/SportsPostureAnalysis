/**
 * Page-level state and actions the inspector needs but the layout owns: checking the moments (the panel sits on
 * the stage) and re-tracking the bowler (the stage takes the taps).
 */
import { createContext, useContext } from "react";

export interface WorkbenchActions {
  /** Opens "Check the moments", or null when the ball has no events to check. */
  checkMoments: (() => void) | null;
  /** The "Check the moments" panel is open (its buttons are the screen's primary action then). */
  checking: boolean;
  /** Starts re-tracking the bowler, or null without telemetry. */
  retrack: (() => void) | null;
}

export const WorkbenchActionsCtx = createContext<WorkbenchActions>({ checkMoments: null, checking: false, retrack: null });

export function useWorkbenchActions(): WorkbenchActions {
  return useContext(WorkbenchActionsCtx);
}
