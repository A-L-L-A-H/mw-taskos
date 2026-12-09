import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./styles/riot-theme.css";
import { App } from "./App";
import { I18nProvider } from "./i18n";

const savedMode =
  (typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-theme") : null) ?? "dark";
const savedDensity =
  (typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-density") : null) ??
  "comfortable";
const savedDoodlebook =
  (typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-doodlebook") : null) === "true";

document.documentElement.dataset.theme = savedMode;
document.documentElement.dataset.density = savedDensity;
document.documentElement.classList.toggle("dark", savedMode === "dark");
document.documentElement.classList.toggle("high-contrast", savedMode === "high-contrast");

if (savedDoodlebook) {
  document.documentElement.dataset.skin = "doodlebook";
  document.documentElement.dataset.dna = "doodlebook-funky-grunge";
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>
);
