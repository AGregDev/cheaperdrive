// First: no zod schema may be built before this sets `jitless`.
import "./zodConfig";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import {
  applyThemeChoice,
  browserStorage,
  readThemeChoice,
} from "./design/theme";
// The one font, self-hosted (weight axis only), then the tokens, then the
// styles that use them.
import "@fontsource-variable/schibsted-grotesk/wght.css";
import "./design/tokens.css";
import "./styles.css";

// public/theme-init.js already did this before the first paint; doing it
// again keeps the page right if that script did not run.
applyThemeChoice(document.documentElement, readThemeChoice(browserStorage()));

const container = document.getElementById("root");
if (container === null) {
  throw new Error("Missing #root element in index.html");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
