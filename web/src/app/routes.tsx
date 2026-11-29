/**
 * Route table: lazy page chunks, default titles and layouts. Pages refine the header with `usePageMeta`.
 * Layouts: "page" (max 1280 px, gutters, page header), "full" (full width, gutters, page header),
 * "fixed" (100dvh, no page scroll and no page header: the ball page), "bare" (no chrome: share and report).
 */
import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { RouteMatch, RouteName } from "./router";

export type Layout = "page" | "full" | "fixed" | "bare";

export interface RouteDef {
  title: (m: RouteMatch) => string;
  layout: Layout;
  page: LazyExoticComponent<ComponentType>;
}

const fixed = (title: string) => () => title;

export const ROUTES: Record<RouteName, RouteDef> = {
  home: { title: fixed("Home"), layout: "page", page: lazy(() => import("../features/home/HomePage")) },
  library: { title: fixed("Balls"), layout: "page", page: lazy(() => import("../features/library/LibraryPage")) },
  session: { title: fixed("Session"), layout: "page", page: lazy(() => import("../features/session/SessionPage")) },
  ball: { title: fixed("Ball"), layout: "fixed", page: lazy(() => import("../features/workbench/WorkbenchPage")) },
  report: { title: fixed("Report"), layout: "bare", page: lazy(() => import("../features/report/ReportPage")) },
  compare: { title: fixed("Compare"), layout: "full", page: lazy(() => import("../features/compare/ComparePage")) },
  progress: { title: fixed("Progress"), layout: "page", page: lazy(() => import("../features/progress/ProgressPage")) },
  improve: { title: fixed("Improve"), layout: "page", page: lazy(() => import("../features/improve/PlanPage")) },
  learn: { title: fixed("Learn the action"), layout: "page", page: lazy(() => import("../features/improve/LearnPage")) },
  lesson: { title: fixed("Lesson"), layout: "page", page: lazy(() => import("../features/improve/LessonPage")) },
  drills: { title: fixed("Drills"), layout: "page", page: lazy(() => import("../features/improve/DrillsPage")) },
  drill: { title: fixed("Drill"), layout: "page", page: lazy(() => import("../features/improve/DrillPage")) },
  workload: { title: fixed("Bowling load"), layout: "page", page: lazy(() => import("../features/workload/WorkloadPage")) },
  squad: { title: fixed("Squad"), layout: "page", page: lazy(() => import("../features/squad/SquadPage")) },
  capture: { title: fixed("Analyse a ball"), layout: "page", page: lazy(() => import("../features/capture/CapturePage")) },
  settings: { title: fixed("Settings"), layout: "page", page: lazy(() => import("../features/settings/SettingsPage")) },
  help: { title: fixed("Help"), layout: "page", page: lazy(() => import("../features/help/HelpPage")) },
  metric: { title: fixed("Metric"), layout: "page", page: lazy(() => import("../features/help/MetricEntryPage")) },
  share: { title: fixed("Shared ball"), layout: "bare", page: lazy(() => import("../features/share/SharePage")) },
  devui: { title: fixed("UI gallery"), layout: "page", page: lazy(() => import("./dev/DevGalleryPage")) },
  notfound: { title: fixed("Page not found"), layout: "page", page: lazy(() => import("./NotFoundPage")) },
};
