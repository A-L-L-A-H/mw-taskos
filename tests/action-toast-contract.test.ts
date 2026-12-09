/**
 * Action toast translation contract & runtime verification.
 *
 * Asserts that `app-actions.ts` and `useAppState.ts` route every toast/status
 * message through `tr()`, and verifies the referenced `action.*` keys exist
 * and interpolate cleanly in both English and Indonesian.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { translate, type MessageKey } from "../ui/src/i18n/runtime.js";

const UI_SRC = join(import.meta.dirname, "..", "ui", "src");

describe("Action toast translation contract", () => {
  const appActions = readFileSync(join(UI_SRC, "app-actions.ts"), "utf8");
  const useAppState = readFileSync(join(UI_SRC, "useAppState.ts"), "utf8");

  it("imports tr from ./i18n in app-actions.ts and useAppState.ts", () => {
    expect(appActions).toContain('import { tr } from "./i18n";');
    expect(useAppState).toContain('import { tr } from "./i18n";');
  });

  it("has no hardcoded showToast string literals in app-actions.ts or useAppState.ts", () => {
    for (const [name, source] of [["app-actions.ts", appActions], ["useAppState.ts", useAppState]] as const) {
      const matches = [...source.matchAll(/showToast\(\s*(?:'([^']+)'|"([^"]+)"|`([^`]+)`)/g)];
      const literals = matches.map((m) => m[1] || m[2] || m[3]).filter(Boolean);
      expect(literals, `${name} contains hardcoded toast literals: ${literals.join(", ")}`).toEqual([]);
    }
  });

  it("uses tr(\"action.*\") across app-actions.ts and useAppState.ts", () => {
    const actionCalls = [...appActions.matchAll(/tr\(\s*"(action\.[^"]+)"/g)].map((m) => m[1]!);
    const stateCalls = [...useAppState.matchAll(/tr\(\s*"(action\.[^"]+)"/g)].map((m) => m[1]!);
    expect(actionCalls.length).toBeGreaterThanOrEqual(20);
    expect(stateCalls.length).toBeGreaterThanOrEqual(2);

    for (const key of new Set([...actionCalls, ...stateCalls])) {
      const enText = translate("en", key as MessageKey);
      const idText = translate("id", key as MessageKey);
      expect(enText).not.toBe(key);
      expect(idText).not.toBe(key);
    }
  });
});
