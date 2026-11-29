import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { KeymapOverlay } from "../lib/KeymapOverlay";
import { createQueryClient } from "../lib/queries";
import { ToastViewport } from "../ui";
import { CommandPalette } from "./CommandPalette";
import { ErrorBoundary } from "./ErrorBoundary";
import { Shell } from "./Shell";

/** Root: data layer, shell, and the app-wide layers (toasts, command palette, shortcuts overlay). */
export function App() {
  const [queryClient] = useState(createQueryClient);
  return (
    <ErrorBoundary fullPage>
      <QueryClientProvider client={queryClient}>
        <Shell />
        <CommandPalette />
        <KeymapOverlay />
        <ToastViewport />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
