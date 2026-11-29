import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";
import { App } from "./app/App";
import { installHistoryIndex, installLeaveGuard, installRedirects } from "./app/router";
import { applyThemeToDocument } from "./lib/prefs";

applyThemeToDocument();
installHistoryIndex();
installLeaveGuard();
installRedirects();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
