import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: {
    testTimeout: 30000,
    maxWorkers: 2,
    include: ["tests/**/*.test.ts", "test/**/*.test.ts"],
  },
});
