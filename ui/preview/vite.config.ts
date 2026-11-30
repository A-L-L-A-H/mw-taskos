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
  plugins: [react()],
  optimizeDeps: {
    entries: ["preview.html"],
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
