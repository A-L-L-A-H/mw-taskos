import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const windowsTemp =
  process.platform === "win32" ? "C:\\Users\\bjo16\\AppData\\Local\\Temp" : "";

const quietGitEnv: Record<string, string> = {
  ...(windowsTemp ? { TMPDIR: windowsTemp, TEMP: windowsTemp, TMP: windowsTemp } : {}),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "4",
  GIT_CONFIG_KEY_0: "core.autocrlf",
  GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "advice.detachedHead",
  GIT_CONFIG_VALUE_1: "false",
  GIT_CONFIG_KEY_2: "advice.defaultBranchName",
  GIT_CONFIG_VALUE_2: "false",
  GIT_CONFIG_KEY_3: "init.defaultBranch",
  GIT_CONFIG_VALUE_3: "dev",
};

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    testTimeout: 120_000,
    hookTimeout: 60_000,
    maxWorkers: 2,
    include: ["tests/**/*.test.ts", "test/**/*.test.ts"],
    env: quietGitEnv,
  },
});
