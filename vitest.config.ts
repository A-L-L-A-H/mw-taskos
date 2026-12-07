/**
 * Root Vitest config.
 *
 * W2.06: the canonical test configuration lives in `test/vitest.config.ts`.
 * This file is a thin re-export so `vitest --config vitest.config.ts` and
 * `vitest --config test/vitest.config.ts` resolve to exactly the same
 * settings (root, include globs, timeouts, worker count, git-quieting env).
 *
 * Do not duplicate settings here — edit `test/vitest.config.ts` instead.
 */
export { default } from "./test/vitest.config";
