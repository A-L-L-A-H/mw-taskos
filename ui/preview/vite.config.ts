import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const uiRoot = fileURLToPath(new URL("..", import.meta.url));

/**
 * Preview-only dev server.
 *
 * The root stays at `ui/` so relative imports and `node_modules` resolve exactly
 * as they do for the real app, but dependency scanning is restricted to
 * `preview.html`. Scanning the main entry would drag in every view, and a
 * concurrent refactor mid-write on any one of them aborts the whole scan.
 */
export default defineConfig({
  root: uiRoot,
  // A dedicated cache avoids deleting the main app's 140-file dep cache when
  // this config changes; the sandbox blocks bulk deletes above 50 files.
  cacheDir: "node_modules/.vite-preview",
  plugins: [react()],
  optimizeDeps: {
    entries: ["preview.html"],
    // Discovery keeps finding the main app's graph and re-optimising it, which
    // makes Vite bulk-delete >50 temp files and trips the sandbox delete guard.
    // Pin the preview's small, known dep set instead.
    noDiscovery: true,
    include: [
      "react",
      "react-dom/client",
      "react/jsx-runtime",
      "@moonwitness/ui/components/badge",
      "@moonwitness/ui/components/button",
      "@moonwitness/ui/components/empty-state",
      "@moonwitness/ui/components/kanban-board",
      "@moonwitness/ui/components/log-console",
      "@moonwitness/ui/components/status-pill",
    ],
  },
  server: {
    port: 5199,
    strictPort: true,
  },
  build: {
    outDir: "preview-dist",
    emptyOutDir: true,
  },
});
