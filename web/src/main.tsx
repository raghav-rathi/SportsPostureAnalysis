import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";
import { App } from "./app/App";
import { installLeaveGuard, installRedirects } from "./app/router";
import { applyThemeToDocument } from "./lib/prefs";

applyThemeToDocument();
installLeaveGuard();
installRedirects();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
